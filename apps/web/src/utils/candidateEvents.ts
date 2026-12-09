import type { AgentEvent } from '@interview-agent/shared-types';

const ALLOWED_STAGES = new Set(['recalling', 'reranking', 'planning', 'tool', 'generating']);

export function isCandidateVisibleAgentEvent(event: AgentEvent): boolean {
  if (event.type === 'stage') {
    return typeof event.stage === 'string' && ALLOWED_STAGES.has(event.stage);
  }
  return event.type === 'token' || event.type === 'error' || event.type === 'done';
}
