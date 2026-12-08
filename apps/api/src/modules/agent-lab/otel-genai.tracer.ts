import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

export interface GenAiSpanInput {
  operationName: string;
  provider: string;
  model: string;
  roleId?: string;
  sessionId?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  ttftMs?: number;
  durationMs: number;
  costCny?: number;
  status: 'ok' | 'error';
  errorMessage?: string;
}

export interface OtelGenAiSpan {
  traceId: string;
  spanId: string;
  name: string;
  timestamp: string;
  durationMs: number;
  ttftMs?: number;
  status: 'ok' | 'error';
  attributes: {
    'gen_ai.system': string;
    'gen_ai.request.model': string;
    'gen_ai.usage.input_tokens': number;
    'gen_ai.usage.output_tokens': number;
    'gen_ai.usage.cached_tokens': number;
    'gen_ai.cost.cny': number;
    'agent.role.id'?: string;
    'agent.session.id'?: string;
    'error.message'?: string;
  };
}

const MAX_SPANS = 200;

/**
 * 轻量 OpenTelemetry GenAI 语义约定追踪器 + 实时商业 SLI 聚合器。
 * - 默认写入有界内存环形缓冲，供控制面 SLI 看板实时查询
 * - 配置 OTEL_EXPORTER_OTLP_ENDPOINT 时异步导出标准 OTLP/HTTP JSON（绝不阻塞热路径）
 */
@Injectable()
export class OtelGenAiTracer {
  private readonly logger = new Logger(OtelGenAiTracer.name);
  private readonly spans: OtelGenAiSpan[] = [];

  recordSpan(input: GenAiSpanInput): OtelGenAiSpan {
    const span: OtelGenAiSpan = {
      traceId: randomBytes(16).toString('hex'),
      spanId: randomBytes(8).toString('hex'),
      name: input.operationName,
      timestamp: new Date().toISOString(),
      durationMs: Math.max(0, Math.round(input.durationMs)),
      ...(input.ttftMs !== undefined ? { ttftMs: Math.max(0, Math.round(input.ttftMs)) } : {}),
      status: input.status,
      attributes: {
        'gen_ai.system': input.provider,
        'gen_ai.request.model': input.model,
        'gen_ai.usage.input_tokens': Math.max(0, Math.round(input.inputTokens)),
        'gen_ai.usage.output_tokens': Math.max(0, Math.round(input.outputTokens)),
        'gen_ai.usage.cached_tokens': Math.max(0, Math.round(input.cachedTokens ?? 0)),
        'gen_ai.cost.cny': Math.round((input.costCny ?? 0) * 10000) / 10000,
        ...(input.roleId ? { 'agent.role.id': input.roleId } : {}),
        ...(input.sessionId ? { 'agent.session.id': input.sessionId } : {}),
        ...(input.errorMessage ? { 'error.message': input.errorMessage.slice(0, 200) } : {}),
      },
    };

    this.spans.push(span);
    if (this.spans.length > MAX_SPANS) this.spans.shift();

    const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
    if (otlpEndpoint) {
      void this.exportOtlpAsync(otlpEndpoint, span);
    }

    return span;
  }

  getSliSummary() {
    const total = this.spans.length;
    const errors = this.spans.filter((s) => s.status === 'error').length;
    const ttfts = this.spans
      .map((s) => s.ttftMs)
      .filter((v): v is number => typeof v === 'number')
      .sort((a, b) => a - b);
    const durations = this.spans.map((s) => s.durationMs).sort((a, b) => a - b);
    const totalInput = this.spans.reduce((acc, s) => acc + s.attributes['gen_ai.usage.input_tokens'], 0);
    const totalCached = this.spans.reduce((acc, s) => acc + s.attributes['gen_ai.usage.cached_tokens'], 0);
    const totalCostCny = Math.round(this.spans.reduce((acc, s) => acc + s.attributes['gen_ai.cost.cny'], 0) * 10000) / 10000;

    const percentile = (sorted: number[], p: number) => {
      if (sorted.length === 0) return null;
      const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1));
      return sorted[idx];
    };

    return {
      otelExporterConfigured: Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()),
      sampledSpans: total,
      errorRate: total > 0 ? Math.round((errors / total) * 10000) / 100 : 0,
      ttftP50Ms: percentile(ttfts, 0.5),
      ttftP95Ms: percentile(ttfts, 0.95),
      durationP95Ms: percentile(durations, 0.95),
      promptCacheHitRate: totalInput > 0 ? Math.round((totalCached / totalInput) * 10000) / 100 : 0,
      sampledCostCny: totalCostCny,
      recentSpans: this.spans.slice(-10).reverse(),
    };
  }

  private async exportOtlpAsync(endpoint: string, span: OtelGenAiSpan) {
    try {
      const target = endpoint.endsWith('/v1/traces') ? endpoint : `${endpoint.replace(/\/$/, '')}/v1/traces`;
      await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceSpans: [
            {
              resource: { attributes: [{ key: 'service.name', value: { stringValue: 'interview-agent-api' } }] },
              scopeSpans: [{ scope: { name: 'agent-lab.otel-genai' }, spans: [span] }],
            },
          ],
        }),
        signal: AbortSignal.timeout(2000),
      });
    } catch (err: any) {
      this.logger.debug(`OTLP export skipped: ${err?.message || 'unknown'}`);
    }
  }
}
