export type CandidatePipelineStage =
  | 'recalling'
  | 'reranking'
  | 'planning'
  | 'tool'
  | 'generating';

const SAFE_STAGE_LABELS: Record<CandidatePipelineStage, string> = {
  recalling: '记忆与题库向量召回',
  reranking: '候选知识粗排与精排筛选',
  planning: '意图路由与任务规划',
  tool: '调用 Tool / MCP 外部能力',
  generating: '面试官推理与流式输出',
};

export interface AgentStreamEvent {
  type: string;
  stage?: string;
  content?: string;
  error?: string;
}

export interface CandidateStreamEvent {
  type: 'token' | 'stage' | 'error';
  stage?: CandidatePipelineStage;
  label?: string;
  content?: string;
  error?: string;
}

export function toCandidateStreamEvent(event: AgentStreamEvent): CandidateStreamEvent | null {
  if (event.type === 'token' && event.content) {
    return { type: 'token', content: event.content };
  }
  if (event.type === 'stage' && event.stage && Object.prototype.hasOwnProperty.call(SAFE_STAGE_LABELS, event.stage)) {
    const stage = event.stage as CandidatePipelineStage;
    // 仅输出服务端固定安全阶段文案，绝不透传内部 Prompt、工具参数或模型原始 CoT
    return { type: 'stage', stage, label: SAFE_STAGE_LABELS[stage] };
  }
  if (event.type === 'error') {
    return { type: 'error', error: '当前回答暂时无法处理，请稍后重试。' };
  }
  return null;
}
