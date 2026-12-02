import { BadRequestException } from '@nestjs/common';

export const INTERVIEW_TURN_ADAPTER_ID = 'interview-turn';
export const LEGACY_INTERVIEW_ADAPTER_ID = 'legacy-sse-bridge';

export type PublishedTurnSnapshot = {
  id: string;
  version: string;
  status: 'PUBLISHED';
  systemPrompt: string;
};

export type InterviewTurnFacts = {
  applicationId: string;
  agentId: string;
  interview: { id: string; position: string; level: string };
  message: string;
  publishedSnapshot: PublishedTurnSnapshot | null;
};

export type InterviewTurnCommand = {
  type: 'start';
  agentId: string;
  request: {
    agentVersionId: string;
    application: 'interview';
    externalRunId: string;
    input: { message: string; position: string; level: string; sessionId: string };
  };
  approvedPolicy: string;
  agentVersion: { id: string; version: string };
  association: { applicationId: string; externalSessionId: string };
} | { type: 'reject'; reason: string };

export type InterviewCompletionCommand = { type: 'record-output'; runId: string; response: string } | { type: 'reject'; reason: string };

// Plans a turn. It does not receive a database handle or an authenticated identity.
export class InterviewTurnAdapter {
  readonly manifest = Object.freeze({ id: INTERVIEW_TURN_ADAPTER_ID, applicationKey: 'interview' as const });

  planTurn(facts: InterviewTurnFacts): InterviewTurnCommand {
    const snapshot = facts.publishedSnapshot;
    if (!snapshot || snapshot.status !== 'PUBLISHED' || typeof snapshot.id !== 'string' || !snapshot.id
      || typeof snapshot.version !== 'string' || typeof snapshot.systemPrompt !== 'string') {
      return { type: 'reject', reason: 'Interview Lab 需要已发布的 Agent 版本快照' };
    }
    if (typeof facts.message !== 'string' || typeof facts.interview?.id !== 'string' || !facts.interview.id
      || typeof facts.agentId !== 'string' || !facts.agentId || typeof facts.applicationId !== 'string' || !facts.applicationId) {
      return { type: 'reject', reason: 'Interview 回合输入无效' };
    }
    return {
      type: 'start',
      agentId: facts.agentId,
      request: {
        agentVersionId: snapshot.id,
        application: 'interview',
        externalRunId: facts.interview.id,
        input: {
          message: facts.message,
          position: facts.interview.position,
          level: facts.interview.level,
          sessionId: facts.interview.id,
        },
      },
      approvedPolicy: snapshot.systemPrompt.slice(0, 12_000),
      agentVersion: { id: snapshot.id, version: snapshot.version },
      association: { applicationId: facts.applicationId, externalSessionId: facts.interview.id },
    };
  }

  planCompletion(runId: unknown, response: unknown): InterviewCompletionCommand {
    if (typeof runId !== 'string' || !runId || typeof response !== 'string') return { type: 'reject', reason: 'Interview 回合输出无效' };
    return { type: 'record-output', runId, response };
  }
}

export function requestedApplicationAdapterId(config: unknown): string {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return LEGACY_INTERVIEW_ADAPTER_ID;
  const adapter = (config as { adapter?: unknown }).adapter;
  if (typeof adapter !== 'string' || !adapter.trim()) return LEGACY_INTERVIEW_ADAPTER_ID;
  return adapter;
}

export class ApplicationAdapterRegistry {
  private readonly interview = new InterviewTurnAdapter();

  resolve(id: unknown): InterviewTurnAdapter {
    if (id === INTERVIEW_TURN_ADAPTER_ID || id === LEGACY_INTERVIEW_ADAPTER_ID) return this.interview;
    throw new BadRequestException('未知应用适配器；不会改写面试会话或权限');
  }
}
