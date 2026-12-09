import { describe, expect, it } from 'vitest';
import { isCandidateVisibleAgentEvent } from './candidateEvents';

describe('candidate event boundary', () => {
  it.each(['token', 'error', 'done'])('allows candidate-visible %s events', (type) => {
    expect(isCandidateVisibleAgentEvent({ type } as any)).toBe(true);
  });

  it.each(['thinking', 'meta', 'tool_call', 'tool_result', 'searching', 'recalling', 'token_usage', 'final_response'])(
    'drops internal %s events',
    (type) => expect(isCandidateVisibleAgentEvent({ type } as any)).toBe(false),
  );

  it('allows only allowlisted pipeline stage events', () => {
    expect(isCandidateVisibleAgentEvent({ type: 'stage', stage: 'recalling', label: '记忆与题库向量召回' })).toBe(true);
    expect(isCandidateVisibleAgentEvent({ type: 'stage', stage: 'reranking', label: '候选知识粗排与精排筛选' })).toBe(true);
    expect(isCandidateVisibleAgentEvent({ type: 'stage', stage: 'tool', label: '调用 Tool / MCP 外部能力' })).toBe(true);
    expect(isCandidateVisibleAgentEvent({ type: 'stage', stage: 'unknown' as any })).toBe(false);
  });
});
