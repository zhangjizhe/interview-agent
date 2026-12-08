import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { LlmGatewayService } from '../llm/llm.gateway.service';
import { LlmPricingCatalogService } from '../llm/cost/llm-pricing-catalog.service';
import type { ChatParams } from '../llm/providers/types';
import { tenantContext } from '../organizations/tenant-context';
import {
  AgentTeamDefinition,
  AgentTeamRole,
  TEAM_END_TARGET,
  applyStateUpdates,
  resolveNextTransition,
  validateAgentTeamDefinition,
} from './agent-team.contract';
import { OtelGenAiTracer } from './otel-genai.tracer';
import { CreditsService } from './credits.service';
import { LabOperationRecorder, recordLabOperationWithFallback } from './lab-operation-recorder.service';

export interface TeamHistoryEntry {
  seq: number;
  kind: 'user' | 'role';
  roleId?: string;
  roleLabel?: string;
  content: string;
  statePatch?: Record<string, unknown>;
  guardrailFallback?: boolean;
  createdAt: string;
}

export interface TeamStreamEvent {
  seq: number;
  type: 'session.started' | 'role.start' | 'delta' | 'state.patch' | 'role.end' | 'await_input' | 'done' | 'error';
  roleId?: string;
  roleLabel?: string;
  text?: string;
  patch?: Record<string, unknown>;
  state?: Record<string, unknown>;
  status?: string;
  error?: string;
  timestamp: string;
}

export type TeamEventSink = (event: TeamStreamEvent) => Promise<void> | void;

const EVENTS_TTL_SECONDS = 3600;
const MAX_CACHED_EVENTS = 500;

@Injectable()
export class AgentTeamRuntimeService {
  private readonly logger = new Logger(AgentTeamRuntimeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LlmGatewayService,
    private readonly pricing: LlmPricingCatalogService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly tracer?: OtelGenAiTracer,
    @Optional() private readonly credits?: CreditsService,
    @Optional() private readonly operationRecorder?: LabOperationRecorder,
  ) {}

  private orgId() {
    return tenantContext.getStore()?.organizationId || 'default-organization';
  }

  private eventsKey(sessionId: string) {
    return `agent-team:v1:events:${this.orgId()}:${sessionId}`;
  }

  private async publishEvent(sessionId: string, event: TeamStreamEvent, sink?: TeamEventSink) {
    if (this.redis) {
      try {
        const client = this.redis.getClient();
        const key = this.eventsKey(sessionId);
        await client.rpush(key, JSON.stringify(event));
        await client.ltrim(key, -MAX_CACHED_EVENTS, -1);
        await client.expire(key, EVENTS_TTL_SECONDS);
      } catch (err: any) {
        this.logger.warn(`AgentTeam Redis event cache write skipped: ${err?.message || 'unknown'}`);
      }
    }
    if (sink) await sink(event);
  }

  private async loadTeamVersion(userId: string, agentId: string, agentVersionId?: string) {
    const agent = await this.prisma.agent.findFirst({
      where: {
        id: agentId,
        status: { not: 'ARCHIVED' },
        workspace: { ownerId: userId },
      },
      include: { currentVersion: true },
    });
    if (!agent) throw new NotFoundException('Agent 不存在或无权访问');

    const version = agentVersionId
      ? await this.prisma.agentVersion.findFirst({
          where: { id: agentVersionId, agentId: agent.id },
        })
      : agent.currentVersion;
    if (!version) throw new BadRequestException('未找到可用的 Agent Team 版本');

    const definition = validateAgentTeamDefinition(version.runtimeConfig);
    const roleVersions = new Map<string, any>();
    for (const role of definition.roles) {
      const child = await this.prisma.agentVersion.findFirst({
        where: {
          id: role.agentVersionId,
          parentAgent: { workspaceId: agent.workspaceId, status: { not: 'ARCHIVED' } },
        },
      });
      if (!child) throw new BadRequestException(`角色 ${role.id} 绑定的版本不存在或不属于当前工作区`);
      roleVersions.set(role.id, child);
    }

    return { agent, version, definition, roleVersions };
  }

  async startSession(
    userId: string,
    params: {
      agentId: string;
      agentVersionId?: string;
      externalSessionId?: string;
      initialInput: string;
      initialState?: Record<string, unknown>;
    },
    sink?: TeamEventSink,
  ) {
    let createdSessionId: string | undefined;
    try {
      const initialInput = String(params.initialInput || '').trim();
      if (!initialInput || initialInput.length > 10000) {
        throw new BadRequestException('初始输入须为 1 至 10000 字符');
      }
      const { agent, version, definition, roleVersions } = await this.loadTeamVersion(
        userId,
        params.agentId,
        params.agentVersionId,
      );

      const mergedState: Record<string, unknown> = {
        ...definition.initialState,
        ...(params.initialState || {}),
        turnCount: 0,
      };

      const initialHistory: TeamHistoryEntry[] = [
        {
          seq: 1,
          kind: 'user',
          content: initialInput,
          createdAt: new Date().toISOString(),
        },
      ];

      const session = await this.prisma.agentTeamSession.create({
        data: {
          organizationId: this.orgId(),
          workspaceId: agent.workspaceId,
          agentId: agent.id,
          agentVersionId: version.id,
          externalSessionId: params.externalSessionId || null,
          createdByUserId: userId,
          status: 'ACTIVE',
          currentRoleId: definition.entryRoleId,
          state: mergedState as any,
          history: initialHistory as any,
          checkpointSeq: 1,
          turnCount: 0,
          maxTurns: definition.maxTurns,
        },
      });
      createdSessionId = session.id;

      await this.publishEvent(
        session.id,
        {
          seq: 1,
          type: 'session.started',
          roleId: definition.entryRoleId,
          state: mergedState,
          status: 'ACTIVE',
          timestamp: new Date().toISOString(),
        },
        sink,
      );

      const result = await this.advanceUntilPauseOrEnd(userId, session.id, definition, roleVersions, initialInput, sink);
      await recordLabOperationWithFallback(
        this.operationRecorder,
        this.prisma,
        userId,
        'TEAM_SESSION_START',
        'TEAM_SESSION',
        session.id,
        'new-team-session',
        'SUCCEEDED',
      );
      return result;
    } catch (error) {
      await recordLabOperationWithFallback(
        this.operationRecorder,
        this.prisma,
        userId,
        'TEAM_SESSION_START',
        'TEAM_SESSION',
        createdSessionId ?? params.agentId,
        'new-team-session',
        'REJECTED',
      );
      throw error;
    }
  }

  async submitTurn(
    userId: string,
    sessionId: string,
    userMessage: string,
    sink?: TeamEventSink,
  ) {
    try {
      const content = String(userMessage || '').trim();
      if (!content || content.length > 10000) {
        throw new BadRequestException('用户输入须为 1 至 10000 字符');
      }
      const session = await this.prisma.agentTeamSession.findFirst({
        where: { id: sessionId, organizationId: this.orgId(), createdByUserId: userId },
      });
      if (!session) throw new NotFoundException('会话不存在或无权访问');
      if (session.status !== 'WAITING_INPUT') {
        throw new ConflictException(`当前会话状态为 ${session.status}，无法提交新一轮输入`);
      }

      const { definition, roleVersions } = await this.loadTeamVersion(
        userId,
        session.agentId,
        session.agentVersionId,
      );

      const state = { ...((session.state as Record<string, unknown>) || {}) };
      const history = Array.isArray(session.history) ? ([...session.history] as unknown as TeamHistoryEntry[]) : [];
      const nextSeq = session.checkpointSeq + 1;
      history.push({
        seq: nextSeq,
        kind: 'user',
        content,
        createdAt: new Date().toISOString(),
      });

      // Determine next role after the paused role using transitions
      const pausedRoleId = session.currentRoleId || definition.entryRoleId;
      const transition = resolveNextTransition(definition, pausedRoleId, state);
      if (!transition || transition.toRoleId === TEAM_END_TARGET) {
        const completed = await this.prisma.agentTeamSession.update({
          where: { id: session.id },
          data: {
            status: 'COMPLETED',
            history: history as any,
            checkpointSeq: nextSeq,
            completedAt: new Date(),
          },
        });
        await this.publishEvent(
          session.id,
          { seq: nextSeq, type: 'done', state, status: 'COMPLETED', timestamp: new Date().toISOString() },
          sink,
        );
        await recordLabOperationWithFallback(
          this.operationRecorder,
          this.prisma,
          userId,
          'TEAM_SESSION_TURN',
          'TEAM_SESSION',
          session.id,
          'unknown-team-session',
          'SUCCEEDED',
        );
        return completed;
      }

      const nextState = applyStateUpdates(state, transition.stateUpdates);
      const nextTurnCount = session.turnCount + 1;
      nextState.turnCount = nextTurnCount;

      await this.prisma.agentTeamSession.update({
        where: { id: session.id },
        data: {
          status: 'ACTIVE',
          currentRoleId: transition.toRoleId,
          state: nextState as any,
          history: history as any,
          checkpointSeq: nextSeq,
          turnCount: nextTurnCount,
        },
      });

      const result = await this.advanceUntilPauseOrEnd(userId, session.id, definition, roleVersions, content, sink);
      await recordLabOperationWithFallback(
        this.operationRecorder,
        this.prisma,
        userId,
        'TEAM_SESSION_TURN',
        'TEAM_SESSION',
        session.id,
        'unknown-team-session',
        'SUCCEEDED',
      );
      return result;
    } catch (error) {
      await recordLabOperationWithFallback(
        this.operationRecorder,
        this.prisma,
        userId,
        'TEAM_SESSION_TURN',
        'TEAM_SESSION',
        sessionId,
        'unknown-team-session',
        'REJECTED',
      );
      throw error;
    }
  }

  async getSession(userId: string, sessionId: string) {
    const session = await this.prisma.agentTeamSession.findFirst({
      where: { id: sessionId, organizationId: this.orgId(), createdByUserId: userId },
    });
    if (!session) throw new NotFoundException('会话不存在或无权访问');
    return session;
  }

  async readEventsSince(userId: string, sessionId: string, afterSeq = 0): Promise<TeamStreamEvent[]> {
    const session = await this.getSession(userId, sessionId);
    if (!this.redis) return [];
    try {
      const rawItems = await this.redis.getClient().lrange(this.eventsKey(session.id), 0, -1);
      return rawItems
        .map((item) => {
          try {
            return JSON.parse(item) as TeamStreamEvent;
          } catch {
            return null;
          }
        })
        .filter((e): e is TeamStreamEvent => Boolean(e) && e.seq > afterSeq);
    } catch {
      return [];
    }
  }

  private async advanceUntilPauseOrEnd(
    userId: string,
    sessionId: string,
    definition: AgentTeamDefinition,
    roleVersions: Map<string, any>,
    latestUserInput: string,
    sink?: TeamEventSink,
  ) {
    let session = await this.prisma.agentTeamSession.findUniqueOrThrow({ where: { id: sessionId } });
    let state = { ...((session.state as Record<string, unknown>) || {}) };
    let history = Array.isArray(session.history) ? ([...session.history] as unknown as TeamHistoryEntry[]) : [];
    let seq = session.checkpointSeq;
    let totalTokens = session.totalTokens;
    let estimatedCost = session.estimatedCost;
    let turnCount = session.turnCount;
    let currentRoleId = session.currentRoleId;
    const startedAt = Date.now();
    const turnStartCost = estimatedCost;
    const reserveAmount = Math.min(definition.maxEstimatedCostCny, 0.5);
    const billingKeyBase = `team-turn:${sessionId}:${seq}`;
    let creditsReserved = false;

    if (this.credits && reserveAmount > 0) {
      await this.credits.reserveCredits({
        amountCny: reserveAmount,
        referenceType: 'agent-team-turn',
        referenceId: sessionId,
        idempotencyKey: `${billingKeyBase}:reserve`,
      });
      creditsReserved = true;
    }

    const settleIfReserved = async () => {
      if (!creditsReserved || !this.credits) return;
      creditsReserved = false;
      const turnActualCost = Math.max(0, estimatedCost - turnStartCost);
      await this.credits
        .settleCredits({
          reservedCny: reserveAmount,
          actualCny: turnActualCost,
          referenceType: 'agent-team-turn',
          referenceId: sessionId,
          idempotencyKey: `${billingKeyBase}:settle`,
        })
        .catch((err: any) => this.logger.warn(`AgentTeam credits settle skipped: ${err?.message || 'unknown'}`));
    };

    try {
      for (let step = 0; step < definition.maxStepsPerTurn; step++) {
        if (!currentRoleId || currentRoleId === TEAM_END_TARGET) {
          session = await this.prisma.agentTeamSession.update({
            where: { id: sessionId },
            data: {
              status: 'COMPLETED',
              currentRoleId: null,
              state: state as any,
              history: history as any,
              checkpointSeq: seq,
              turnCount,
              totalTokens,
              estimatedCost,
              completedAt: new Date(),
            },
          });
          seq += 1;
          await this.publishEvent(
            sessionId,
            { seq, type: 'done', state, status: 'COMPLETED', timestamp: new Date().toISOString() },
            sink,
          );
          await settleIfReserved();
          return session;
        }

        if (turnCount >= definition.maxTurns) {
          session = await this.prisma.agentTeamSession.update({
            where: { id: sessionId },
            data: {
              status: 'COMPLETED',
              currentRoleId: null,
              state: { ...state, terminatedReason: 'MAX_TURNS_REACHED' } as any,
              history: history as any,
              checkpointSeq: seq,
              turnCount,
              totalTokens,
              estimatedCost,
              completedAt: new Date(),
            },
          });
          seq += 1;
          await this.publishEvent(
            sessionId,
            { seq, type: 'done', state: session.state as any, status: 'COMPLETED', timestamp: new Date().toISOString() },
            sink,
          );
          await settleIfReserved();
          return session;
        }

        if (Date.now() - startedAt > definition.maxDurationMs) {
          throw new ConflictException('多角色状态机本轮执行超时');
        }
        if (estimatedCost >= definition.maxEstimatedCostCny) {
          throw new ConflictException('多角色状态机预算已达上限，停止后续角色调用');
        }

        const role = definition.roles.find((r) => r.id === currentRoleId);
        const roleVersion = roleVersions.get(currentRoleId);
        if (!role || !roleVersion) throw new BadRequestException(`未找到角色定义: ${currentRoleId}`);

        seq += 1;
        await this.publishEvent(
          sessionId,
          { seq, type: 'role.start', roleId: role.id, roleLabel: role.label, state, timestamp: new Date().toISOString() },
          sink,
        );

        const roleResult = await this.invokeRoleWithGuardrail(
          userId,
          sessionId,
          role,
          roleVersion,
          state,
          history,
          latestUserInput,
          async (deltaText) => {
            seq += 1;
            await this.publishEvent(
              sessionId,
              { seq, type: 'delta', roleId: role.id, roleLabel: role.label, text: deltaText, timestamp: new Date().toISOString() },
              sink,
            );
          },
        );

        totalTokens += roleResult.tokens;
        estimatedCost += roleResult.costCny;

        if (roleResult.statePatch && Object.keys(roleResult.statePatch).length > 0) {
          state = { ...state, ...roleResult.statePatch };
          seq += 1;
          await this.publishEvent(
            sessionId,
            {
              seq,
              type: 'state.patch',
              roleId: role.id,
              patch: roleResult.statePatch,
              state,
              timestamp: new Date().toISOString(),
            },
            sink,
          );
        }

        seq += 1;
        history.push({
          seq,
          kind: 'role',
          roleId: role.id,
          roleLabel: role.label,
          content: roleResult.text,
          ...(roleResult.statePatch ? { statePatch: roleResult.statePatch } : {}),
          ...(roleResult.guardrailFallback ? { guardrailFallback: true } : {}),
          createdAt: new Date().toISOString(),
        });

        await this.publishEvent(
          sessionId,
          { seq, type: 'role.end', roleId: role.id, roleLabel: role.label, text: roleResult.text, state, timestamp: new Date().toISOString() },
          sink,
        );

        // If this role awaits user input, persist L1 checkpoint and pause cleanly
        if (role.awaitUserInput) {
          seq += 1;
          session = await this.prisma.agentTeamSession.update({
            where: { id: sessionId },
            data: {
              status: 'WAITING_INPUT',
              currentRoleId: role.id,
              state: state as any,
              history: history as any,
              checkpointSeq: seq,
              turnCount,
              totalTokens,
              estimatedCost,
            },
          });
          await this.publishEvent(
            sessionId,
            { seq, type: 'await_input', roleId: role.id, roleLabel: role.label, state, status: 'WAITING_INPUT', timestamp: new Date().toISOString() },
            sink,
          );
          await settleIfReserved();
          return session;
        }

        // Otherwise evaluate dynamic transition rules (supports bounded cycles!)
        const transition = resolveNextTransition(definition, role.id, state);
        if (!transition || transition.toRoleId === TEAM_END_TARGET) {
          currentRoleId = null;
          continue;
        }

        state = applyStateUpdates(state, transition.stateUpdates);
        currentRoleId = transition.toRoleId;

        // Persist incremental L1 checkpoint after every role hop
        session = await this.prisma.agentTeamSession.update({
          where: { id: sessionId },
          data: {
            status: 'ACTIVE',
            currentRoleId,
            state: state as any,
            history: history as any,
            checkpointSeq: seq,
            turnCount,
            totalTokens,
            estimatedCost,
          },
        });
      }

      throw new ConflictException(`单轮内角色流转超过上限 (${definition.maxStepsPerTurn})，已中止防死循环`);
    } catch (error: any) {
      const msg = error?.message || 'Agent Team 执行失败';
      seq += 1;
      await this.prisma.agentTeamSession.update({
        where: { id: sessionId },
        data: {
          status: 'FAILED',
          state: state as any,
          history: history as any,
          checkpointSeq: seq,
          totalTokens,
          estimatedCost,
          lastError: msg,
        },
      });
      await this.publishEvent(
        sessionId,
        { seq, type: 'error', error: msg, status: 'FAILED', timestamp: new Date().toISOString() },
        sink,
      );
      if (creditsReserved && this.credits) {
        creditsReserved = false;
        await this.credits
          .refundCredits({
            amountCny: reserveAmount,
            referenceType: 'agent-team-turn',
            referenceId: sessionId,
            idempotencyKey: `${billingKeyBase}:refund`,
            note: `执行失败自动退回: ${msg.slice(0, 140)}`,
          })
          .catch((refundErr: any) =>
            this.logger.warn(`AgentTeam credits refund skipped: ${refundErr?.message || 'unknown'}`),
          );
      }
      throw error;
    }
  }

  private async invokeRoleWithGuardrail(
    userId: string,
    sessionId: string,
    role: AgentTeamRole,
    roleVersion: any,
    state: Record<string, unknown>,
    history: TeamHistoryEntry[],
    latestUserInput: string,
    onDelta: (chunk: string) => Promise<void>,
  ): Promise<{ text: string; statePatch?: Record<string, unknown>; tokens: number; costCny: number; guardrailFallback?: boolean }> {
    const modelConfig = (roleVersion.modelConfig || {}) as {
      provider?: 'deepseek' | 'qwen';
      maxTokens?: number;
      temperature?: number;
      responseFormat?: 'json_object';
    };
    const recentHistory = history
      .slice(-6)
      .map((h) => `${h.kind === 'user' ? '候选人' : h.roleLabel || h.roleId}: ${h.content}`)
      .join('\n');

    const systemPrompt = [
      roleVersion.systemPrompt || `你是 ${role.label}`,
      `【当前共享状态板】\n${JSON.stringify(state)}`,
      role.outputMode === 'json'
        ? `【输出格式要求】请严格输出合法 JSON 对象，只允许包含以下字段：${(role.outputFields || []).join(', ') || '任意键值'}。`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const userPrompt = recentHistory
      ? `【最近对话上下文】\n${recentHistory}\n\n【最新输入】\n${latestUserInput}`
      : latestUserInput;

    const baseParams: ChatParams & { userId: string; sessionId: string } = {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      maxTokens: modelConfig.maxTokens ?? 1024,
      temperature: modelConfig.temperature ?? 0.3,
      ...(role.outputMode === 'json' ? { responseFormat: 'json_object' as const } : {}),
      userId,
      sessionId,
    };

    // Text roles stream directly for low TTFT
    if (role.outputMode !== 'json') {
      const callStart = Date.now();
      let ttftMs: number | undefined;
      let fullText = '';
      let usage: { promptTokens: number; completionTokens: number; cachedTokens?: number } = { promptTokens: 0, completionTokens: 0 };
      let provider: string = modelConfig.provider || 'deepseek';
      let model = 'deepseek-chat';

      for await (const chunk of this.gateway.streamChat(baseParams, modelConfig.provider)) {
        if (chunk.content) {
          if (ttftMs === undefined) ttftMs = Date.now() - callStart;
          fullText += chunk.content;
          await onDelta(chunk.content);
        }
        if (chunk.usage) usage = chunk.usage;
        if (chunk.provider) provider = chunk.provider;
        if (chunk.model) model = chunk.model;
      }

      const cost = this.pricing.estimateCall({ provider, model, ...usage });
      const resolvedCost = cost.status === 'available' ? cost.totalCny : 0;
      this.tracer?.recordSpan({
        operationName: `agent_team.role.${role.id}`,
        provider,
        model,
        roleId: role.id,
        sessionId,
        inputTokens: usage.promptTokens,
        outputTokens: usage.completionTokens,
        cachedTokens: usage.cachedTokens,
        ttftMs,
        durationMs: Date.now() - callStart,
        costCny: resolvedCost,
        status: 'ok',
      });
      return {
        text: fullText,
        tokens: usage.promptTokens + usage.completionTokens,
        costCny: resolvedCost,
      };
    }

    // JSON roles use structured output guardrail: parse -> 1 repair retry -> fallbackPatch
    let tokens = 0;
    let costCny = 0;
    let lastRaw = '';

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const callParams: ChatParams & { userId: string; sessionId: string } =
          attempt === 0
            ? baseParams
            : {
                ...baseParams,
                messages: [
                  ...baseParams.messages,
                  { role: 'assistant', content: lastRaw },
                  {
                    role: 'user',
                    content: `上一次输出不是合法 JSON。请只输出纯 JSON 对象，不要包含 Markdown 代码块或多余解释。允许字段：${(role.outputFields || []).join(', ')}`,
                  },
                ],
              };
        const res = await this.gateway.chat(callParams, modelConfig.provider);
        lastRaw = res.content || '';
        tokens += res.usage.promptTokens + res.usage.completionTokens;
        const est = this.pricing.estimateCall({ provider: res.provider, model: res.model, ...res.usage });
        if (est.status === 'available') costCny += est.totalCny;

        const parsed = this.extractAllowedJsonPatch(lastRaw, role.outputFields);
        if (parsed) {
          return { text: lastRaw, statePatch: parsed, tokens, costCny };
        }
      } catch (err: any) {
        this.logger.warn(`Role ${role.id} JSON attempt ${attempt + 1} failed: ${err?.message || 'unknown'}`);
      }
    }

    if (role.fallbackPatch) {
      return {
        text: JSON.stringify(role.fallbackPatch),
        statePatch: { ...role.fallbackPatch },
        tokens,
        costCny,
        guardrailFallback: true,
      };
    }
    throw new ConflictException(`角色 ${role.id} 结构化输出连续校验失败且未配置降级兜底`);
  }

  private extractAllowedJsonPatch(raw: string, allowedFields?: string[]): Record<string, unknown> | null {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      const parsed = JSON.parse(cleaned);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (!allowedFields || allowedFields.length === 0) return parsed as Record<string, unknown>;
      const filtered: Record<string, unknown> = {};
      for (const key of allowedFields) {
        if (Object.prototype.hasOwnProperty.call(parsed, key)) {
          filtered[key] = (parsed as Record<string, unknown>)[key];
        }
      }
      return Object.keys(filtered).length > 0 ? filtered : null;
    } catch {
      return null;
    }
  }
}
