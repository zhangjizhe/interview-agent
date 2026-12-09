import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Logger,
  Optional,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InterviewAgentService } from '../../agent/interview-agent.service';
import { MultiAgentService } from '../../agent/multi-agent.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { MemoryService } from '../../memory/memory.service';
import { ResumeRAGService } from '../services/resume-rag.service';
import { EvaluationService } from '../services/evaluation.service';
import { TrainingService } from '../services/training.service';
import { UsageService } from '../../llm/usage/usage.service';
import { isStartIdempotencyConflict } from '../../llm/usage/quota.service';
import { practiceStartFingerprint } from '../practice-start-receipt';
import type { ChatMessage } from '../../llm/providers/types';
import { requireOwnedInterview } from '../../../common/ownership.util';
import { tenantContext } from '../../organizations/tenant-context';
import { QuestionPresentationService } from '../services/question-presentation.service';
import { QuestionConfirmationService } from '../services/question-confirmation.service';
import { InterviewLabBridgeService } from '../../agent-lab/interview-lab-bridge.service';

interface StartInterviewDto {
  userId: string;
  position: string;
  level?: string;
  resumeText?: string;
  targetJobId?: string;
  mode?: 'FULL_SIMULATION' | 'SKILL_PRACTICE';
  practiceSkillId?: string;
  trainingRecommendationId?: string;
}

/**
 * 面试生命周期（列表 / 统计 / 启动 / 空房间 / 删除 / checkpoint / 记忆 / 详情 / 确认 / 结束）
 *
 * 拆 controller 历史：原 InterviewController 1289 行，2026-06-23 按业务域拆为 5 个 controller。
 * 9 个 endpoint：list / stats / start / empty-rooms / delete / checkpoint / memories / getById /
 * confirm-resume / end。
 *
 * 路由顺序保证：本 controller 的静态路由（list/stats/empty-rooms/memories）必须在 :interviewId
 * 之前；module 注册时 LifecycleController 排在最前面（NestJS 按 controller 注册顺序匹配）。
 *
 * 关联：resolveUserId 提到 util 文件，本 controller 和 ResumeController 共用。
 */
@Controller('interview')
export class InterviewLifecycleController {
  private readonly logger = new Logger(InterviewLifecycleController.name);

  constructor(
    private agent: InterviewAgentService,
    private multiAgent: MultiAgentService,
    private prisma: PrismaService,
    private memory: MemoryService,
    private resumeRag: ResumeRAGService,
    private evaluation: EvaluationService,
    private training: TrainingService,
    private usage: UsageService,
    private questionConfirmation: QuestionConfirmationService,
    private questionPresentation: QuestionPresentationService,
    @Optional() private redis?: RedisService,
    @Optional() private interviewLab?: InterviewLabBridgeService,
  ) {}

  // ===== 静态路由（必须在 :interviewId 之前）=====

  @Get('list')
  async listInterviews(@Req() req: any) {
    const userId = req.user.userId;
    const interviews = await this.prisma.interview.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      include: {
        report: true,
        messages: true,
        sessionSnapshot: {
          select: {
            id: true,
            applicationId: true,
            agentId: true,
            agentVersionId: true,
            version: true,
            adapterId: true,
            fingerprints: true,
            createdAt: true,
          },
        },
      },
    });
    const resumes = await this.resumeRag.searchByUser(userId, 1).catch(() => []);
    const latest = resumes[0] || null;
    return interviews.map((iv) => ({
      ...iv,
      display: {
        resumeName: latest?.name || null,
        summary: latest?.summary || null,
        position: iv.position,
        level: iv.level,
        startedAt: iv.startedAt,
        status: iv.status,
        reportScore: iv.report?.overallScore ?? null,
      },
    }));
  }

  @Get('stats')
  async tokenStats(@Req() req: any) {
    const interviews = await this.prisma.interview.findMany({
      where: { userId: req.user.userId },
      include: { messages: true },
    });

    let totalTokens = 0;
    let totalPrompt = 0;
    let totalCompletion = 0;
    for (const iv of interviews) {
      for (const m of iv.messages) {
        totalPrompt += m.promptTokens || 0;
        totalCompletion += m.completionTokens || 0;
      }
    }
    totalTokens = totalPrompt + totalCompletion;

    return {
      totalTokens,
      totalPrompt,
      totalCompletion,
      totalInterviews: interviews.length,
      completedInterviews: interviews.filter((i) => i.status === 'COMPLETED').length,
    };
  }

  @Post('start')
  async startInterview(
    @Body() dto: StartInterviewDto,
    @Req() req: any,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
  ) {
    const userId = req.user.userId;
    const mode = dto.mode || 'FULL_SIMULATION';
    if (mode !== 'FULL_SIMULATION' && mode !== 'SKILL_PRACTICE') {
      throw new BadRequestException('Unsupported interview mode');
    }
    if (mode === 'FULL_SIMULATION' && dto.practiceSkillId) {
      throw new BadRequestException('Practice skill is only valid for skill practice');
    }
    if (dto.trainingRecommendationId && mode !== 'SKILL_PRACTICE') {
      throw new BadRequestException('Training retest requires skill practice mode');
    }

    const rawIdemKey = idempotencyKeyHeader ?? req?.headers?.['idempotency-key'];
    const idempotencyKey = typeof rawIdemKey === 'string' ? rawIdemKey.trim() : '';
    if (rawIdemKey !== undefined && !/^[A-Za-z0-9:_-]{8,128}$/.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key 格式无效，需为 8-128 位字母、数字、冒号、下划线或连字符');
    }

    const redisClient = idempotencyKey ? this.redis?.getClient?.() : undefined;
    const fingerprint = idempotencyKey
      ? practiceStartFingerprint({
          mode,
          targetJobId: dto.targetJobId,
          practiceSkillId: dto.practiceSkillId,
          trainingRecommendationId: dto.trainingRecommendationId,
          position: dto.position,
          level: dto.level,
        })
      : '';
    const orgId = tenantContext.getStore()?.organizationId || 'default';
    const idemRedisKey = idempotencyKey ? `interview:start:idem:${orgId}:${userId}:${idempotencyKey}` : '';

    if (idempotencyKey) {
      const stored = await this.findStartReceipt(orgId, userId, idempotencyKey);
      if (stored) return this.replayStart(userId, stored, fingerprint);
    }

    if (redisClient && idemRedisKey) {
      const acquired = await redisClient.set(idemRedisKey, `PENDING:${fingerprint}`, 'EX', 60, 'NX');
      if (acquired !== 'OK') {
        const existing = await redisClient.get(idemRedisKey);
        if (existing === `PENDING:${fingerprint}`) {
          throw new ConflictException('相同的面试创建请求正在处理中，请稍候刷新记录核对。');
        }
        const donePrefix = `DONE:${fingerprint}:`;
        if (existing?.startsWith(donePrefix)) {
          const existingInterviewId = existing.slice(donePrefix.length);
          const existingInterview = await this.prisma.interview.findFirst({
            where: { id: existingInterviewId, userId, organizationId: orgId },
          });
          if (!existingInterview) {
            throw new ConflictException('该 Idempotency-Key 对应的面试已失效或被删除，请使用新请求重试。');
          }
          return this.replayStart(userId, existingInterview, fingerprint);
        }
        throw new ConflictException('Idempotency-Key 已被其他请求参数使用，请勿复用。');
      }
    }

    try {
      await this.usage.assertInterviewAllowed(userId);
      const resumes = await this.resumeRag.searchByUser(userId, 1).catch(() => []);
      if (resumes.length === 0) {
        throw new BadRequestException(
          '请先上传简历（支持 .pdf / .md / .txt 格式）',
        );
      }

      let targetJob: { id: string; title: string; level: string | null; profileVersion: number } | null = null;
      if (dto.targetJobId) {
        targetJob = await this.prisma.targetJob.findFirst({
          where: { id: dto.targetJobId, userId },
          select: { id: true, title: true, level: true, profileVersion: true },
        });
        if (!targetJob) {
          throw new BadRequestException('Target job not found');
        }
      }

      let practiceSkillId: string | null = null;
      if (mode === 'SKILL_PRACTICE') {
        if (!targetJob || !dto.practiceSkillId) {
          throw new BadRequestException('Skill practice requires a target job and selected skill');
        }
        const requirement = await this.prisma.jobSkillRequirement.findFirst({
          where: { targetJobId: targetJob.id, skillId: dto.practiceSkillId },
          include: { skill: { select: { id: true, isActive: true } } },
        });
        if (!requirement?.skill.isActive) {
          throw new BadRequestException('Selected skill is not available for this target job');
        }
        practiceSkillId = requirement.skillId;
      }

      const position = targetJob?.title || dto.position;
      const level = targetJob?.level || dto.level || 'P5';
      let interview;
      try {
        interview = await this.usage.createInterview({
          userId,
          position,
          level,
          mode,
          targetJobId: targetJob?.id,
          targetJobProfileVersion: targetJob?.profileVersion,
          practiceSkillId,
          status: 'IN_PROGRESS',
          summary: resumes[0]?.name ? `候选：${resumes[0].name}` : null,
          ...(idempotencyKey ? { startIdempotencyKey: idempotencyKey, startRequestFingerprint: fingerprint } : {}),
        });
      } catch (error) {
        if (idempotencyKey && isStartIdempotencyConflict(error)) {
          const raced = await this.findStartReceipt(orgId, userId, idempotencyKey);
          if (raced) return this.replayStart(userId, raced, fingerprint);
        }
        throw error;
      }
      if (dto.trainingRecommendationId && practiceSkillId && targetJob) {
        try {
          await this.training.attachRetest(
            userId,
            dto.trainingRecommendationId,
            interview.id,
            targetJob.id,
            practiceSkillId,
          );
        } catch (error) {
          await this.usage.cancelFailedInterview(interview.id);
          throw error;
        }
      }

      if (this.interviewLab) {
        try {
          const snapshot = await this.interviewLab.bindSessionSnapshot(userId, interview.id, { requirePublished: false });
          if (snapshot) {
            (interview as any).sessionSnapshot = {
              id: snapshot.id,
              applicationId: snapshot.applicationId,
              agentId: snapshot.agentId,
              agentVersionId: snapshot.agentVersionId,
              version: snapshot.version,
              adapterId: snapshot.adapterId,
              fingerprints: snapshot.fingerprints,
              createdAt: snapshot.createdAt,
            };
          }
        } catch (error) {
          await this.usage.cancelFailedInterview(interview.id);
          throw error;
        }
      }

      if (redisClient && idemRedisKey) {
        await redisClient.set(idemRedisKey, `DONE:${fingerprint}:${interview.id}`, 'EX', 900).catch(() => {
          this.logger.warn(`Failed to persist start idempotency receipt for interview ${interview.id}`);
        });
      }

      return {
        interviewId: interview.id,
        interview,
        resume: resumes[0], // 简历摘要给前端展示确认面板
        resumeConfirmed: false, // 强制用户点确认才开始面试
      };
    } catch (error) {
      if (redisClient && idemRedisKey) {
        await redisClient.del(idemRedisKey).catch(() => {});
      }
      throw error;
    }
  }

  /**
   * 列出「30 分钟前开始、0 条消息、状态仍为 ACTIVE」的面试
   * 前端首页会调这个端点，弹窗让用户确认是否删除
   */
  @Get('empty-rooms')
  async listEmptyRooms(
    @Req() req: any,
    @Query('idleMinutes') idleMinutes?: string,
  ) {
    const userId = req.user.userId;

    const minutes = idleMinutes ? parseInt(idleMinutes, 10) : 30;
    const threshold = new Date(Date.now() - minutes * 60 * 1000);

    // 找出：status=IN_PROGRESS + 0 条消息 + startedAt < threshold
    // v13 schema 没有 createdAt，用 startedAt 代替
    // _count 在 Prisma 5.22 + 该 schema 下不支持，改用 messages: { none: true } 表达"没有消息"
    const candidates = await this.prisma.interview.findMany({
      where: {
        userId,
        status: 'IN_PROGRESS',
        startedAt: { lt: threshold },
        messages: { none: {} },
      },
      orderBy: { startedAt: 'desc' },
    });

    const emptyRooms = candidates.map((c) => ({
      id: c.id,
      position: c.position,
      level: c.level,
      startedAt: c.startedAt.toISOString(),
      idleMinutes: Math.floor((Date.now() - c.startedAt.getTime()) / 60000),
    }));

    return { userId, idleMinutes: minutes, emptyRooms, count: emptyRooms.length };
  }

  /**
   * 直接删除指定面试（前端弹窗确认后调用）
   *
   * 归属校验：userId 必填，不传或查不到 user 一律拒绝——不留"跳过校验"的口子。
   * 修复 P0-4：之前 `if (userId)` 整个 if 块可被不传 userId 绕过，导致任何
   * 拿到 interviewId 的人都能删除任意面试。
   */
  @Delete(':interviewId')
  async deleteInterview(
    @Param('interviewId') interviewId: string,
    @Req() req: any,
  ) {
    await requireOwnedInterview(this.prisma, interviewId, req.user.userId);

    const result = await this.prisma.interview.deleteMany({
      where: {
        id: interviewId,
        userId: req.user.userId,
        status: 'IN_PROGRESS',
        messages: { none: {} },
        report: { is: null },
      },
    });
    if (result.count !== 1) {
      throw new ConflictException('仅允许删除尚未产生对话或评价的进行中空面试，请刷新记录后核对。');
    }
    this.logger.log(`Deleted empty interview ${interviewId} (manual cleanup)`);
    return { deleted: true, reason: 'manual_cleanup' };
  }

  /**
   * 查看 LangGraph thread 状态（断点续跑 + 历史 step）
   * GET /interview/:interviewId/checkpoint
   */
  @Get(':interviewId/checkpoint')
  async getCheckpoint(@Param('interviewId') interviewId: string, @Req() req: any) {
    await requireOwnedInterview(this.prisma, interviewId, req.user.userId);
    if (!this.multiAgent.isEnabled()) {
      return { enabled: false };
    }
    const state = await this.multiAgent.getState(interviewId);
    const checkpoints = await this.multiAgent.listCheckpoints(interviewId);
    return {
      enabled: true,
      threadId: interviewId,
      hasState: !!state,
      checkpointCount: checkpoints.length,
      // 最近 5 个 checkpoint 摘要
      recentCheckpoints: checkpoints.slice(0, 5).map((cp: any) => ({
        checkpointId: cp.config?.configurable?.checkpoint_id,
        step: cp.metadata?.step,
        ts: cp.metadata?.ts,
        writes: cp.metadata?.writes,
      })),
      // 当前 state 摘要
      stateSnapshot: state
        ? {
          values: (state as any).values,
          next: (state as any).next,
          config: (state as any).config,
        }
        : null,
    };
  }

  // ===== 动态路由 =====

  @Get('memories/:userId')
  async getMemories(@Param('userId') userId: string, @Req() req: any) {
    if (userId !== req.user.userId) {
      throw new BadRequestException('Cannot access another user memories');
    }
    const memories = await this.memory.getAllMemories(userId);
    return { userId, memories, count: memories.length };
  }

  @Get(':interviewId')
  async getInterview(@Param('interviewId') interviewId: string, @Req() req: any) {
    const interview: any = await requireOwnedInterview(this.prisma, interviewId, req.user.userId, {
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        report: true,
        sessionSnapshot: {
          select: {
            id: true,
            applicationId: true,
            agentId: true,
            agentVersionId: true,
            version: true,
            adapterId: true,
            fingerprints: true,
            createdAt: true,
          },
        },
      },
    });
    const resumes = await this.resumeRag.searchByUser(interview.userId, 1).catch(() => []);
    const latest = resumes[0] || null;
    // 修复 2026-06-22：IN_PROGRESS interview 不返回 report，避免前端进入"已完成"页面
    // 而是显示聊天界面。COMPLETED 才返回 report 让前端展示报告。
    // 双层防御：后端是数据层（其他调用方也受益），前端是 UI 层（即使后端漏过滤也不显示）。
    const isCompleted = interview.status === 'COMPLETED';
    let sessionSnapshot = interview.sessionSnapshot ?? null;
    let recoveryStatus: 'OK' | 'UNRECOVERABLE_LEGACY' = 'OK';
    if (!isCompleted && interview.status === 'IN_PROGRESS' && !sessionSnapshot && this.interviewLab?.bindSessionSnapshot) {
      try {
        const bound = await this.interviewLab.bindSessionSnapshot(req.user.userId, interviewId, {
          requirePublished: false,
        });
        if (bound) {
          sessionSnapshot = {
            id: bound.id,
            applicationId: bound.applicationId,
            agentId: bound.agentId,
            agentVersionId: bound.agentVersionId,
            version: bound.version,
            adapterId: bound.adapterId,
            fingerprints: bound.fingerprints,
            createdAt: bound.createdAt,
          };
        } else if (Array.isArray(interview.messages) && interview.messages.length > 0) {
          recoveryStatus = 'UNRECOVERABLE_LEGACY';
        }
      } catch (err) {
        if (err instanceof ConflictException) {
          recoveryStatus = 'UNRECOVERABLE_LEGACY';
        }
      }
    }
    return {
      ...interview,
      sessionSnapshot,
      recoveryStatus,
      resume: latest ? {
        name: latest.name || null,
        position: latest.position,
        summary: latest.summary,
        skills: latest.skills,
        createdAt: latest.createdAt,
      } : null,
      resumeConfirmed: interview.resumeConfirmed,
      questionProtocol: 'presentation/v1',
      currentQuestion: await this.questionPresentation.readCurrent(interviewId, req.user.userId),
      // IN_PROGRESS 时 report 字段置 null，前端 setReport(null) 不触发报告视图
      report: isCompleted ? interview.report : null,
    };
  }

  /**
   * 用户确认简历，开始面试
   * POST /interview/:interviewId/confirm-resume
   */
  @Post(':interviewId/confirm-resume')
  async confirmResume(@Param('interviewId') interviewId: string, @Req() req: any) {
    return this.questionConfirmation.confirm(interviewId, req.user.userId);
  }

  @Post(':interviewId/end')
  async endInterview(@Param('interviewId') interviewId: string, @Req() req: any) {
    const ending = await this.questionPresentation.reserveEnd(interviewId, req.user.userId);
    if (ending.state === 'EMPTY_DELETED') return { deleted: true, reason: ending.reason };
    if (ending.state === 'ALREADY_ENDED') {
      if (!ending.interview.report) throw new ConflictException('报告正在生成或结果尚待核验，请刷新查看状态。');
      return { report: ending.interview.report, evaluationRunId: ending.interview.report.currentEvaluationRunId, repeated: true };
    }
    const interview: any = ending.interview;

    // 2026-06-23 修复：try/catch/finally 兜底 status='COMPLETED' 写入
    // 原 bug：generateReport → upsert report → memory.memorize → update status
    // 若 generateReport 或 memory 抛错，status 仍是 IN_PROGRESS，
    // 用户刷新页面看到 report=null + 聊天区 + textarea 可输入 → "二次进入还可点击"
    // 现在：try 块跑核心流程，catch 兜底生成错误报告，finally 强制 status=COMPLETED
    let conversation: ChatMessage[] = [];
    const totalTokens = interview.messages.reduce(
      (sum, m) => sum + (m.promptTokens || 0) + (m.completionTokens || 0),
      0,
    );
    const endedAt = interview.endedAt;
    const durationMs = endedAt.getTime() - interview.startedAt.getTime();
    const durationMin = Math.max(1, Math.round(durationMs / 60000));

    let report: any = null;
    let savedReport: any;
    let evaluationRunId: string | null = null;
    let leaveInFlight = false;
    let workingState: any = { coveredSkills: [], scoreHistory: [] };
    let user: any = null;
    let resume: any = null;

    try {
      const evaluation = await this.evaluation.beginFinalEvaluation(interviewId);
      if (evaluation.inFlight) {
        leaveInFlight = true;
        throw new ConflictException('最终评价正在处理或需要核验，请刷新查看，不会再次调用模型。');
      }
      conversation = evaluation.answers.flatMap(answer => [
        { role: 'assistant' as const, content: answer.question.question },
        { role: 'user' as const, content: answer.content },
      ]);
      evaluationRunId = evaluation.run.id;
      if (evaluation.existing) {
        savedReport = await this.prisma.report.findFirst({
          where: { currentEvaluationRunId: evaluation.run.id },
        });
        report = evaluation.run.reportPayload;
      } else {
      report = await this.agent.generateReport(
        {
          userId: interview.userId,
          sessionId: interviewId,
          position: interview.position,
          level: interview.level,
        },
        conversation,
      );
      savedReport = await this.evaluation.completeFinalEvaluation(
        evaluation.run.id,
        report,
        report.model,
      );
      }

      // 候选人画像构建（失败不阻塞 status 更新）
      workingState = await this.memory.getWorkingState(interviewId);
      user = await this.prisma.user.findUnique({ where: { id: interview.userId } });
      const resumes = await this.resumeRag.searchByUser(interview.userId, 1).catch(() => []);
      resume = resumes[0] || null;
    } catch (err: any) {
      if (err instanceof ConflictException) throw err;
      this.logger.error(`[end] final evaluation failed: ${err.message}`);
      if (evaluationRunId) {
        await this.evaluation.failFinalEvaluation(evaluationRunId, err);
      }
    } finally {
      // 重叠的最终评价不能改写对方的完成摘要。正常结束仍写成 COMPLETED，
      // 避免报告失败后房间还能继续作答。不要在 finally 里 return，否则会吞掉冲突错误。
      if (!leaveInFlight) {
        await this.prisma.interview.update({
          where: { id: interviewId },
          data: {
            status: 'COMPLETED',
            endedAt,
            summary: report ? `总 token: ${totalTokens}, 得分: ${report.overallScore}` : '报告结果尚未确认',
          },
        });
        this.logger.log(`[end] interview ${interviewId} status=COMPLETED`);
      }
    }

    if (!savedReport) throw new ServiceUnavailableException('报告生成结果尚未确认，请刷新面试状态后核验。');

    // ===== 结构化归档：长期记忆（独立 try/catch，不影响主流程） =====
    try {
      const candidateProfile = {
        userId: interview.userId,
        name: resume?.name || user?.name || '匿名',
        position: interview.position,
        level: interview.level,
        skills: [...(workingState.coveredSkills || []), ...(resume?.skills || [])],
        scoreHistory: workingState.scoreHistory || [],
        overallScore: report?.overallScore ?? null,
        strengths: report?.strengths ?? [],
        weaknesses: report?.weaknesses ?? [],
        durationMin,
        messageCount: interview.messages.length,
        startedAt: interview.startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
      };
      await this.memory.memorize(interview.userId, [
        { role: 'system', content: `【候选人画像】\n${JSON.stringify(candidateProfile, null, 2)}` },
        ...conversation.slice(-10),
      ]);
      this.logger.log(`Archived candidate profile for ${interview.userId}`);
    } catch (err: any) {
      this.logger.error(`Failed to archive candidate profile: ${err.message}`);
    }

    return {
      report: savedReport,
      ...(report || {}),
      evaluationRunId,
      totalTokens,
      candidate: {
        userId: interview.userId,
        name: resume?.name || user?.name || '匿名',
        position: interview.position,
        level: interview.level,
        startedAt: interview.startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        durationMin,
        messageCount: interview.messages.length,
        resumeName: resume?.name || null,
        resumeSkills: resume?.skills || null,
        coveredSkills: workingState.coveredSkills || [],
        questionIndex: workingState.questionIndex || 0,
      },
    };
  }

  private findStartReceipt(organizationId: string, userId: string, idempotencyKey: string) {
    return this.prisma.interview.findFirst({
      where: { organizationId, userId, startIdempotencyKey: idempotencyKey },
    });
  }

  private async replayStart(
    userId: string,
    interview: { id: string; resumeConfirmed?: boolean | null; startRequestFingerprint?: string | null },
    fingerprint: string,
  ) {
    if (!interview.startRequestFingerprint || interview.startRequestFingerprint !== fingerprint) {
      throw new ConflictException('Idempotency-Key 已被其他请求参数使用，请勿复用。');
    }
    const resumes = await this.resumeRag.searchByUser(userId, 1).catch(() => []);
    return {
      interviewId: interview.id,
      interview,
      resume: resumes[0] || null,
      resumeConfirmed: Boolean(interview.resumeConfirmed),
      idempotentReplay: true,
    };
  }
}
