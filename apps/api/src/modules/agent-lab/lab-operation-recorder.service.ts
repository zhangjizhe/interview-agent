import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';

export const OPERATION_ACTIONS = [
  'MCP_CONFIG_RELOAD',
  'RECORDED_IMPORT_SUBMIT',
  'RECORDED_IMPORT_EXECUTE',
  'EXPERIMENT_CREATE',
  'RELEASE_DECISION_RECORD',
  'RETENTION_EXECUTE',
  'AGENT_VERSION_PUBLISH',
  'EVALUATION_CANCEL',
  'TEAM_SESSION_START',
  'TEAM_SESSION_TURN',
] as const;

export const OPERATION_OBJECTS = [
  'MCP_REGISTRY',
  'RECORDED_IMPORT',
  'EXPERIMENT',
  'RELEASE_DECISION',
  'RETENTION_POLICY',
  'AGENT_VERSION',
  'EVALUATION_RUN',
  'TEAM_SESSION',
] as const;

export const OPERATION_OUTCOMES = ['SUCCEEDED', 'REJECTED'] as const;

export type LabOperationActionName = (typeof OPERATION_ACTIONS)[number];
export type LabOperationObjectName = (typeof OPERATION_OBJECTS)[number];
export type LabOperationOutcomeName = (typeof OPERATION_OUTCOMES)[number];

export function safeOperationObjectId(value: string | undefined, fallback: string) {
  return value && /^[a-zA-Z0-9._-]{1,128}$/.test(value) ? value : fallback;
}

export async function recordLabOperationWithFallback(
  recorder: LabOperationRecorder | undefined,
  prisma: any,
  actorId: string,
  action: LabOperationActionName,
  objectType: LabOperationObjectName,
  objectId: string | undefined,
  fallbackObjectId: string,
  outcome: LabOperationOutcomeName,
) {
  const safeId = safeOperationObjectId(objectId, fallbackObjectId);
  if (recorder) {
    await recorder.record(actorId, action, objectType, safeId, outcome);
    return;
  }
  if (prisma?.labOperationLog?.create) {
    await prisma.labOperationLog.create({
      data: { actorId, action, objectType, objectId: safeId, outcome },
    });
  }
}

@Injectable()
export class LabOperationRecorder {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    actorId: string,
    action: LabOperationActionName,
    objectType: LabOperationObjectName,
    objectId: string,
    outcome: LabOperationOutcomeName,
  ) {
    await this.prisma.labOperationLog.create({
      data: {
        actorId,
        action,
        objectType,
        objectId: safeOperationObjectId(objectId, 'unknown'),
        outcome,
      },
    });
  }
}
