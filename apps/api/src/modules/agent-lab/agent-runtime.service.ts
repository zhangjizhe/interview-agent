import { normalizeRuntimeOutput, runtimeFailureEvidence } from './runtime-result.contract';
import { createRuntimeEnvelope, resolveRuntimePurpose, runtimeEnvelopeSummary, type RuntimeEnvelope, type RuntimePurpose } from './runtime-envelope';
import { classifyRuntimeFailure, runtimeStructuredEvent, usageEvidenceStatus } from './runtime-event';
import { RuntimeAdapterRegistry } from './runtime-adapter.registry';
import { createBuiltinRuntimeAdapters } from './builtin-runtime.adapters';
import { assertSchema } from './configured-runtime.contract';
import { configuredToolCallBudget } from './knowledge-read.tool';
import type { ConfiguredRuntimeService } from './configured-runtime.service';
import { RuntimeCancelledError } from './configured-runtime.contract';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  Inject,
} from '@nestjs/common';
import { MultiAgentService } from '../agent/multi-agent.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RunAgentDto } from './dto/agent.dto';
import { TraceEventService } from './trace-event.service';
import { TraceBundleService } from './trace-bundle.service';

@Injectable()
export class AgentRuntimeService {
  private readonly adapters: RuntimeAdapterRegistry;
  private readonly logger = new Logger(AgentRuntimeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly multiAgent: MultiAgentService,
    private readonly trace: TraceEventService,
    private readonly traceBundles: TraceBundleService,
    @Optional() @Inject('CONFIGURED_RUNTIME') private readonly configured?: ConfiguredRuntimeService,
    @Optional() adapters?: RuntimeAdapterRegistry,
  ) { this.adapters = adapters ?? createBuiltinRuntimeAdapters(multiAgent, configured); }

  async prepareConfiguredRun(userId: string, agentId: string, dto: RunAgentDto, allowDraft: boolean) {
    const workspace = await this.getOrCreateDefaultWorkspace(userId);
    const agent = await this.prisma.agent.findFirst({ where: { id: agentId, workspaceId: workspace.id }, include: { currentVersion: true } });
    if (!agent) throw new NotFoundException('Agent不存在或无权访问');
    const version = await this.resolveVersion(agent, dto.agentVersionId, allowDraft);
    if (!this.configured) throw new ConflictException('配置运行时不可用');
    await this.configured.prepare(version, workspace.id, allowDraft);
    assertSchema(version.inputSchema ?? { type: 'object' }, dto.input);
    if (typeof dto.input.message !== 'string' || !dto.input.message.trim() || dto.input.message.length > 10000) throw new BadRequestException('input.message须为1至10000字符');
    return { workspace, version };
  }

  configuredModels() { return this.configured?.models() ?? []; }

  async runAgent(
    userId: string,
    agentId: string,
    dto: RunAgentDto,
    options: { allowDraftVersion?: boolean; bypassSemanticCache?: boolean; queuedRun?: any; purpose?: RuntimePurpose } = {},
  ) {
    const workspace = await this.getOrCreateDefaultWorkspace(userId);
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, workspaceId: workspace.id },
      include: { currentVersion: true },
    });
    if (!agent) {
      throw new NotFoundException('Agent 不存在或无权访问');
    }

    const version = await this.resolveVersion(
      agent,
      dto.agentVersionId,
      options.allowDraftVersion === true,
    );
    const message = dto.input.message;
    if (typeof message !== 'string' || message.trim().length === 0) {
      throw new BadRequestException('运行时要求 input.message 为非空字符串');
    }
    if (message.length > 10_000) {
      throw new BadRequestException('input.message 不能超过 10000 个字符');
    }

    const purpose = resolveRuntimePurpose({ explicit: options.purpose, allowDraftVersion: options.allowDraftVersion === true });
    if (purpose === 'RECORDED_IMPORT') throw new ConflictException('录制导入不能作为真实运行证据，也不会启动适配器');
    const runtimeConfig = (version.runtimeConfig || {}) as Record<string, unknown>;
    const adapter = this.adapters.resolve(runtimeConfig.adapter);
    const isConfigured = adapter.manifest.mode === 'configured';
    if (isConfigured && !options.queuedRun && !options.allowDraftVersion) {
      throw new ConflictException('配置运行必须通过带 requestKey 的 runs 队列入口启动');
    }
    const envelopeSource = {
      organizationId: workspace.organizationId,
      workspaceId: workspace.id,
      userId,
      applicationKey: typeof dto.application === 'string' ? dto.application : null,
      applicationId: null as string | null,
      sessionId: typeof dto.externalRunId === 'string' ? dto.externalRunId : null,
      parentRunId: typeof options.queuedRun?.parentRunId === 'string' ? options.queuedRun.parentRunId : null,
      requestKey: typeof options.queuedRun?.requestKey === 'string' ? options.queuedRun.requestKey : null,
      purpose,
      version,
      input: dto.input,
      capabilities: ['message'] as const,
      declaredCapabilities: adapter.manifest.capabilities,
    };
    const adapterContext = { userId, workspaceId: workspace.id, version, input: dto.input, allowDraft: options.allowDraftVersion === true,
      bypassSemanticCache: options.bypassSemanticCache === true, externalRunId: dto.externalRunId,
      envelope: createRuntimeEnvelope({ ...envelopeSource, runId: null, startedAt: null }) };
    const prepared = await adapter.prepare(adapterContext);

    const startedAt = new Date();
    const run = options.queuedRun || await this.prisma.run.create({
      data: {
        workspaceId: workspace.id,
        agentId: agent.id,
        agentVersionId: version.id,
        application: dto.application,
        externalRunId: dto.externalRunId,
        input: dto.input as any,
        status: 'RUNNING',
        startedAt,
        ...(isConfigured ? { budget: { maxToolCalls: configuredToolCallBudget(version), maxModelCalls: Array.isArray(runtimeConfig.nodes) ? runtimeConfig.nodes.length || 1 : 1 } } : {}),
      },
    });
    const envelope = createRuntimeEnvelope({ ...envelopeSource, runId: run.id, startedAt });
    const adapterId = typeof runtimeConfig.adapter === 'string' ? runtimeConfig.adapter : adapter.manifest.id;
    await this.writeTrace(run.id, {
      type: 'turn.start',
      name: 'Agent Run Started',
      step: 'runtime',
      input: dto.input,
      payload: {
        application: dto.application ?? null,
        adapter: runtimeConfig.adapter,
        runtimeEvent: this.structuredEvent(envelope, adapterId, { kind: 'run.started', status: 'RUNNING', errorClass: 'none', usageEvidenceStatus: 'unknown', finalOutputPresent: false }),
        runtimeEnvelope: runtimeEnvelopeSummary(envelope),
      },
      metadata: {
        application: dto.application ?? null,
        adapter: runtimeConfig.adapter,
        tokenUsage: 'unavailable',
        estimatedCost: 'unavailable',
      },
    });

    let executionResult: unknown;
    try {
      const graphResult: any = executionResult = await adapter.execute({ ...adapterContext, run, prepared, envelope });
      const completedAt = new Date();
      const latencyMs = completedAt.getTime() - startedAt.getTime();
      const output = normalizeRuntimeOutput(graphResult);

      const completion = {
        data: {
          status: 'COMPLETED' as const,
          output: output as any,
          latencyMs,
          tokenUsage: graphResult.tokenUsage as any,
          estimatedCost: graphResult.estimatedCostCny,
          completedAt,
        },
      };
      let completed: any;
      if (options.queuedRun) {
        const updated = await this.prisma.run.updateMany({ where: { id: run.id, status: 'RUNNING', cancelRequestedAt: null, leaseOwner: run.leaseOwner }, ...completion });
        if (!updated.count) throw new RuntimeCancelledError('运行租约已失效，不覆盖终态');
        completed = await this.prisma.run.findFirst({ where: { id: run.id } });
      } else completed = await this.prisma.run.update({ where: { id: run.id }, ...completion });
      await this.writeTrace(run.id, {
        type: 'turn.end',
        name: 'Agent Run Completed',
        step: 'runtime',
        output,
        payload: {
          status: 'COMPLETED',
          output,
          runtimeEvent: this.structuredEvent(envelope, adapterId, {
            kind: 'run.completed', status: 'COMPLETED', errorClass: 'none',
            usageEvidenceStatus: usageEvidenceStatus(graphResult), finalOutputPresent: true,
          }),
        },
        latencyMs,
        tokenUsage: graphResult.tokenUsage,
        estimatedCost: graphResult.estimatedCostCny,
        metadata: {
          adapter: runtimeConfig.adapter,
          pricing: graphResult.pricing,
        },
      });
      return completed;
    } catch (error: any) {
      const classified = classifyRuntimeFailure(error);
      const reported = classified.errorClass === 'contract' ? executionResult : classified.reportedResult;
      const failureEvidence = classified.errorClass === 'contract' || classified.errorClass === 'deadline' || classified.errorClass === 'provider_unknown'
        ? runtimeFailureEvidence(reported) : {};
      const completedAt = new Date();
      const latencyMs = completedAt.getTime() - startedAt.getTime();
      const message = error?.message || '运行时执行失败';
      const failure = {
        ...failureEvidence,
        status: classified.status,
        error: message,
        latencyMs,
        completedAt,
      };
      await (options.queuedRun ? this.prisma.run.updateMany({
        where: { id: run.id, status: 'RUNNING', ...(options.queuedRun ? { leaseOwner: run.leaseOwner } : {}) },
        data: failure,
      }) : this.prisma.run.update({ where: { id: run.id }, data: failure }));
      await this.writeTrace(run.id, {
        type: classified.status === 'CANCELLED' ? 'run.cancelled' : 'run.failed',
        name: classified.status === 'CANCELLED' ? 'Agent Run Cancelled' : 'Agent Run Failed',
        step: 'runtime',
        payload: {
          status: classified.status,
          error: message,
          runtimeEvent: this.structuredEvent(envelope, adapterId, {
            kind: classified.kind, status: classified.status, errorClass: classified.errorClass,
            usageEvidenceStatus: usageEvidenceStatus(reported), finalOutputPresent: false,
          }),
        },
        latencyMs,
        error: message,
        tokenUsage: failureEvidence.tokenUsage,
        estimatedCost: failureEvidence.estimatedCost,
      });
      if (error && typeof error === 'object') {
        error.agentLabRunId = run.id;
      }
      throw error;
    }
  }

  /**
   * 为已有 Application 流程建立 Lab Run，但不接管该流程的执行。
   * Interview SSE 仍由既有服务负责，完成后通过 completeExternalRun 回写统一 Run/Trace。
   */
  async startExternalRun(
    userId: string,
    agentId: string,
    dto: RunAgentDto,
    context?: { applicationId?: string | null; adapterId?: string; requestedAdapterId?: string | null; persistedSession?: boolean },
  ) {
    const workspace = await this.getOrCreateDefaultWorkspace(userId);
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, workspaceId: workspace.id },
      include: { currentVersion: true },
    });
    if (!agent) throw new NotFoundException('Agent 不存在或无权访问');
    const version = await this.resolveVersion(agent, dto.agentVersionId);
    const message = dto.input.message;
    if (typeof message !== 'string' || message.trim().length === 0) {
      throw new BadRequestException('Application Run 要求 input.message 为非空字符串');
    }
    const runtimeConfig = (version.runtimeConfig || {}) as Record<string, unknown>;
    const startedAt = new Date();
    const run = await this.prisma.run.create({
      data: {
        workspaceId: workspace.id,
        agentId: agent.id,
        agentVersionId: version.id,
        application: dto.application,
        externalRunId: dto.externalRunId,
        input: dto.input as any,
        status: 'RUNNING',
        startedAt,
      },
    });
    // 用户消息属于模型可见历史，不能降级为尽力而为遥测。
    try {
      await this.trace.append(run.id, {
        type: 'user.message',
        name: 'Application User Message',
        step: 'application-bridge',
        payload: { content: message },
      });
    } catch (error) {
      try {
        await this.prisma.run.updateMany({
          where: { id: run.id, status: 'RUNNING' },
          data: { status: 'FAILED', completedAt: new Date(), error: 'Application 初始化失败：必需消息持久化未确认' },
        });
      } catch {
        this.logger.warn({ event: 'external_run_initialization_cleanup_unconfirmed', runId: run.id });
      }
      throw error;
    }
    const envelope = createRuntimeEnvelope({
      organizationId: workspace.organizationId,
      workspaceId: workspace.id,
      userId,
      applicationKey: typeof dto.application === 'string' ? dto.application : null,
      applicationId: context?.applicationId ?? null,
      sessionId: typeof dto.externalRunId === 'string' ? dto.externalRunId : null,
      runId: run.id,
      parentRunId: null,
      requestKey: null,
      purpose: 'PRODUCTION',
      persistedSession: context?.persistedSession === true,
      version,
      input: dto.input,
      capabilities: ['message'],
      declaredCapabilities: ['message'],
      startedAt,
    });
    const adapterId = context?.adapterId || (typeof runtimeConfig.adapter === 'string' ? runtimeConfig.adapter : 'external');
    await this.writeTrace(run.id, {
      type: 'turn.start',
      name: 'Application Run Started',
      step: 'application-bridge',
      input: dto.input,
      payload: {
        application: dto.application ?? null,
        adapter: adapterId,
        runtimeEvent: this.structuredEvent(envelope, adapterId, {
          kind: 'run.started', status: 'RUNNING', errorClass: 'none', usageEvidenceStatus: 'unknown', finalOutputPresent: false,
          requestedAdapterId: context?.requestedAdapterId ?? null,
        }),
        runtimeEnvelope: runtimeEnvelopeSummary(envelope),
      },
    });
    return run;
  }

  async completeExternalRun(runId: string, output: Record<string, unknown>, context?: { adapterId?: string; requestedAdapterId?: string | null }) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      select: { id: true, startedAt: true, agentVersionId: true },
    });
    if (!run) throw new NotFoundException('Run 不存在');
    const completedAt = new Date();
    const latencyMs = run.startedAt ? completedAt.getTime() - run.startedAt.getTime() : undefined;
    const response = typeof output.response === 'string' ? output.response : JSON.stringify(output);
    await this.trace.append(runId, {
      type: 'assistant.message',
      name: 'Application Assistant Message',
      step: 'application-bridge',
      payload: { content: response },
    });
    const completed = await this.prisma.run.update({
      where: { id: runId },
      data: {
        status: 'COMPLETED',
        output: output as any,
        latencyMs,
        completedAt,
      },
    });
    await this.writeTrace(runId, {
      type: 'turn.end',
      name: 'Application Run Completed',
      step: 'application-bridge',
      output,
      payload: {
        status: 'COMPLETED',
        output,
        runtimeEvent: runtimeStructuredEvent({
          kind: 'run.completed',
          adapterId: context?.adapterId || 'external',
          requestedAdapterId: context?.requestedAdapterId ?? null,
          runId,
          purpose: 'PRODUCTION',
          agentVersionId: typeof run.agentVersionId === 'string' ? run.agentVersionId : null,
          status: 'COMPLETED',
          errorClass: 'none',
          usageEvidenceStatus: 'unknown',
          finalOutputPresent: typeof output.response === 'string',
        }),
      },
      latencyMs,
    });
    return completed;
  }

  async failExternalRun(
    runId: string,
    message: string,
    context?: { adapterId?: string; requestedAdapterId?: string | null; kind?: 'run.failed' | 'run.deadline_exceeded' | 'provider.result_unknown'; errorClass?: 'execution' | 'deadline' | 'provider_unknown' | 'contract' },
  ) {
    const completedAt = new Date();
    const existing = await this.prisma.run.findUnique({
      where: { id: runId },
      select: { startedAt: true, agentVersionId: true },
    });
    if (!existing) throw new NotFoundException('Run 不存在');
    const latencyMs = existing.startedAt ? completedAt.getTime() - existing.startedAt.getTime() : undefined;
    const failed = await this.prisma.run.update({
      where: { id: runId },
      data: { status: 'FAILED', error: message, latencyMs, completedAt },
    });
    await this.writeTrace(runId, {
      type: 'run.failed',
      name: 'Application Run Failed',
      step: 'application-bridge',
      payload: {
        status: 'FAILED',
        error: message,
        runtimeEvent: runtimeStructuredEvent({
          kind: context?.kind || 'run.failed',
          adapterId: context?.adapterId || 'external',
          requestedAdapterId: context?.requestedAdapterId ?? null,
          runId,
          purpose: 'PRODUCTION',
          agentVersionId: typeof existing.agentVersionId === 'string' ? existing.agentVersionId : null,
          status: 'FAILED',
          errorClass: context?.errorClass || 'execution',
          usageEvidenceStatus: 'unknown',
          finalOutputPresent: false,
        }),
      },
      error: message,
      latencyMs,
    });
    return failed;
  }

  async listRuns(userId: string, agentId?: string) {
    const workspace = await this.getOrCreateDefaultWorkspace(userId);
    if (agentId) {
      await this.requireAgent(workspace.id, agentId);
    }
    return this.prisma.run.findMany({
      where: {
        workspaceId: workspace.id,
        ...(agentId ? { agentId } : {}),
      },
      include: {
        agent: { select: { id: true, key: true, name: true } },
        agentVersion: { select: { id: true, version: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getRun(userId: string, runId: string) {
    const workspace = await this.getOrCreateDefaultWorkspace(userId);
    const run = await this.prisma.run.findFirst({
      where: { id: runId, workspaceId: workspace.id },
      include: {
        agent: { select: { id: true, key: true, name: true } },
        agentVersion: { select: { id: true, version: true, status: true } },
      },
    });
    if (!run) {
      throw new NotFoundException('Run 不存在或无权访问');
    }
    return run;
  }

  async getTrace(userId: string, runId: string) {
    await this.getRun(userId, runId);
    return this.trace.list(runId);
  }

  async exportTrace(userId: string, runId: string) {
    await this.getRun(userId, runId);
    return this.trace.exportJsonl(runId);
  }

  async exportTraceBundle(userId: string, runId: string) {
    const run = await this.getRun(userId, runId);
    const events = await this.trace.list(runId);
    return this.traceBundles.buildBundle(run, events);
  }

  private async resolveVersion(
    agent: any,
    requestedVersionId?: string,
    allowDraftVersion = false,
  ) {
    if (agent.status === 'ARCHIVED') throw new ConflictException('Agent 已归档停用，禁止启动新运行；历史记录仍可读取');
    const version = requestedVersionId
      ? await this.prisma.agentVersion.findFirst({
          where: { id: requestedVersionId, agentId: agent.id },
        })
      : agent.currentVersion;
    if (!version) {
      throw new NotFoundException('Agent 没有可运行的版本');
    }
    const draftAllowed = allowDraftVersion
      && Boolean(requestedVersionId)
      && version.status === 'DRAFT';
    if (version.status !== 'PUBLISHED' && !draftAllowed) {
      throw new ConflictException('只能运行已发布的 AgentVersion');
    }
    return version;
  }

  private async requireAgent(workspaceId: string, agentId: string) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, workspaceId },
      select: { id: true },
    });
    if (!agent) {
      throw new NotFoundException('Agent 不存在或无权访问');
    }
    return agent;
  }

  private async getOrCreateDefaultWorkspace(userId: string) {
    return this.prisma.workspace.upsert({
      where: { slug: `personal-${userId}` },
      create: {
        name: `${userId} 的工作区`,
        slug: `personal-${userId}`,
        ownerId: userId,
        members: {
          create: {
            userId,
            role: 'OWNER',
          },
        },
      },
      update: {},
    });
  }

  private structuredEvent(envelope: RuntimeEnvelope, adapterId: string, event: {
    kind: 'run.started' | 'run.completed' | 'run.failed' | 'run.cancelled' | 'run.deadline_exceeded' | 'provider.result_unknown';
    status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
    errorClass: 'none' | 'contract' | 'cancelled' | 'deadline' | 'provider_unknown' | 'execution';
    usageEvidenceStatus: 'reported' | 'partial' | 'unknown';
    finalOutputPresent: boolean;
    requestedAdapterId?: string | null;
  }) {
    return runtimeStructuredEvent({
      kind: event.kind,
      adapterId,
      requestedAdapterId: event.requestedAdapterId ?? null,
      runId: envelope.runId || '',
      purpose: envelope.purpose,
      agentVersionId: envelope.agentVersionSnapshot.id,
      status: event.status,
      errorClass: event.errorClass,
      usageEvidenceStatus: event.usageEvidenceStatus,
      finalOutputPresent: event.finalOutputPresent,
    });
  }

  private async writeTrace(
    runId: string,
    event: {
      type: string;
      name: string;
      step?: string;
      payload?: unknown;
      input?: unknown;
      output?: unknown;
      metadata?: unknown;
      latencyMs?: number;
      tokenUsage?: unknown;
      estimatedCost?: number;
      error?: string;
    },
  ) {
    try {
      return await this.trace.append(runId, {
        type: event.type,
        name: event.name,
        step: event.step,
        payload: event.payload,
        input: event.input,
        output: event.output,
        metadata: event.metadata,
        latencyMs: event.latencyMs,
        tokenUsage: event.tokenUsage,
        estimatedCost: event.estimatedCost,
        error: event.error,
      });
    } catch (error: any) {
      this.logger.warn(`运行遥测写入失败，Run ${runId}: ${error?.message || 'unknown error'}`);
    }
  }
}
