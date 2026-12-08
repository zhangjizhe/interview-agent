import { MetricsService } from '../../metrics/metrics.service';
import { tenantContext } from '../../organizations/tenant-context';
import { HttpException } from '@nestjs/common';
import { RateLimitPolicy } from '../../auth/security-throttler.guard';
import {
  BadRequestException,
  NotFoundException,
  Optional,
  Body,
  Controller,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { InterviewAgentService, type AgentContext } from '../../agent/interview-agent.service';
import { QuestionGeneratorService } from '../services/question-generator.service';
import { ResumeParserService, type ResumeAnalysis } from '../services/resume-parser.service';
import { ScoringService } from '../services/scoring.service';
import type { InterviewQuestion } from '../services/question-generator.service';
import { extractKeywordsFromQuestion } from './keyword-extract.util';
import { requireOwnedInterview } from '../../../common/ownership.util';
import { toCandidateStreamEvent } from '../services/candidate-stream-event.util';
import { StreamMessageDeliveryService } from '../services/stream-message-delivery.service';
import { QuestionPresentationService } from '../services/question-presentation.service';
import { InterviewLabBridgeService } from '../../agent-lab/interview-lab-bridge.service';

interface MessageDto {
  userId: string;
  content: string;
  clientMessageId?: string;
  operation?: 'OPEN' | 'ANSWER';
  presentationId?: string;
}

/**
 * 面试流程控制（下一题 / 流式对话）
 *
 * 拆 controller 历史：原 InterviewController 1289 行，2026-06-23 按业务域拆为 5 个 controller。
 * 2 个 endpoint：:interviewId/next-question / :interviewId/message（SSE 流式）。
 *
 * SSE 流式说明：
 * - 默认走 multi 模式（LangGraph Supervisor 拓扑），graph.stream(streamMode='messages') 逐 token
 * - llm-direct 模式走 LlmGatewayService.streamChat
 * - LlmGatewayChatModel adapter 确保 multi 模式也经过 LlmGateway（P0 缓存层）
 *
 * 公用工具：extractKeywordsFromQuestion 从 InterviewController 私有方法提到 util 文件。
 */
@Controller('interview')
export class InterviewFlowController {
  constructor(
    private agent: InterviewAgentService,
    private questionGenerator: QuestionGeneratorService,
    private resumeParser: ResumeParserService,
    private scoring: ScoringService,
    private prisma: PrismaService,
    private streamDelivery: StreamMessageDeliveryService,
    private interviewLab: InterviewLabBridgeService,
    private questionPresentation: QuestionPresentationService,
    @Optional() private metrics?: MetricsService,
  ) {}

  /**
   * POST /interview/:interviewId/next-question
   * 根据之前的表现动态决定下一题
   * - 如果上次回答质量高 → 提高难度
   * - 如果上次回答质量低 → 追问或降低难度
   */
  @Post(':interviewId/next-question')
  async getNextQuestion(
    @Param('interviewId') interviewId: string,
    @Body() dto: { lastQuestion?: string; lastAnswer?: string; resumeText?: string },
    @Req() req: any,
  ) {
    const interview = await requireOwnedInterview(this.prisma, interviewId, req.user.userId);

    // 如果有简历，基于简历动态出题
    if (dto.resumeText && dto.resumeText.trim().length > 50) {
      const analysis = await this.resumeParser.parse(dto.resumeText, interview.position);

      // 基于上次回答的质量决定难度
      let targetCount = 3;
      if (dto.lastAnswer) {
        const lastQuestion: InterviewQuestion = {
          id: 'last',
          category: 'general',
          difficulty: 'medium',
          question: dto.lastQuestion || '',
          expectedPoints: extractKeywordsFromQuestion(dto.lastQuestion || ''),
          followUpHints: [],
        };
        const evalItem = await this.scoring.evaluateAnswer(lastQuestion, dto.lastAnswer);

        // 质量低 → 先追问
        if (evalItem.score < 50) {
          const followUp = await this.questionGenerator.generateFollowUp(
            dto.lastQuestion || '',
            dto.lastAnswer,
            evalItem.score,
          );
          if (followUp) {
            return {
              type: 'follow-up',
              question: followUp,
              reason: `上一题得分 ${evalItem.score}，需要深入追问`,
              lastEvaluation: { score: evalItem.score, feedback: evalItem.feedback },
            };
          }
        }
      }

      // 正常出题
      const questions = await this.questionGenerator.generateQuestions(
        analysis,
        targetCount,
      );
      return {
        type: 'question',
        question: questions[0]?.question || '',
        category: questions[0]?.category || 'general',
        allQuestions: questions.map((q) => ({
          id: q.id,
          question: q.question,
          category: q.category,
          difficulty: q.difficulty,
        })),
        analysis: {
          position: analysis.position,
          skills: analysis.skills.slice(0, 5),
          seniority: analysis.seniority,
        },
      };
    }

    // 没有简历 → 走简单模式（返回通用面试题）
    const questions = await this.questionGenerator.generateQuestions(
      {
        name: '候选人',
        email: '',
        position: interview.position,
        yearsOfExperience: 3,
        skills: [interview.position],
        education: [],
        experience: [],
        projects: [],
        keywords: [],
        summary: '',
        seniority: 'mid',
      } as ResumeAnalysis,
      3,
    );

    return {
      type: 'question',
      question: questions[0]?.question || '',
      category: questions[0]?.category || 'general',
      allQuestions: questions.map((q) => ({
        id: q.id,
        question: q.question,
        category: q.category,
        difficulty: q.difficulty,
      })),
    };
  }

  @RateLimitPolicy('sse')
  @Post(':interviewId/message')
  async streamMessage(
    @Param('interviewId') interviewId: string,
    @Body() dto: MessageDto,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const interview = await this.prisma.interview.findFirst({
      where: { id: interviewId, userId: req.user.userId },
      include: {
        practiceSkill: { select: { id: true, name: true } },
      },
    });
    if (!interview) throw new NotFoundException('Interview not found');

    res.status(HttpStatus.OK);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    this.metrics?.openSse(res);
    res.flushHeaders();
    // 图编排和模型首 token 可能超过几十秒。用轻量 SSE 心跳保持连接，
    // 防止前端把“仍在处理”误判成断流。
    let clientDisconnected = false;
    const isStreamClosed = () => clientDisconnected || Boolean(res.writableEnded) || Boolean(res.destroyed);
    const writeHeartbeat = () => {
      if (isStreamClosed()) return;
      try {
        res.write(`data: ${JSON.stringify({ type: 'heartbeat' })}\n\n`);
        (res as any).flush?.();
      } catch {
        clientDisconnected = true;
      }
    };
    // Emit once immediately so the client and any intermediary know the stream
    // is active before expensive interview setup starts.
    writeHeartbeat();
    const heartbeat = setInterval(writeHeartbeat, 15_000);
    heartbeat.unref?.();
    const stopHeartbeat = () => clearInterval(heartbeat);
    const onClose = () => {
      clientDisconnected = true;
      stopHeartbeat();
    };
    res.once?.('close', onClose);
    const finishStream = async (finalFrame?: string) => {
      stopHeartbeat();
      res.off?.('close', onClose);
      if (isStreamClosed()) return;
      await new Promise<void>((resolve) => {
        try {
          if (finalFrame) {
            res.write(finalFrame);
            (res as any).flush?.();
          }
          res.end(() => resolve());
        } catch {
          clientDisconnected = true;
          resolve();
        }
      });
    };

    // R-P2-20 修复：user message 长度上限 10000 字符（约 2000-3000 tokens）。
    // 原 Prisma @db.Text 无限制，恶意用户可发超长消息导致 DB / LLM 上下文压力。
    // 限制后用 SSE error event 通知前端，不静默吞。
    const MAX_USER_MESSAGE_CHARS = 10000;
    if (!dto.content || typeof dto.content !== 'string' || dto.content.length === 0) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: '消息内容不能为空' })}\n\n`);
      (res as any).flush?.();
      stopHeartbeat();
      res.end();
      return;
    }
    if (dto.content.length > MAX_USER_MESSAGE_CHARS) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: `消息超过 ${MAX_USER_MESSAGE_CHARS} 字符限制（当前 ${dto.content.length}）` })}\n\n`);
      (res as any).flush?.();
      stopHeartbeat();
      res.end();
      return;
    }

    // 2026-06-23 修复：双层防御 — 已完成面试禁止再发消息
    // 前端 isReadOnly 已禁用 UI,但 API 层也要拒绝（防止直接 curl 绕过）
    if (interview.status === 'COMPLETED') {
      res.write(`data: ${JSON.stringify({ type: 'error', error: '此面试已结束,不能继续发送消息' })}\n\n`);
      (res as any).flush?.();
      stopHeartbeat();
      res.end();
      return;
    }

    if (
      dto.clientMessageId
      && (typeof dto.clientMessageId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(dto.clientMessageId))
    ) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: '请求标识无效，请重新发送。' })}\n\n`);
      (res as any).flush?.();
      stopHeartbeat();
      res.end();
      return;
    }

    const writeEvent = (event: object) => {
      if (isStreamClosed()) return Promise.resolve();
      let ok = true;
      try {
        ok = res.write(`data: ${JSON.stringify(event)}\n\n`);
        (res as any).flush?.();
      } catch {
        clientDisconnected = true;
        return Promise.resolve();
      }
      if (!ok) {
        return new Promise<void>((resolve) => {
          const finish = () => {
            res.off?.('drain', finish);
            res.off?.('close', finish);
            resolve();
          };
          res.once?.('drain', finish);
          res.once?.('close', finish);
        });
      }
      return Promise.resolve();
    };

    if (dto.operation === 'OPEN') {
      try {
        const question = await this.questionPresentation.readCurrent(interviewId, req.user.userId);
        if (!question || question.state !== 'OPEN') throw new Error('Question unavailable');
        await writeEvent({ type: 'token', content: question.question });
        res.write('data: [DONE]\n\n');
      } catch {
        await writeEvent({ type: 'error', error: '请刷新并核验当前题目状态。' });
      }
      stopHeartbeat(); res.end(); return;
    }
    if (dto.operation !== 'ANSWER' || typeof dto.presentationId !== 'string' || !dto.presentationId.trim() || dto.presentationId.length > 256) {
      await writeEvent({ type: 'error', error: '请刷新页面，在已展示的当前题目下作答。' });
      stopHeartbeat(); res.end(); return;
    }

    let claim: Awaited<ReturnType<StreamMessageDeliveryService['claimCandidateMessage']>>;
    try {
      claim = await this.streamDelivery.claimCandidateMessage(
      interviewId,
      dto.content,
      dto.clientMessageId,
      dto.presentationId,
    );
    } catch {
      await writeEvent({ type: 'error', error: '回答保存结果尚待核验，请刷新查看状态。' });
      stopHeartbeat(); res.end(); return;
    }
    if (claim.state === 'conflict') {
      await writeEvent({ type: 'error', error: '请求标识与已有消息不匹配，请重新发送。' });
      stopHeartbeat();
      res.end();
      return;
    }
    if (claim.state === 'pending') {
      await writeEvent({ type: 'error', error: '上一次回答正在处理中或等待核验，请刷新查看状态。' });
      stopHeartbeat();
      res.end();
      return;
    }
    if (claim.state === 'replay') {
      await writeEvent({ type: 'token', content: claim.content });
      await finishStream('data: [DONE]\n\n');
      return;
    }
    const candidateMessage = claim.message;
    let labRunId: string | null = null;
    let fullResponse = '';
    let assistantPersisted = false;
    let answerClaim: { taskId: string; claimToken: string } | null = null;
    let dispatchStarted = false;

    try {
      const accepted = await this.questionPresentation.claimAnswer(interviewId, req.user.userId, dto.presentationId, candidateMessage.id);
      if (accepted.state !== 'CLAIMED' || !accepted.claimToken) throw new Error('The answer is pending or unknown');
      answerClaim = { taskId: accepted.taskId, claimToken: accepted.claimToken };
      const labRun = await this.interviewLab.startTurn(req.user.userId, interview, dto.content);
      labRunId = labRun.id;
      // Published policy and application association are required admission facts.
      // A failed initialization must never fall back to an empty policy.
      const approvedAgentPolicy = labRun.approvedPolicy;

      const ctx: AgentContext = {
        userId: interview.userId,
        sessionId: interviewId,
        position: interview.position,
        level: interview.level,
        // P0-3 + Control Plane 闭环：优先消费 Agent Lab 已发布版本的 modelConfig.provider
        provider: (dto as any).provider || (labRun as any).preferredProvider || (process.env.LLM_PRIMARY_PROVIDER === 'qwen' ? 'qwen' : 'deepseek'),
        answerMessageId: candidateMessage.id,
        answerTaskId: answerClaim.taskId,
        answerPresentationId: dto.presentationId,
        answerClaimToken: answerClaim.claimToken,
        interviewMode: interview.mode,
        practiceSkillId: interview.practiceSkill?.id,
        practiceSkillName: interview.practiceSkill?.name,
        targetJobId: interview.targetJobId || undefined,
        targetJobProfileVersion: interview.targetJobProfileVersion || undefined,
        approvedAgentPolicy,
      };

      // 默认走 multi 模式（LangGraph Supervisor 拓扑），SSE 流式逐 token 推送
      // 路径：processMessage → MultiAgentService.stream → graph.stream(streamMode='messages')
      // LlmGatewayChatModel adapter 确保 multi 模式也经过 LlmGateway（P0 缓存层）
      // llm-direct 模式走 LlmGatewayService.streamChat（纯 LLM，无 Agent 拓扑）
      dispatchStarted = true;
      for await (const event of this.agent.processMessage(ctx, dto.content)) {
        const quotaFailure = tenantContext.getStore()?.quotaFailure;
        if (quotaFailure) throw new HttpException(quotaFailure, quotaFailure.status);
        if (event.type === 'error') {
          throw new Error(event.error || 'Interview response failed');
        }
        if (event.type === 'token' && event.content) {
          fullResponse += event.content;
        }
        const candidateEvent = toCandidateStreamEvent(event);
        if (candidateEvent) {
          await writeEvent(candidateEvent);
        }
      }

      const quotaFailure = tenantContext.getStore()?.quotaFailure;
      if (quotaFailure) throw new HttpException(quotaFailure, quotaFailure.status);
      const totalPrompt = Math.ceil((dto.content.length + fullResponse.length * 0.3) / 2);
      const totalCompletion = Math.ceil(fullResponse.length / 2);

      if (!fullResponse) {
        throw new Error('Interview response was empty');
      }
      await this.streamDelivery.persistAssistantResponse(
        interviewId,
        candidateMessage.id,
        fullResponse,
        totalPrompt,
        totalCompletion,
      );
      assistantPersisted = true;
      await this.questionPresentation.finishAnswer(interviewId, req.user.userId, dto.presentationId, candidateMessage.id, answerClaim.claimToken);
      await this.questionPresentation.presentCurrent(interviewId, req.user.userId);

      // Token 用量仅持久化在受保护的成本记录中，不进入候选人 SSE 合同。
      if (labRunId) {
        await this.interviewLab.completeTurn(labRunId, fullResponse).catch(() => undefined);
      }

      // 2026-06-23 修复：等 [DONE] 真正 flush 到 TCP 再 res.end()
      // 之前的 res.end() 是异步的,不等 res.write 完成,客户端可能 fetch done=true
      // 早于 [DONE] 到达,前端 setStreaming(false) 路径失效,按钮一直 loading。
      // 现在用 Promise 包装 res.end(),等 socket 真正关闭（断连时自动安全跳过）。
      await finishStream('data: [DONE]\n\n');
    } catch (err: any) {
      if (answerClaim) {
        if (dispatchStarted) {
          await this.questionPresentation.markUnknown(interviewId, req.user.userId, dto.presentationId, candidateMessage.id, answerClaim.claimToken).catch(() => undefined);
        } else {
          await this.questionPresentation.releaseBeforeDispatch(interviewId, req.user.userId, dto.presentationId, candidateMessage.id, answerClaim.claimToken).catch(() => undefined);
        }
      }
      if (!assistantPersisted && (!answerClaim || !dispatchStarted)) {
        await this.streamDelivery.releaseUnansweredMessage(candidateMessage.id).catch(() => undefined);
      }
      if (labRunId) await this.interviewLab.failTurn(labRunId, err).catch(() => undefined);
      // 错误路径也要等 flush 完成（客户端已断开时安全跳过）
      await finishStream(`data: ${JSON.stringify({ type: 'error', error: tenantContext.getStore()?.quotaFailure?.message || '当前回答暂时无法处理，请稍后重试。', ...(tenantContext.getStore()?.quotaFailure ? { code: tenantContext.getStore()!.quotaFailure!.code } : {}) })}\n\n`);
    }
  }

  /**
   * 候选人消费端 👍/👎 反馈回流到 Agent Lab Bad Case 队列（零模型调用、租户隔离、服务端脱敏）。
   */
  @Post(':interviewId/feedback')
  async submitCandidateFeedback(
    @Param('interviewId') interviewId: string,
    @Body() body: { rating?: string; category?: string; comment?: string },
    @Req() req: any,
  ) {
    const rating = body?.rating === 'UP' ? 'UP' : body?.rating === 'DOWN' ? 'DOWN' : null;
    if (!rating) {
      throw new HttpException('rating 仅支持 UP 或 DOWN', HttpStatus.BAD_REQUEST);
    }
    await requireOwnedInterview(this.prisma, interviewId, req.user.userId);
    const latestRun = await this.prisma.run.findFirst({
      where: { externalRunId: interviewId, application: 'interview' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!latestRun) {
      return { recorded: false, reason: 'no_linked_run' };
    }
    const sanitizedComment = typeof body.comment === 'string' && body.comment.trim()
      ? body.comment
          .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
          .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{16,})\b/g, '[REDACTED_SECRET]')
          .replace(/\b1[3-9]\d{9}\b/g, '[REDACTED_PHONE]')
          .trim()
          .slice(0, 500)
      : null;
    const category = typeof body.category === 'string' && body.category.trim()
      ? body.category.trim().slice(0, 64)
      : null;
    const created = await this.prisma.runFeedback.create({
      data: {
        runId: latestRun.id,
        rating,
        category,
        comment: sanitizedComment,
        sourceApp: 'interview-web',
        submittedByUserId: req.user.userId,
      },
      select: { id: true, runId: true, rating: true, createdAt: true },
    });
    return { recorded: true, feedback: created };
  }
}
