import { BadRequestException, ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { ApplicationService } from './application.service';
import { AgentRuntimeService } from './agent-runtime.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ApplicationAdapterRegistry, INTERVIEW_TURN_ADAPTER_ID, requestedApplicationAdapterId } from './application-adapter';
import { classifyRuntimeFailure } from './runtime-event';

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

  async startTurn(userId: string, interview: { id: string; position: string; level: string }, message: string) {
    const application = await this.applications.bootstrapInterviewApplication(userId);
    const requestedAdapterId = requestedApplicationAdapterId(application.config);
    const adapter = this.applicationAdapters.resolve(requestedAdapterId);
    const currentVersion = application.agent.currentVersion;
    const rawProvider = (currentVersion?.modelConfig as { provider?: unknown } | null)?.provider;
    const preferredProvider: 'deepseek' | 'qwen' | undefined =
      rawProvider === 'deepseek' || rawProvider === 'qwen' ? rawProvider : undefined;
    // Copy the published primitives before the next await. A later publication
    // must not change the policy attributed to this turn.
    const publishedSnapshot = currentVersion && currentVersion.status === 'PUBLISHED' ? {
      id: currentVersion.id,
      version: currentVersion.version,
      status: 'PUBLISHED' as const,
      systemPrompt: currentVersion.systemPrompt,
    } : null;
    const command = adapter.planTurn({
      applicationId: application.id,
      agentId: application.agentId,
      interview,
      message,
      publishedSnapshot,
    });
    if (command.type === 'reject') throw new ConflictException(command.reason);
    const run = await this.runtime.startExternalRun(userId, command.agentId, command.request, {
      applicationId: command.association.applicationId,
      adapterId: adapter.manifest.id,
      requestedAdapterId,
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
