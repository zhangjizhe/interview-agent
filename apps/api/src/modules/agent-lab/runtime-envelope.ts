import { createHash } from 'node:crypto';

// Turn-scoped run envelope. Session persistence is intentionally absent; B3 owns that migration.
export const RUNTIME_ENVELOPE_SCHEMA_VERSION = 1;

export type RuntimePurpose = 'PRODUCTION' | 'DRAFT_TEST' | 'EVALUATION' | 'RECORDED_IMPORT';

export type RuntimeVersionSnapshot = {
  id: string | null;
  version: string | null;
  status: string | null;
  scope: 'turn' | 'session';
  persistedSession: boolean;
  fingerprints: {
    prompt: string | null;
    runtimeConfig: string | null;
    modelPolicy: string | null;
    tools: string | null;
    knowledge: string | null;
    memory: string | null;
    rubric: null;
  };
};

export type RuntimeBudget = {
  maxEstimatedCostCny: number | null;
  maxDurationMs: number | null;
  source: 'runtime-config' | 'unknown';
};

export type RuntimeEnvelope = {
  schemaVersion: typeof RUNTIME_ENVELOPE_SCHEMA_VERSION;
  organizationId: string | null;
  workspaceId: string;
  userId: string;
  applicationKey: string | null;
  applicationId: string | null;
  sessionId: string | null;
  runId: string | null;
  parentRunId: string | null;
  turnId: null;
  requestKey: string | null;
  purpose: RuntimePurpose;
  agentVersionSnapshot: RuntimeVersionSnapshot;
  input: Record<string, unknown>;
  capabilities: readonly string[];
  declaredCapabilities: readonly string[];
  budget: RuntimeBudget;
  deadline: string | null;
  traceContext: { schemaVersion: typeof RUNTIME_ENVELOPE_SCHEMA_VERSION; runId: string | null };
};

const PURPOSES: readonly RuntimePurpose[] = ['PRODUCTION', 'DRAFT_TEST', 'EVALUATION', 'RECORDED_IMPORT'];

export function resolveRuntimePurpose(options: { explicit?: string; allowDraftVersion?: boolean }): RuntimePurpose {
  if (options.explicit && (PURPOSES as readonly string[]).includes(options.explicit)) return options.explicit as RuntimePurpose;
  if (options.allowDraftVersion) return 'DRAFT_TEST';
  return 'PRODUCTION';
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function canonicalJson(value: unknown): string | null {
  try {
    return JSON.stringify(sortValue(value));
  } catch {
    return null;
  }
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map(key => [key, sortValue((value as Record<string, unknown>)[key])]));
}

export function fingerprint(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = typeof value === 'string' ? value : canonicalJson(value);
  if (text === null) return null;
  return createHash('sha256').update(text).digest('hex');
}

function readBudget(runtimeConfig: unknown): RuntimeBudget {
  if (!runtimeConfig || typeof runtimeConfig !== 'object' || Array.isArray(runtimeConfig)) {
    return { maxEstimatedCostCny: null, maxDurationMs: null, source: 'unknown' };
  }
  const config = runtimeConfig as Record<string, unknown>;
  const maxEstimatedCostCny = typeof config.maxEstimatedCostCny === 'number' && Number.isFinite(config.maxEstimatedCostCny) && config.maxEstimatedCostCny >= 0
    ? config.maxEstimatedCostCny : null;
  const maxDurationMs = typeof config.maxDurationMs === 'number' && Number.isSafeInteger(config.maxDurationMs) && config.maxDurationMs > 0
    ? config.maxDurationMs : null;
  return { maxEstimatedCostCny, maxDurationMs, source: maxEstimatedCostCny === null && maxDurationMs === null ? 'unknown' : 'runtime-config' };
}

function cloneInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return JSON.parse(JSON.stringify(input)) as Record<string, unknown>;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function versionFingerprints(version: {
  systemPrompt?: unknown;
  runtimeConfig?: unknown;
  modelConfig?: unknown;
  toolBindings?: unknown;
  knowledgeBindings?: unknown;
  memoryBindings?: unknown;
}) {
  return {
    prompt: fingerprint(version.systemPrompt),
    runtimeConfig: fingerprint(version.runtimeConfig),
    modelPolicy: fingerprint(version.modelConfig),
    tools: fingerprint(version.toolBindings),
    knowledge: fingerprint(version.knowledgeBindings),
    memory: fingerprint(version.memoryBindings),
    rubric: null,
  };
}

export function createRuntimeEnvelope(source: {
  organizationId: unknown;
  workspaceId: string;
  userId: string;
  applicationKey: string | null;
  applicationId: string | null;
  sessionId: string | null;
  runId: string | null;
  parentRunId: string | null;
  requestKey: string | null;
  purpose: RuntimePurpose;
  persistedSession?: boolean;
  version: {
    id?: unknown;
    version?: unknown;
    status?: unknown;
    systemPrompt?: unknown;
    runtimeConfig?: unknown;
    modelConfig?: unknown;
    toolBindings?: unknown;
    knowledgeBindings?: unknown;
    memoryBindings?: unknown;
  };
  input: unknown;
  capabilities: readonly string[];
  declaredCapabilities: readonly string[];
  startedAt: Date | null;
}): RuntimeEnvelope {
  const version = source.version ?? {};
  const budget = readBudget(version.runtimeConfig);
  const persistedSession = source.persistedSession === true;
  const envelope: RuntimeEnvelope = {
    schemaVersion: RUNTIME_ENVELOPE_SCHEMA_VERSION,
    organizationId: textOrNull(source.organizationId),
    workspaceId: source.workspaceId,
    userId: source.userId,
    applicationKey: source.applicationKey,
    applicationId: source.applicationId,
    sessionId: source.sessionId,
    runId: source.runId,
    parentRunId: source.parentRunId,
    turnId: null,
    requestKey: source.requestKey,
    purpose: source.purpose,
    agentVersionSnapshot: {
      id: textOrNull(version.id),
      version: typeof version.version === 'string' ? version.version : null,
      status: typeof version.status === 'string' ? version.status : null,
      scope: persistedSession ? 'session' : 'turn',
      persistedSession,
      fingerprints: versionFingerprints(version),
    },
    input: cloneInput(source.input),
    capabilities: [...source.capabilities],
    declaredCapabilities: [...source.declaredCapabilities],
    budget,
    deadline: source.startedAt && budget.maxDurationMs ? new Date(source.startedAt.getTime() + budget.maxDurationMs).toISOString() : null,
    traceContext: { schemaVersion: RUNTIME_ENVELOPE_SCHEMA_VERSION, runId: source.runId },
  };
  return freeze(envelope);
}

// Trace keeps the candidate message on the existing input field. The summary does not copy it again.
export function runtimeEnvelopeSummary(envelope: RuntimeEnvelope) {
  const { input: _input, ...summary } = envelope;
  return summary;
}
