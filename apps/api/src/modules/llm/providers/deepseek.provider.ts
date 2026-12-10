import { MetricsService } from '../../metrics/metrics.service';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { BaseLLMProvider } from './base.provider';
import { ChatParams, ChatResponse, StreamChunk } from './types';

/**
 * DeepSeek Provider（OpenAI 兼容协议）
 */
@Injectable()
export class DeepseekProvider extends BaseLLMProvider {
  readonly name = 'deepseek';
  readonly defaultModel: string;
  private client: OpenAI;
  private readonly logger = new Logger(DeepseekProvider.name);

  constructor(private config: ConfigService, @Optional() metrics?: MetricsService) {
    super();
    this.defaultModel = this.config.get<string>('deepseek.model') || 'deepseek-flash';
    this.client = new OpenAI({
      fetch: metrics?.modelFetch('deepseek') as any,
      apiKey: this.config.get<string>('deepseek.apiKey'),
      baseURL: this.config.get<string>('deepseek.baseUrl'),
      timeout: 48_000,
      maxRetries: 0, // 重试由下方首包前无副作用退避与网关共同控制
    });
  }

  private transientRetryDelayMs(err: any, attempt: number): number | null {
    const status = err?.status ?? err?.statusCode ?? err?.response?.status;
    const code = String(err?.code ?? err?.error?.code ?? '');
    const isTransient =
      status === 429 ||
      status === 502 ||
      status === 503 ||
      status === 504 ||
      code === 'upstream_busy' ||
      /upstream_busy|service is busy|temporarily unavailable/i.test(String(err?.message ?? ''));
    if (!isTransient) return null;
    const retryAfterSec = Number(err?.error?.retry_after_s ?? err?.headers?.['retry-after']);
    if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
      return Math.min(10_500, Math.max(1_500, Math.round(retryAfterSec * 1000)));
    }
    return attempt === 0 ? 3_000 : 6_000;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const MAX_PRE_BYTE_RETRIES = 2;
    for (let attempt = 0; attempt <= MAX_PRE_BYTE_RETRIES; attempt++) {
      try {
        const extraBody: Record<string, any> = {};
        // P0-1: 透传 prompt_cache_key 给 DeepSeek（cache hit 价格 1/10）
        if ((params as any).__promptCacheKey) {
          extraBody.prompt_cache_key = (params as any).__promptCacheKey;
          extraBody.user = (params as any).__promptCacheKey;
        }
        const response = await this.client.chat.completions.create({
          model: this.defaultModel,
          messages: params.messages as any,
          temperature: params.temperature ?? 0.7,
          max_tokens: params.maxTokens,
          ...(params.responseFormat ? { response_format: { type: params.responseFormat } } : {}),
          tools: params.tools as any,
          tool_choice: params.toolChoice as any,
          stream: false,
          ...(Object.keys(extraBody).length > 0 ? { ...extraBody } : {}),
        } as any);

        const choice = response.choices[0];
        const rawUsage = response.usage as any;
        const cachedTokens =
          typeof rawUsage?.prompt_cache_hit_tokens === 'number'
            ? rawUsage.prompt_cache_hit_tokens
            : typeof rawUsage?.prompt_tokens_details?.cached_tokens === 'number'
              ? rawUsage.prompt_tokens_details.cached_tokens
              : 0;
        return {
          content: choice.message.content || '',
          usage: {
            promptTokens: response.usage?.prompt_tokens || 0,
            completionTokens: response.usage?.completion_tokens || 0,
            ...(cachedTokens > 0 ? { cachedTokens } : {}),
          },
          finishReason: choice.finish_reason || 'stop',
          model: response.model,
          provider: this.name,
        };
      } catch (err: any) {
        const delayMs = attempt < MAX_PRE_BYTE_RETRIES ? this.transientRetryDelayMs(err, attempt) : null;
        if (delayMs !== null) {
          this.logger.warn({ event: 'provider_chat_transient_retry', provider: this.name, status: err?.status, attempt: attempt + 1, delayMs });
          await this.sleep(delayMs);
          continue;
        }
        this.logger.error({ event: 'provider_chat_failed', provider: this.name, status: err?.status });
        throw err;
      }
    }
    throw new Error('DeepSeek chat retries exhausted');
  }

  async *streamChat(params: ChatParams): AsyncGenerator<StreamChunk, void, void> {
    const MAX_PRE_BYTE_RETRIES = 2;
    let emitted = false;
    for (let attempt = 0; attempt <= MAX_PRE_BYTE_RETRIES; attempt++) {
      try {
        const stream = await this.client.chat.completions.create({
          model: this.defaultModel,
          messages: params.messages as any,
          temperature: params.temperature ?? 0.7,
          max_tokens: params.maxTokens,
          ...(params.responseFormat ? { response_format: { type: params.responseFormat } } : {}),
          tools: params.tools as any,
          tool_choice: params.toolChoice as any,
          stream: true,
          stream_options: { include_usage: true },
        });

        for await (const chunk of stream) {
          const delta = chunk.choices[0]?.delta;
          if (delta?.content) {
            emitted = true;
            yield { content: delta.content };
          }
          if (chunk.choices[0]?.finish_reason) {
            emitted = true;
            yield { finishReason: chunk.choices[0].finish_reason as any };
          }
          if (chunk.usage) {
            emitted = true;
            const rawUsage = chunk.usage as any;
            const cachedTokens =
              typeof rawUsage?.prompt_cache_hit_tokens === 'number'
                ? rawUsage.prompt_cache_hit_tokens
                : typeof rawUsage?.prompt_tokens_details?.cached_tokens === 'number'
                  ? rawUsage.prompt_tokens_details.cached_tokens
                  : 0;
            yield {
              provider: this.name,
              model: chunk.model || this.defaultModel,
              usage: {
                promptTokens: chunk.usage.prompt_tokens,
                completionTokens: chunk.usage.completion_tokens,
                ...(cachedTokens > 0 ? { cachedTokens } : {}),
              },
            };
          }
        }
        return;
      } catch (err: any) {
        const delayMs = !emitted && attempt < MAX_PRE_BYTE_RETRIES ? this.transientRetryDelayMs(err, attempt) : null;
        if (delayMs !== null) {
          this.logger.warn({ event: 'provider_stream_transient_retry', provider: this.name, status: err?.status, attempt: attempt + 1, delayMs });
          await this.sleep(delayMs);
          continue;
        }
        this.logger.error({ event: 'provider_stream_failed', provider: this.name, status: err?.status });
        throw err;
      }
    }
  }
}
