import { toCandidateStreamEvent } from '../modules/interview/services/candidate-stream-event.util';

describe('candidate stream event boundary', () => {
  it('keeps only candidate-visible text', () => {
    expect(toCandidateStreamEvent({ type: 'token', content: '请介绍你的项目。' }))
      .toEqual({ type: 'token', content: '请介绍你的项目。' });
  });

  it.each(['thinking', 'meta', 'tool_call', 'tool_result', 'searching', 'recalling', 'token_usage', 'final_response'])(
    'drops internal %s events',
    (type) => expect(toCandidateStreamEvent({ type, content: 'internal detail' })).toBeNull(),
  );

  it('does not expose provider errors', () => {
    expect(toCandidateStreamEvent({ type: 'error', error: 'Qwen API key rejected' }))
      .toEqual({ type: 'error', error: '当前回答暂时无法处理，请稍后重试。' });
  });

  it('maps allowlisted stage events to fixed safe labels without echoing internal content', () => {
    expect(toCandidateStreamEvent({ type: 'stage', stage: 'recalling', content: 'secret prompt' }))
      .toEqual({ type: 'stage', stage: 'recalling', label: '记忆与题库向量召回' });
    expect(toCandidateStreamEvent({ type: 'stage', stage: 'reranking' }))
      .toEqual({ type: 'stage', stage: 'reranking', label: '候选知识粗排与精排筛选' });
    expect(toCandidateStreamEvent({ type: 'stage', stage: 'tool' }))
      .toEqual({ type: 'stage', stage: 'tool', label: '调用 Tool / MCP 外部能力' });
    expect(toCandidateStreamEvent({ type: 'stage', stage: 'unknown-stage' })).toBeNull();
  });
});
