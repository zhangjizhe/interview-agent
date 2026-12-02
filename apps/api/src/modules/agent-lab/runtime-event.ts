import { ConflictException } from '@nestjs/common';
import { RuntimeCancelledError } from './configured-runtime.contract';
import { RuntimeOutputContractError, runtimeFailureEvidence } from './runtime-result.contract';
import type { RuntimePurpose } from './runtime-envelope';

export const RUNTIME_EVENT_SCHEMA_VERSION = 1;

export type RuntimeEventKind = 'run.started' | 'run.completed' | 'run.failed' | 'run.cancelled' | 'run.deadline_exceeded' | 'provider.result_unknown';
export type RuntimeErrorClass = 'none' | 'contract' | 'cancelled' | 'deadline' | 'provider_unknown' | 'execution';
export type UsageEvidenceStatus = 'reported' | 'partial' | 'unknown';

export type RuntimeStructuredEvent = {
  schemaVersion: typeof RUNTIME_EVENT_SCHEMA_VERSION;
  kind: RuntimeEventKind;
  adapterId: string;
  requestedAdapterId: string | null;
  runId: string;
  purpose: RuntimePurpose;
  agentVersionId: string | null;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  errorClass: RuntimeErrorClass;
  usageEvidenceStatus: UsageEvidenceStatus;
  finalOutputPresent: boolean;
};

export class RuntimeDeadlineExceededError extends ConflictException {
  readonly reportedResult: unknown;
  constructor(message: string, reportedResult?: unknown) {
    super(message);
    this.reportedResult = reportedResult;
  }
}

export class RuntimeProviderResultUnknownError extends ConflictException {
  readonly reportedResult: unknown;
  constructor(message: string, reportedResult?: unknown) {
    super(message);
    this.reportedResult = reportedResult;
  }
}

export function usageEvidenceStatus(result: unknown): UsageEvidenceStatus {
  const evidence = runtimeFailureEvidence(result);
  const hasCost = typeof evidence.estimatedCost === 'number';
  const hasUsage = evidence.tokenUsage !== undefined;
  if (hasCost && hasUsage) return 'reported';
  if (hasCost || hasUsage) return 'partial';
  return 'unknown';
}

export function classifyRuntimeFailure(error: unknown): {
  kind: RuntimeEventKind;
  errorClass: RuntimeErrorClass;
  status: 'FAILED' | 'CANCELLED';
  reportedResult: unknown;
} {
  if (error instanceof RuntimeCancelledError) return { kind: 'run.cancelled', errorClass: 'cancelled', status: 'CANCELLED', reportedResult: undefined };
  if (error instanceof RuntimeDeadlineExceededError) return { kind: 'run.deadline_exceeded', errorClass: 'deadline', status: 'FAILED', reportedResult: error.reportedResult };
  if (error instanceof RuntimeProviderResultUnknownError) return { kind: 'provider.result_unknown', errorClass: 'provider_unknown', status: 'FAILED', reportedResult: error.reportedResult };
  if (error instanceof RuntimeOutputContractError) return { kind: 'run.failed', errorClass: 'contract', status: 'FAILED', reportedResult: undefined };
  return { kind: 'run.failed', errorClass: 'execution', status: 'FAILED', reportedResult: undefined };
}

export function runtimeStructuredEvent(event: Omit<RuntimeStructuredEvent, 'schemaVersion'>): RuntimeStructuredEvent {
  return Object.freeze({ schemaVersion: RUNTIME_EVENT_SCHEMA_VERSION, ...event });
}
