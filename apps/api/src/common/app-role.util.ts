export type AppRole = 'all' | 'api' | 'worker';

/**
 * 解析进程角色（APP_ROLE=api|worker|all，默认 all 保持单机无缝兼容）：
 * - api: 仅承接在线 HTTP/SSE 流量，不启动后台评测/运行轮询队列
 * - worker: 专职消费异步评测与配置运行队列
 * - all: 单体默认模式，同时提供 API 与 Worker
 */
export function resolveAppRole(raw = process.env.APP_ROLE): AppRole {
  const normalized = String(raw || 'all').trim().toLowerCase();
  if (normalized === 'api' || normalized === 'worker' || normalized === 'all') {
    return normalized;
  }
  return 'all';
}

export function shouldRunBackgroundWorkers(raw = process.env.APP_ROLE): boolean {
  const role = resolveAppRole(raw);
  return role === 'all' || role === 'worker';
}
