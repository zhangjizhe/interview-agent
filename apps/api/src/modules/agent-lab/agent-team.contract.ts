import { BadRequestException } from '@nestjs/common';

export type AgentTeamConditionOp = 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'contains' | 'always';

export interface AgentTeamCondition {
  field?: string;
  op: AgentTeamConditionOp;
  value?: string | number | boolean | null;
}

export interface AgentTeamStateDelta {
  field: string;
  op: 'set' | 'add' | 'clampAdd';
  value: unknown;
  min?: number;
  max?: number;
}

export interface AgentTeamRole {
  id: string;
  label: string;
  agentVersionId: string;
  awaitUserInput?: boolean;
  outputMode?: 'text' | 'json';
  outputFields?: string[];
  fallbackPatch?: Record<string, unknown>;
}

export interface AgentTeamTransition {
  fromRoleId: string;
  when: AgentTeamCondition;
  toRoleId: string; // role id or '__END__'
  stateUpdates?: AgentTeamStateDelta[];
}

export interface AgentTeamDefinition {
  adapter: 'agent-team-v1';
  maxTurns: number;
  maxStepsPerTurn: number;
  maxEstimatedCostCny: number;
  maxDurationMs: number;
  entryRoleId: string;
  initialState: Record<string, unknown>;
  roles: AgentTeamRole[];
  transitions: AgentTeamTransition[];
}

export const TEAM_END_TARGET = '__END__' as const;
const ROLE_ID_RE = /^[a-z][a-z0-9_-]{1,39}$/;
const FIELD_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,47}$/;
const VALID_OPS: ReadonlySet<string> = new Set(['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'contains', 'always']);

function reject(message: string): never {
  throw new BadRequestException(message);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function validateAgentTeamDefinition(raw: unknown): AgentTeamDefinition {
  if (!isPlainObject(raw)) return reject('agent-team-v1 配置必须为对象');
  const cfg = raw;
  if (cfg.adapter !== 'agent-team-v1') return reject('仅支持 agent-team-v1 适配器');

  const maxTurns = Number(cfg.maxTurns ?? 12);
  if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 30) {
    return reject('maxTurns 必须为 1 至 30 的整数');
  }
  const maxStepsPerTurn = Number(cfg.maxStepsPerTurn ?? 6);
  if (!Number.isInteger(maxStepsPerTurn) || maxStepsPerTurn < 1 || maxStepsPerTurn > 10) {
    return reject('maxStepsPerTurn 必须为 1 至 10 的整数');
  }
  const maxEstimatedCostCny = Number(cfg.maxEstimatedCostCny);
  if (!Number.isFinite(maxEstimatedCostCny) || maxEstimatedCostCny < 0.01 || maxEstimatedCostCny > 100) {
    return reject('maxEstimatedCostCny 须在 0.01 至 100 CNY 之间');
  }
  const maxDurationMs = Number(cfg.maxDurationMs);
  if (!Number.isInteger(maxDurationMs) || maxDurationMs < 1000 || maxDurationMs > 600000) {
    return reject('maxDurationMs 须在 1000 至 600000ms 之间');
  }

  if (!Array.isArray(cfg.roles) || cfg.roles.length < 1 || cfg.roles.length > 10) {
    return reject('agent-team-v1 须包含 1 至 10 个角色');
  }

  const roleIds = new Set<string>();
  const roles: AgentTeamRole[] = cfg.roles.map((item) => {
    if (!isPlainObject(item)) return reject('角色配置必须为对象');
    if (typeof item.id !== 'string' || !ROLE_ID_RE.test(item.id) || roleIds.has(item.id)) {
      return reject(`角色 ID 无效或重复: ${String(item.id)}`);
    }
    roleIds.add(item.id);
    if (typeof item.label !== 'string' || !item.label.trim() || item.label.length > 60) {
      return reject(`角色 ${item.id} 缺少有效 label`);
    }
    if (typeof item.agentVersionId !== 'string' || !item.agentVersionId.trim() || item.agentVersionId.length > 100) {
      return reject(`角色 ${item.id} 必须绑定有效 agentVersionId`);
    }
    const outputMode = item.outputMode ?? 'text';
    if (outputMode !== 'text' && outputMode !== 'json') {
      return reject(`角色 ${item.id} outputMode 仅支持 text 或 json`);
    }
    let outputFields: string[] | undefined;
    if (item.outputFields !== undefined) {
      if (!Array.isArray(item.outputFields) || item.outputFields.length > 20 || item.outputFields.some((f) => typeof f !== 'string' || !FIELD_RE.test(f))) {
        return reject(`角色 ${item.id} outputFields 无效`);
      }
      outputFields = item.outputFields;
    }
    let fallbackPatch: Record<string, unknown> | undefined;
    if (item.fallbackPatch !== undefined) {
      if (!isPlainObject(item.fallbackPatch)) return reject(`角色 ${item.id} fallbackPatch 必须为对象`);
      fallbackPatch = { ...item.fallbackPatch };
    }
    return {
      id: item.id,
      label: item.label.trim(),
      agentVersionId: item.agentVersionId.trim(),
      awaitUserInput: item.awaitUserInput === true,
      outputMode,
      ...(outputFields ? { outputFields } : {}),
      ...(fallbackPatch ? { fallbackPatch } : {}),
    };
  });

  if (typeof cfg.entryRoleId !== 'string' || !roleIds.has(cfg.entryRoleId)) {
    return reject('entryRoleId 必须指向已定义的角色');
  }

  const initialState = cfg.initialState === undefined ? {} : isPlainObject(cfg.initialState) ? { ...cfg.initialState } : reject('initialState 必须为对象');

  const rawTransitions = cfg.transitions ?? [];
  if (!Array.isArray(rawTransitions) || rawTransitions.length > 40) {
    return reject('transitions 须为最多 40 条规则的数组');
  }

  const transitions: AgentTeamTransition[] = rawTransitions.map((t) => {
    if (!isPlainObject(t)) return reject('路由规则必须为对象');
    if (typeof t.fromRoleId !== 'string' || !roleIds.has(t.fromRoleId)) {
      return reject(`路由来源角色无效: ${String(t.fromRoleId)}`);
    }
    if (typeof t.toRoleId !== 'string' || (t.toRoleId !== TEAM_END_TARGET && !roleIds.has(t.toRoleId))) {
      return reject(`路由目标角色无效: ${String(t.toRoleId)}`);
    }
    if (!isPlainObject(t.when) || typeof t.when.op !== 'string' || !VALID_OPS.has(t.when.op)) {
      return reject('路由条件 op 无效');
    }
    if (t.when.op !== 'always' && (typeof t.when.field !== 'string' || !FIELD_RE.test(t.when.field))) {
      return reject('非 always 路由条件必须指定有效 field');
    }
    let stateUpdates: AgentTeamStateDelta[] | undefined;
    if (t.stateUpdates !== undefined) {
      if (!Array.isArray(t.stateUpdates) || t.stateUpdates.length > 10) return reject('stateUpdates 最多 10 项');
      stateUpdates = t.stateUpdates.map((u) => {
        if (!isPlainObject(u) || typeof u.field !== 'string' || !FIELD_RE.test(u.field)) {
          return reject('stateUpdates.field 无效');
        }
        if (!['set', 'add', 'clampAdd'].includes(String(u.op))) {
          return reject('stateUpdates.op 仅支持 set/add/clampAdd');
        }
        if ((u.op === 'add' || u.op === 'clampAdd') && typeof u.value !== 'number') {
          return reject('add/clampAdd 的 value 必须为数字');
        }
        return {
          field: u.field,
          op: u.op as 'set' | 'add' | 'clampAdd',
          value: u.value,
          ...(typeof u.min === 'number' ? { min: u.min } : {}),
          ...(typeof u.max === 'number' ? { max: u.max } : {}),
        };
      });
    }
    return {
      fromRoleId: t.fromRoleId,
      toRoleId: t.toRoleId,
      when: {
        ...(typeof t.when.field === 'string' ? { field: t.when.field } : {}),
        op: t.when.op as AgentTeamConditionOp,
        ...(t.when.value !== undefined ? { value: t.when.value as any } : {}),
      },
      ...(stateUpdates ? { stateUpdates } : {}),
    };
  });

  return {
    adapter: 'agent-team-v1',
    maxTurns,
    maxStepsPerTurn,
    maxEstimatedCostCny,
    maxDurationMs,
    entryRoleId: cfg.entryRoleId,
    initialState,
    roles,
    transitions,
  };
}

export function evaluateCondition(state: Record<string, unknown>, cond: AgentTeamCondition): boolean {
  if (cond.op === 'always') return true;
  if (!cond.field) return false;
  const actual = state[cond.field];
  const expected = cond.value;
  switch (cond.op) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'contains':
      return typeof actual === 'string' && typeof expected === 'string' && actual.includes(expected);
    default:
      return false;
  }
}

export function applyStateUpdates(
  state: Record<string, unknown>,
  updates?: AgentTeamStateDelta[],
): Record<string, unknown> {
  if (!updates?.length) return { ...state };
  const next = { ...state };
  for (const update of updates) {
    if (update.op === 'set') {
      next[update.field] = update.value;
    } else if (update.op === 'add' || update.op === 'clampAdd') {
      const base = typeof next[update.field] === 'number' ? (next[update.field] as number) : 0;
      let computed = base + (update.value as number);
      if (update.op === 'clampAdd') {
        if (typeof update.min === 'number') computed = Math.max(update.min, computed);
        if (typeof update.max === 'number') computed = Math.min(update.max, computed);
      }
      next[update.field] = computed;
    }
  }
  return next;
}

export function resolveNextTransition(
  def: AgentTeamDefinition,
  fromRoleId: string,
  state: Record<string, unknown>,
): AgentTeamTransition | null {
  for (const transition of def.transitions) {
    if (transition.fromRoleId === fromRoleId && evaluateCondition(state, transition.when)) {
      return transition;
    }
  }
  return null;
}
