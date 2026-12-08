export const TEAM_SESSION_STATUSES = [
  'ACTIVE',
  'RUNNING',
  'WAITING_INPUT',
  'COMPLETED',
  'FAILED',
] as const;

export type TeamSessionStatus = (typeof TEAM_SESSION_STATUSES)[number];

export interface TeamSessionHistoryItem {
  seq: number;
  kind: 'user' | 'role';
  roleId?: string;
  roleLabel?: string;
  content: string;
  guardrailFallback?: boolean;
  createdAt: string;
}

export interface TeamSessionSnapshot {
  id: string;
  status: TeamSessionStatus;
  currentRoleId: string | null;
  checkpointSeq: number;
  turnCount?: number;
  maxTurns?: number;
  state?: Record<string, unknown>;
  history?: TeamSessionHistoryItem[];
  error?: string | null;
  lastError?: string | null;
}

export interface TeamStreamEventItem {
  seq: number;
  type: string;
  roleLabel?: string;
  text?: string;
  error?: string;
}

export interface TeamSessionReceiptOptions {
  expectedId?: string;
  requireTurnCount?: boolean;
}

export const TEAM_RECEIPT_UNCONFIRMED_MSG =
  '结果未确认，请用 Session ID 恢复检查点或重试；勿假设已推进';

const STATUS_SET: ReadonlySet<string> = new Set(TEAM_SESSION_STATUSES);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Validates a Team session HTTP receipt before updating UI state or showing progress notices.
 */
export function requireTeamSessionReceipt(
  value: unknown,
  opts?: TeamSessionReceiptOptions,
): TeamSessionSnapshot {
  if (!isPlainObject(value)) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!id) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  if (opts?.expectedId !== undefined && id !== opts.expectedId) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  if (typeof value.status !== 'string' || !STATUS_SET.has(value.status)) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  if (typeof value.checkpointSeq !== 'number' || !Number.isFinite(value.checkpointSeq)) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  if (
    opts?.requireTurnCount &&
    (typeof value.turnCount !== 'number' || !Number.isFinite(value.turnCount))
  ) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  return value as unknown as TeamSessionSnapshot;
}

/**
 * Validates Redis incremental event replay payloads before rendering event frames.
 */
export function requireTeamEventsReceipt(value: unknown): TeamStreamEventItem[] {
  if (!Array.isArray(value)) {
    throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
  }
  for (const item of value) {
    if (!isPlainObject(item)) {
      throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
    }
    if (typeof item.seq !== 'number' || !Number.isFinite(item.seq)) {
      throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
    }
    if (typeof item.type !== 'string' || !item.type.trim()) {
      throw new Error(TEAM_RECEIPT_UNCONFIRMED_MSG);
    }
  }
  return value as unknown as TeamStreamEventItem[];
}

export function extractTeamSessionError(receipt: TeamSessionSnapshot): string | undefined {
  if (typeof receipt.error === 'string' && receipt.error.trim()) {
    return receipt.error.trim();
  }
  if (typeof receipt.lastError === 'string' && receipt.lastError.trim()) {
    return receipt.lastError.trim();
  }
  return undefined;
}
