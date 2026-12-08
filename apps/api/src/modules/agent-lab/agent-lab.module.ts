import { DataGovernanceController } from './data-governance.controller';
import { DataGovernanceService } from './data-governance.service';
import { RuntimeAdapterRegistry } from './runtime-adapter.registry';
import { createBuiltinRuntimeAdapters } from './builtin-runtime.adapters';
import { MultiAgentService } from '../agent/multi-agent.service';
import { ConfiguredRunJobsService } from './configured-run-jobs.service';
import { LlmModule } from '../llm/llm.module';
import { ConfiguredRuntimeService } from './configured-runtime.service';
import { AgentLabController } from './agent-lab.controller';
import { AgentLabService } from './agent-lab.service';
import { LabOperationRecorder } from './lab-operation-recorder.service';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { AgentModule } from '../agent/agent.module';
import { AgentRegistryController } from './agent-registry.controller';
import { AgentRegistryService } from './agent-registry.service';
import { AgentRuntimeController } from './agent-runtime.controller';
import { AgentRuntimeService } from './agent-runtime.service';
import { EvaluationController } from './evaluation.controller';
import { EvaluationService } from './evaluation.service';
import { EvaluationJobsService } from './evaluation-jobs.service';
import { TraceEventService } from './trace-event.service';
import { ToolApprovalService } from './tool-approval.service';
import { ToolRunner } from './tool-runner.service';
import { KnowledgeReadGate, KnowledgeReadTool } from './knowledge-read.tool';
import { TraceBundleService } from './trace-bundle.service';
import { PluginRegistryService } from './plugin-registry.service';
import { SubRunService } from './sub-run.service';
import { RunBudgetService } from './run-budget.service';
import { ApplicationController } from './application.controller';
import { ApplicationService } from './application.service';
import { InterviewLabBridgeService } from './interview-lab-bridge.service';
import { ApplicationAdapterRegistry } from './application-adapter';
import { InferenceModule } from '../inference/inference.module';
import { ControlledEvolutionController } from './controlled-evolution.controller';
import { ControlledEvolutionService } from './controlled-evolution.service';
import { AgentTeamController } from './agent-team.controller';
import { AgentTeamRuntimeService } from './agent-team-runtime.service';
import { CreditsService } from './credits.service';
import { OtelGenAiTracer } from './otel-genai.tracer';
import { CommercialOpsController } from './commercial-ops.controller';

@Module({
  imports: [PrismaModule, AgentModule, InferenceModule, LlmModule],
  controllers: [DataGovernanceController, AgentLabController, AgentRegistryController, AgentRuntimeController, EvaluationController, ApplicationController, ControlledEvolutionController, AgentTeamController, CommercialOpsController],
  providers: [
    DataGovernanceService,
    LabOperationRecorder,
    AgentLabService,
    ConfiguredRuntimeService,
    { provide: 'CONFIGURED_RUNTIME', useExisting: ConfiguredRuntimeService },
    { provide: RuntimeAdapterRegistry, useFactory: createBuiltinRuntimeAdapters, inject: [MultiAgentService, ConfiguredRuntimeService] },
    ConfiguredRunJobsService,
    AgentRegistryService,
    AgentRuntimeService,
    EvaluationService,
    EvaluationJobsService,
    TraceEventService,
    ToolApprovalService,
    ToolRunner,
    KnowledgeReadGate,
    KnowledgeReadTool,
    TraceBundleService,
    PluginRegistryService,
    SubRunService,
    RunBudgetService,
    ApplicationService,
    ApplicationAdapterRegistry,
    InterviewLabBridgeService,
    ControlledEvolutionService,
    AgentTeamRuntimeService,
    CreditsService,
    OtelGenAiTracer,
  ],
  exports: [
    LabOperationRecorder,
    ConfiguredRunJobsService,
    AgentRegistryService,
    AgentRuntimeService,
    EvaluationService,
    TraceEventService,
    ToolApprovalService,
    ToolRunner,
    TraceBundleService,
    PluginRegistryService,
    SubRunService,
    RunBudgetService,
    ApplicationService,
    InterviewLabBridgeService,
    ControlledEvolutionService,
    AgentTeamRuntimeService,
    CreditsService,
    OtelGenAiTracer,
  ],
})
export class AgentLabModule {}
