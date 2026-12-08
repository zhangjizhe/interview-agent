import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import OpenAI from 'openai';
import { QdrantService } from '../../../infra/qdrant/qdrant.service';
import { ChatMessage, Memory } from '../interfaces/memory-store.interface';
import { LlmGatewayService } from '../../llm/llm.gateway.service';
import { tenantContext } from '../../organizations/tenant-context';

/**
 * 长期记忆（Qdrant 统一向量收敛实现）
 *
 * 将原独立 Milvus + etcd 集群收敛至现有 Qdrant，共享同一套向量基础设施，
 * 并强制按 organizationId + userId 双字段过滤隔离多租户记忆。
 */
@Injectable()
export class QdrantLongTermMemory implements OnModuleInit {
  private readonly logger = new Logger(QdrantLongTermMemory.name);
  private readonly COLLECTION = 'interview_memories';
  private readonly VECTOR_DIM = 1024;
  private embedder?: OpenAI;
  private collectionReady = false;

  constructor(
    private readonly config: ConfigService,
    private readonly qdrant: QdrantService,
    @Optional() private readonly llmGateway?: LlmGatewayService,
  ) {}

  isEnabled(): boolean {
    return (process.env.MEMORY_VECTOR_BACKEND || 'qdrant').toLowerCase() !== 'milvus';
  }

  async onModuleInit() {
    if (!this.isEnabled()) {
      this.logger.log('QdrantLongTermMemory skipped (MEMORY_VECTOR_BACKEND=milvus)');
      return;
    }
    const qwenKey = this.config.get<string>('qwen.apiKey');
    const qwenBase = this.config.get<string>('qwen.baseUrl');
    if (qwenKey && qwenBase) {
      this.embedder = new OpenAI({ apiKey: qwenKey, baseURL: qwenBase });
    }
    await this.ensureCollection();
  }

  private async ensureCollection(): Promise<boolean> {
    if (this.collectionReady) return true;
    try {
      const client = this.qdrant.getClient();
      if (!client) return false;
      const existing = await client.getCollections();
      const found = existing.collections?.some((c) => c.name === this.COLLECTION);
      if (!found) {
        await client.createCollection(this.COLLECTION, {
          vectors: { size: this.VECTOR_DIM, distance: 'Cosine' },
        });
        this.logger.log(`✅ Qdrant collection ${this.COLLECTION} created (dim=${this.VECTOR_DIM})`);
      }
      this.collectionReady = true;
      return true;
    } catch (err: any) {
      this.logger.warn(`QdrantLongTermMemory ensureCollection deferred: ${err?.message || 'unknown'}`);
      return false;
    }
  }

  private currentOrgId(): string {
    return tenantContext.getStore()?.organizationId || 'default-organization';
  }

  async memorize(userId: string, messages: ChatMessage[], source = 'conversation'): Promise<void> {
    if (messages.length === 0) return;
    try {
      const ready = await this.ensureCollection();
      if (!ready) throw new Error('Qdrant memory collection not ready');
      const text = messages
        .map((m) => `${m.role}: ${m.content}`)
        .join('\n')
        .slice(0, 2000);

      const vector = await this.embedText(text);
      const client = this.qdrant.getClient();
      await client.upsert(this.COLLECTION, {
        wait: true,
        points: [
          {
            id: randomUUID(),
            vector,
            payload: {
              organizationId: this.currentOrgId(),
              userId,
              content: text,
              source,
              createdAt: new Date().toISOString(),
            },
          },
        ],
      });
      this.logger.debug(`✅ Qdrant memorized for ${userId} (${text.length} chars)`);
    } catch (err: any) {
      this.logger.error(`Qdrant memorize failed: ${err?.message || 'unknown'}`);
      throw err;
    }
  }

  async recall(userId: string, query: string, limit = 5): Promise<Memory[]> {
    try {
      const ready = await this.ensureCollection();
      if (!ready) return [];
      const vector = await this.embedText(query);
      const client = this.qdrant.getClient();
      const hits = await client.search(this.COLLECTION, {
        vector,
        limit,
        with_payload: true,
        filter: {
          must: [
            { key: 'organizationId', match: { value: this.currentOrgId() } },
            { key: 'userId', match: { value: userId } },
          ],
        },
      });
      return hits.map((hit: any) => ({
        id: String(hit.id),
        content: String(hit.payload?.content || ''),
        score: hit.score,
        metadata: {
          userId: hit.payload?.userId,
          source: hit.payload?.source,
          createdAt: hit.payload?.createdAt,
        },
      }));
    } catch (err: any) {
      this.logger.error(`Qdrant recall failed: ${err?.message || 'unknown'}`);
      return [];
    }
  }

  async getAll(userId: string, source?: string): Promise<Memory[]> {
    try {
      const ready = await this.ensureCollection();
      if (!ready) return [];
      const must: any[] = [
        { key: 'organizationId', match: { value: this.currentOrgId() } },
        { key: 'userId', match: { value: userId } },
      ];
      if (source) must.push({ key: 'source', match: { value: source } });
      const client = this.qdrant.getClient();
      const scrolled = await client.scroll(this.COLLECTION, {
        limit: 100,
        with_payload: true,
        filter: { must },
      });
      return (scrolled.points || []).map((pt: any) => ({
        id: String(pt.id),
        content: String(pt.payload?.content || ''),
        metadata: {
          userId: pt.payload?.userId,
          source: pt.payload?.source,
          createdAt: pt.payload?.createdAt,
        },
      }));
    } catch (err: any) {
      this.logger.error(`Qdrant getAll failed: ${err?.message || 'unknown'}`);
      return [];
    }
  }

  private async embedText(text: string): Promise<number[]> {
    const bounded = text.slice(0, 2048);
    if (this.llmGateway && tenantContext.getStore()?.organizationId) {
      return this.llmGateway.embedText(bounded);
    }
    if (!this.embedder) throw new Error('Embedding client not configured');
    const res = await this.embedder.embeddings.create({
      model: 'text-embedding-v3',
      input: bounded,
    });
    return res.data[0].embedding;
  }
}
