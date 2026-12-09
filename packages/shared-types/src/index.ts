export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
}

export interface Interview {
  id: string;
  userId: string;
  position: string;
  level: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED';
  startedAt: string;
  endedAt?: string;
  summary?: string;
}

export interface Report {
  id: string;
  interviewId: string;
  overallScore: number;
  scores: {
    technical: number;
    communication: number;
    logic: number;
    learning: number;
  };
  strengths: string;
  weaknesses: string;
  suggestions: string;
  createdAt: string;
  // 端接口补充字段
  totalTokens?: number;
  // 面试者信息（end 接口扩展）
  candidate?: {
    userId: string;
    name: string;
    position: string;
    level: string;
    startedAt: string;
    endedAt: string;
    durationMin: number;
    messageCount: number;
    resumeName: string | null;
    resumeSkills: string | null;
  };
}

export type PipelineStageKey =
  | 'recalling'
  | 'reranking'
  | 'planning'
  | 'tool'
  | 'generating';

export interface AgentEvent {
  type:
    | 'token'
    | 'stage'
    | 'tool_call'
    | 'tool_result'
    | 'done'
    | 'error'
    | 'token_usage'
    | 'meta'
    | 'thinking'
    | 'searching'
    | 'recalling'
    | 'heartbeat';
  stage?: PipelineStageKey;
  label?: string;
  content?: string;
  toolName?: string;
  toolResult?: any;
  error?: string;
  promptTokens?: number;
  completionTokens?: number;
  total?: number;
  // meta 扩展
  engine?: string;
  intent?: string;
  steps?: string[];
  plan?: string[];
  // searching / recalling 指示当前子步骤
  detail?: string;
}

export interface McpToolMeta {
  name: string;
  displayName: string;
  description: string;
  emoji: string;
  category: 'search' | 'knowledge' | 'code' | 'mcp' | 'custom';
  enabled: boolean;
  author?: string;
  version?: string;
}

export interface ToolsListResponse {
  tools: McpToolMeta[];
  count: number;
  enabledCount: number;
}

// ─── Commercial Credits & OTEL GenAI SLI DTOs ─────────────────────────
export type TenantPlanTier = 'FREE' | 'PRO' | 'ENTERPRISE';
export type CreditLedgerType = 'GRANT' | 'RESERVE' | 'SETTLE' | 'REFUND';

export interface TenantCreditLedgerItemDto {
  id: string;
  type: CreditLedgerType;
  amountCny: number;
  balanceAfterCny: number;
  referenceType?: string | null;
  referenceId?: string | null;
  note: string | null;
  createdAt: string;
}

export interface TenantBillingSummaryDto {
  account: {
    id?: string;
    organizationId?: string;
    planTier: TenantPlanTier;
    balanceCny: number;
    reservedCny: number;
    monthlyGrantCny: number;
    totalSpentCny: number;
    updatedAt?: string;
  };
  entitlements: {
    maxConcurrentSessions: number;
    maxTeamRoles: number;
    monthlyGrantCny: number;
    label: string;
  };
  unitEconomics: {
    avgCostPerSessionCny: number;
    estimatedRemainingSessions: number;
    settledSessionsSampled: number;
  };
  recentLedgers: TenantCreditLedgerItemDto[];
}

export interface CommercialSliSummaryDto {
  checkedAt: string;
  gateway: {
    configuredPrimary: string;
    fallbackProvider: string;
    agentEngine: string;
    appRole?: string;
    distributedCircuitSync?: boolean;
    memoryVectorBackend?: string;
    providers: Record<string, { enabled: boolean; circuitState: string; totalTrips: number }>;
  };
  sli: {
    otelExporterConfigured: boolean;
    sampledSpans: number;
    errorRate: number;
    ttftP50Ms: number | null;
    ttftP95Ms: number | null;
    promptCacheHitRate: number;
    sampledCostCny: number;
  };
}
