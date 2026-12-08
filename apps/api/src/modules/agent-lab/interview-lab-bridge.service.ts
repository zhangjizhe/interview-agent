import { BadRequestException, ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { ApplicationService } from './application.service';
import { AgentRuntimeService } from './agent-runtime.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ApplicationAdapterRegistry, INTERVIEW_TURN_ADAPTER_ID, requestedApplicationAdapterId } from './application-adapter';
import { classifyRuntimeFailure } from './runtime-event';
import { versionFingerprints } from './runtime-envelope';

export type BoundSessionSnapshot = {
  id: string;
  interviewId: string;
  applicationId: string;
  agentId: string;
  agentVersionId: string;
  version: string;
  adapterId: string;
  systemPrompt: string;
  fingerprints: unknown;
  createdAt: Date;
};

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002');
}

@Injectable()
export class InterviewLabBridgeService {
  private readonly logger = new Logger(InterviewLabBridgeService.name);
  private readonly applicationAdapters: ApplicationAdapterRegistry;

  constructor(
    private readonly applications: ApplicationService,
    private readonly runtime: AgentRuntimeService,
    private readonly prisma: PrismaService,
    @Optional() applicationAdapters?: ApplicationAdapterRegistry,
  ) {
    this.applicationAdapters = applicationAdapters ?? new ApplicationAdapterRegistry();
  }

  /**
   * Bind an immutable AgentVersion snapshot to an Interview session (write-once).
   * Subsequent publications do not alter already-bound sessions.
   */
  async bindSessionSnapshot(
    userId: string,
    interviewId: string,
    options?: { requirePublished?: true },
  ): Promise<BoundSessionSnapshot>;
  async bindSessionSnapshot(
    userId: string,
    interviewId: string,
    options: { requirePublished: false },
  ): Promise<BoundSessionSnapshot | null>;
  async bindSessionSnapshot(
    userId: string,
    interviewId: string,
    options: { requirePublished?: boolean } = {},
  ): Promise<BoundSessionSnapshot | null> {
    const existing = await this.prisma.interviewSessionSnapshot.findFirst({
      where: { interviewId },
    });
    if (existing) {
      return existing;
    }

    const application = await this.applications.bootstrapInterviewApplication(userId);
    const requestedAdapterId = requestedApplicationAdapterId(application.config);
    this.applicationAdapters.resolve(requestedAdapterId);

    const earliestAppRun = await this.prisma.applicationRun?.findFirst?.({
      where: { externalSessionId: interviewId },
      orderBy: { createdAt: 'asc' },
      select: {
        runId: true,
        run: {
          select: {
            agentVersionId: true,
          },
        },
      },
    });

    let targetVersion: {
      id: string;
      version: string;
      status: 'PUBLISHED';
      systemPrompt: string;
      fingerprints: ReturnType<typeof versionFingerprints>;
    } | null = null;

    if (earliestAppRun) {
      const historicalVersionId = earliestAppRun.run?.agentVersionId;
      if (!historicalVersionId) {
        throw new ConflictException('Interview 历史回合缺少可用 AgentVersion，无法回填会话快照');
      }
      const historicalVersion = await this.prisma.agentVersion?.findFirst?.({
        where: { id: historicalVersionId, agentId: application.agentId },
        select: {
          id: true,
          version: true,
          status: true,
          systemPrompt: true,
          runtimeConfig: true,
          modelConfig: true,
          toolBindings: true,
          knowledgeBindings: true,
          memoryBindings: true,
        },
      });
      if (!historicalVersion || historicalVersion.status !== 'PUBLISHED') {
        throw new ConflictException('Interview 历史回合绑定的 AgentVersion 不可用，无法回填会话快照');
      }
      targetVersion = {
        id: historicalVersion.id,
        version: historicalVersion.version,
        status: 'PUBLISHED',
        systemPrompt: historicalVersion.systemPrompt,
        fingerprints: versionFingerprints(historicalVersion),
      };
    } else {
      const currentVersion = application.agent.currentVersion;
      // Copy published primitives synchronously before the next await so a concurrent
      // publication cannot mutate the version attributed to this session.
      targetVersion = currentVersion && currentVersion.status === 'PUBLISHED' ? {
        id: currentVersion.id,
        version: currentVersion.version,
        status: 'PUBLISHED' as const,
        systemPrompt: currentVersion.systemPrompt,
        fingerprints: versionFingerprints(currentVersion),
      } : null;
      if (!targetVersion) {
        if (options.requirePublished === false) return null;
        throw new ConflictException('Interview Lab 需要已发布的 Agent 版本快照');
      }
    }

    try {
      return await this.prisma.interviewSessionSnapshot.create({
        data: {
          interviewId,
          applicationId: application.id,
          agentId: application.agentId,
          agentVersionId: targetVersion.id,
          version: targetVersion.version,
          adapterId: requestedAdapterId,
          systemPrompt: targetVersion.systemPrompt,
          fingerprints: targetVersion.fingerprints as any,
        },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = await this.prisma.interviewSessionSnapshot.findFirst({
          where: { interviewId },
        });
        if (raced) return raced;
      }
      throw error;
    }
  }

  async startTurn(userId: string, interview: { id: string; position: string; level: string }, message: string) {
    const snapshot = await this.bindSessionSnapshot(userId, interview.id);
    const versionRow = await this.prisma.agentVersion?.findFirst?.({
      where: { id: snapshot.agentVersionId },
      select: { modelConfig: true },
    });
    const rawProvider = (versionRow?.modelConfig as { provider?: unknown } | null | undefined)?.provider;
    const preferredProvider: 'deepseek' | 'qwen' | undefined =
      rawProvider === 'deepseek' || rawProvider === 'qwen' ? rawProvider : undefined;
    const adapter = this.applicationAdapters.resolve(snapshot.adapterId);
    const command = adapter.planTurn({
      applicationId: snapshot.applicationId,
      agentId: snapshot.agentId,
      interview,
      message,
      publishedSnapshot: {
        id: snapshot.agentVersionId,
        version: snapshot.version,
        status: 'PUBLISHED',
        systemPrompt: snapshot.systemPrompt,
      },
    });
    if (command.type === 'reject') throw new ConflictException(command.reason);
    const run = await this.runtime.startExternalRun(userId, command.agentId, command.request, {
      applicationId: command.association.applicationId,
      adapterId: adapter.manifest.id,
      requestedAdapterId: snapshot.adapterId,
      persistedSession: true,
    });
    try {
      if (run.agentVersionId !== command.agentVersion.id) {
        throw new ConflictException('Interview Lab Run 版本与已发布策略快照不一致');
      }
      await this.prisma.applicationRun.create({
        data: {
          applicationId: command.association.applicationId,
          runId: run.id,
          externalSessionId: command.association.externalSessionId,
        },
      });
    } catch (error) {
      // The external Run exists already. Do not leave it RUNNING if the bridge
      // rejects its identity or cannot persist the application association.
      await this.failTurn(run.id, error);
      throw error;
    }
    return {
      ...run,
      approvedPolicy: command.approvedPolicy,
      preferredProvider,
      agentVersion: command.agentVersion,
    };
  }

  async completeTurn(runId: string, response: string) {
    const command = this.applicationAdapters.resolve(INTERVIEW_TURN_ADAPTER_ID).planCompletion(runId, response);
    if (command.type === 'reject') throw new BadRequestException(command.reason);
    return this.runtime.completeExternalRun(command.runId, { response: command.response }, { adapterId: INTERVIEW_TURN_ADAPTER_ID });
  }

  async failTurn(runId: string, error: unknown) {
    const message = error instanceof Error ? error.message : 'Interview 执行失败';
    const classified = classifyRuntimeFailure(error);
    const kind = classified.kind === 'run.deadline_exceeded' || classified.kind === 'provider.result_unknown' ? classified.kind : 'run.failed';
    const errorClass = classified.errorClass === 'deadline' || classified.errorClass === 'provider_unknown' || classified.errorClass === 'contract'
      ? classified.errorClass : 'execution';
    try {
      await this.runtime.failExternalRun(runId, message, { adapterId: INTERVIEW_TURN_ADAPTER_ID, kind, errorClass });
    } catch (bridgeError: any) {
      this.logger.warn(`Interview Lab Run ${runId} 写入失败: ${bridgeError?.message || 'unknown error'}`);
    }
  }
}
