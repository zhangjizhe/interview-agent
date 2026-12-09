import { LlmGatewayService } from '../../llm/llm.gateway.service';
import { BadRequestException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { QUESTION_BATCH_LIMIT, QuestionDto } from '../dto/question-bank.dto';
import { tenantCollection } from '../../organizations/tenant-context';
/**
 * 面试题知识库（混合检索 + Rerank，lazy init）
 *
 * Milvus collection 在首次使用时初始化，而非启动时。
 *
 * 检索流程：
 * 1. 用户上传面试题（题目 + 答案 + 岗位 + 难度 + 标签）
 * 2. 文本 embedding → 存 Milvus（独立 collection：question_bank_v2）
 *    同时存原始文本 → Milvus BM25 自动生成分词 + 稀疏向量
 * 3. 搜索时双路召回：
 *    - 语义路：dense vector (text-embedding-v3, 1024d) → COSINE
 *    - 关键词路：BM25 sparse vector → 内置分词
 * 4. Milvus RRF 合并双路结果
 * 5. 可选：通义 gte-rerank-v2 精排
 *
 * 用例：面试复盘时，Agent 自动从知识库找同主题的真题做强化练习
 */
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MilvusClient,
  DataType,
  MetricType,
  IndexType,
  FunctionType,
  ConsistencyLevelEnum,
} from '@zilliz/milvus2-sdk-node';
import { escapeMilvusString } from './escape-milvus.util';

/**
 * Escape a user-supplied string for safe inclusion in a Milvus filter expression.
 *
 * Milvus filter grammar wraps string literals in double quotes; backslashes and
 * double quotes inside the literal must be escaped. Without escaping, an attacker
 * can break out of the string and inject arbitrary filter expressions, e.g.
 *   position == "\"; \"1==1 or position == \"x"
 *
 * Defense: replace `\` first (otherwise we'd double-escape the escapes we just
 * added for `"`), then escape `"`.
 */
// @internal - 实际实现见 escape-milvus.util.ts（独立文件避免 Milvus SDK 拉入测试）
// 保留 export 是为了向后兼容（外部若 import 此文件中的 escapeMilvusString）
export { escapeMilvusString } from './escape-milvus.util';

export interface QuestionItem {
  catalogVersionId?: string;
  catalogContentHash?: string;
  id?: string;          // Milvus auto-id
  questionId: string;    // 业务 id（uuid）
  position: string;      // 岗位
  level: string;         // 难度 P4/P5/P6/P7
  category: string;      // 分类（如"系统设计"）
  question: string;      // 题干
  answer: string;        // 参考答案
  tags: string;          // 标签，逗号分隔
  createdAt: string;     // ISO 时间
}

/** Rerank 后的单条结果 */
export interface RerankedQuestion extends QuestionItem {
  score: number;         // 原始 RRF 分数
  rerankScore?: number;  // Rerank 精排分数（仅 rerank 开启时有）
}

@Injectable()
export class QuestionVectorIndexService {
  private readonly logger = new Logger(QuestionVectorIndexService.name);
  private client?: MilvusClient;

  /** v2 collection：支持混合检索 */
  protected get COLLECTION() { return tenantCollection('question_bank_v2'); }
  private readonly VECTOR_DIM = 1024;

  /** Rerank 开关（默认开启，API Key 缺失时自动关闭） */
  private rerankEnabled = false;
  private readonly initializedCollections = new Set<string>();
  private get initialized() { return this.initializedCollections.has(this.COLLECTION); }
  private set initialized(value: boolean) { if (value) this.initializedCollections.add(this.COLLECTION); }

  constructor(private config: ConfigService, private llm: LlmGatewayService) {
    const qwenKey = this.config.get<string>('qwen.apiKey');

    // Rerank 用 DashScope API Key（和 Qwen 共用同一个 key）
    if (qwenKey) {
      this.rerankEnabled = true;
    }
  }

  private getMilvusClient(): MilvusClient {
    if (!this.client) {
      const milvusUrl = this.config.get<string>('milvus.url') || 'http://localhost:19530';
      this.client = new MilvusClient({ address: milvusUrl });
    }
    return this.client;
  }

  // ===== Collection 初始化 =====

  /**
   * Lazy init：首次使用时连接 Milvus 并初始化 collection
   */
  private async ensureCollection() {
    if (this.initialized) return;
    const maxRetries = 10;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const has = await this.getMilvusClient().hasCollection({ collection_name: this.COLLECTION });
        if (!has.value) {
          await this.createV2Collection();
        } else {
          await this.getMilvusClient().loadCollection({ collection_name: this.COLLECTION });
          this.logger.log(`✅ Question bank v2 collection loaded`);
        }
        this.initialized = true;
        this.logger.log(`✅ Question bank v2 collection ready`);
        return;
      } catch (err: any) {
        this.logger.warn(
          `Question bank init attempt ${attempt + 1}/${maxRetries} failed: ${err.message}`,
        );
        if (attempt < maxRetries - 1) {
          await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
        }
      }
    }
    throw new Error(
      `Question bank init failed after ${maxRetries} retries — Milvus unavailable`,
    );
  }

  /**
   * 创建 v2 collection（dense + sparse 双向量 + BM25 Function）
   *
   * 字段：
   * - id: 主键
   * - vector: dense vector (1024d, text-embedding-v3)
   * - sparse_bm25: sparse vector (BM25 自动生成)
   * - text: 原始文本（question + answer + tags 拼接，用于 BM25 分词）
   * - questionId / position / level / category / question / answer / tags / createdAt
   */
  private async createV2Collection() {
    try {
      // 1. 创建 schema
      await this.getMilvusClient().createCollection({
        collection_name: this.COLLECTION,
        fields: [
          { name: 'id', data_type: DataType.Int64, is_primary_key: true, autoID: true },
          // dense vector（语义检索）
          { name: 'vector', data_type: DataType.FloatVector, dim: this.VECTOR_DIM },
          // sparse vector（BM25 全文检索，由 Function 自动填充）
          { name: 'sparse_bm25', data_type: DataType.SparseFloatVector },
          // 原始文本（BM25 输入，enable_analyzer 开启分词）
          {
            name: 'text',
            data_type: DataType.VarChar,
            max_length: 8000,
            enable_analyzer: true,
            analyzer_params: { type: 'chinese' }, // 中文分词（Jieba）
            enable_match: true,
          },
          // 业务字段
          { name: 'questionId', data_type: DataType.VarChar, max_length: 100 },
          { name: 'position', data_type: DataType.VarChar, max_length: 100 },
          { name: 'level', data_type: DataType.VarChar, max_length: 20 },
          { name: 'category', data_type: DataType.VarChar, max_length: 100 },
          { name: 'question', data_type: DataType.VarChar, max_length: 4000 },
          { name: 'answer', data_type: DataType.VarChar, max_length: 8000 },
          { name: 'tags', data_type: DataType.VarChar, max_length: 500 },
          { name: 'createdAt', data_type: DataType.VarChar, max_length: 50 },
        ],
        functions: [
          {
            name: 'bm25_fn',
            // v13 老代码用 function_type，新 SDK 类型只认 type
            type: FunctionType.BM25,
            input_field_names: ['text'],
            output_field_names: ['sparse_bm25'],
            params: {},
          },
        ],
      });

      // 2. 创建索引
      // dense vector 索引
      await this.getMilvusClient().createIndex({
        collection_name: this.COLLECTION,
        field_name: 'vector',
        index_type: IndexType.AUTOINDEX,
        metric_type: MetricType.COSINE,
      });
      // sparse vector 索引（BM25 用 SPARSE_INVERTED_INDEX）
      await this.getMilvusClient().createIndex({
        collection_name: this.COLLECTION,
        field_name: 'sparse_bm25',
        index_type: 'SPARSE_INVERTED_INDEX' as any,
        metric_type: 'BM25' as any,
      });

      // 3. 加载
      await this.getMilvusClient().loadCollection({ collection_name: this.COLLECTION });
      this.logger.log(`✅ Question bank v2 collection created (dense + BM25 hybrid)`);
    } catch (err: any) {
      this.logger.error(`createV2Collection failed: ${err.message}`);
      throw err;
    }
  }

  // ===== 写入 =====

  /**
   * 把题目存进知识库
   */
  async addQuestion(item: Omit<QuestionItem, 'id' | 'createdAt'>): Promise<{ questionId: string }> {
    await this.addQuestions([item]);
    return { questionId: item.questionId };
  }

  /** All embeddings must succeed before the single vector-store insertion. */
  async addQuestions(items: Array<Omit<QuestionItem, 'id' | 'createdAt'>>): Promise<{ count: number }> {
    const texts = this.validateItems(items);
    await this.ensureCollection();
    const vectors: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += 2) {
      vectors.push(...await Promise.all(texts.slice(offset, offset + 2).map(text => this.embedText(text))));
    }
    const now = new Date().toISOString();
    let insertedIds: string[] = [];
    let completeAcknowledgement = false;
    try {
      const result = await this.getMilvusClient().insert({
        collection_name: this.COLLECTION,
        timeout: 5000,
        data: items.map((item, i) => ({ ...item, vector: vectors[i], text: texts[i], createdAt: now })),
      });
      const rawIds = (result.IDs as any)?.int_id?.data;
      if (Array.isArray(rawIds) && Array.from(rawIds).every(id =>
        (typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id)))
        && /^\d+$/.test(String(id)) && BigInt(id) <= 9223372036854775807n)) {
        const canonicalIds = Array.from(rawIds, id => BigInt(id).toString());
        if (new Set(canonicalIds).size === canonicalIds.length) insertedIds = canonicalIds;
      }
      this.assertWrite(result);
      completeAcknowledgement = insertedIds.length === items.length && Number(result.insert_cnt) === items.length;
      if (!completeAcknowledgement) throw new Error('QUESTION_INSERT_INCOMPLETE');
      await this.flushConfirmed();
      return { count: items.length };
    } catch {
      let rollbackConfirmed = false;
      if (insertedIds.length) {
        try {
          this.assertWrite(await this.getMilvusClient().delete({ collection_name: this.COLLECTION, filter: `id in [${insertedIds.join(',')}]`, timeout: 5000 }));
          await this.flushConfirmed();
          const remaining = await this.getMilvusClient().query({ collection_name: this.COLLECTION,
            consistency_level: ConsistencyLevelEnum.Strong, filter: `id in [${insertedIds.join(',')}]`,
            output_fields: ['id'], limit: 1, timeout: 5000 });
          this.assertWrite(remaining);
          rollbackConfirmed = completeAcknowledgement && Array.isArray(remaining.data) && remaining.data.length === 0;
        } catch { /* Unknown persistence must never be reported as success. */ }
      }
      this.logger.warn({ event: 'question_batch_write_failed', rollbackConfirmed });
      throw new ServiceUnavailableException(rollbackConfirmed ? 'QUESTION_WRITE_ROLLED_BACK' : 'QUESTION_WRITE_UNCONFIRMED: inspect storage before retry');
    }
  }

  /** Shared admission validation: canonical writes must reject before any provider call. */
  validateItems(items: Array<Omit<QuestionItem, 'id' | 'createdAt'>>): string[] {
    if (!Array.isArray(items) || items.length < 1 || items.length > QUESTION_BATCH_LIMIT) throw new BadRequestException('QUESTION_BATCH_LIMIT');
    const ids = new Set<string>();
    for (const item of items) {
      const dto = plainToInstance(QuestionDto, { ...item, tags: typeof item.tags === 'string' && item.tags ? item.tags.split('、') : [] });
      if (validateSync(dto).length || typeof item.questionId !== 'string' || !item.questionId.trim() || ids.has(item.questionId)
        || typeof item.tags !== 'string' || Buffer.byteLength(item.tags) > 500
        || !item.position?.trim() || !item.question?.trim() || !item.answer?.trim()) throw new BadRequestException('QUESTION_INPUT_INVALID');
      ids.add(item.questionId);
    }
    const texts = items.map(it => `${it.question}\n\n${it.answer}\n\n${it.tags}`);
    if (texts.some(text => Buffer.byteLength(text, 'utf8') > 8000)) throw new BadRequestException('题目、答案与标签合计不能超过8000字节，未调用模型');
    return texts;
  }

  /** Bounded, Strong, paged snapshot; source collection is never mutated. */
  async readLegacySnapshot(): Promise<QuestionItem[]> {
    const exists = await this.getMilvusClient().hasCollection({ collection_name: this.COLLECTION });
    this.assertRpcSuccess(exists, 'snapshot collection');
    if (exists.value === false) return [];
    if (exists.value !== true) throw new ServiceUnavailableException('QUESTION_SNAPSHOT_UNCONFIRMED');
    await this.ensureCollection();
    const countRows = async () => {
      const response = await this.getMilvusClient().query({ collection_name: this.COLLECTION, filter: '',
        consistency_level: ConsistencyLevelEnum.Strong, output_fields: ['count(*)'], timeout: 5000 });
      this.assertRpcSuccess(response, 'snapshot count');
      const count = Number(response.data?.[0]?.['count(*)']);
      if (!Number.isSafeInteger(count) || count < 0 || count > 1000) throw new ServiceUnavailableException('QUESTION_SNAPSHOT_LIMIT_1000');
      return count;
    };
    const count = await countRows();
    const rows: QuestionItem[] = [];
    const primaryIds = new Set<string>();
    for (let offset = 0; offset < count; offset += 100) {
      const response = await this.getMilvusClient().query({ collection_name: this.COLLECTION, filter: '', offset, limit: Math.min(100, count - offset),
        consistency_level: ConsistencyLevelEnum.Strong, output_fields: ['id', 'questionId', 'position', 'level', 'category', 'question', 'answer', 'tags', 'createdAt'], timeout: 5000 });
      this.assertRpcSuccess(response, 'snapshot page');
      if (!Array.isArray(response.data) || response.data.length !== Math.min(100, count - offset)) throw new ServiceUnavailableException('QUESTION_SNAPSHOT_INCOMPLETE');
      for (const raw of response.data as any[]) {
        const id = String(raw.id);
        if (!/^\d+$/.test(id) || primaryIds.has(id)) throw new ServiceUnavailableException('QUESTION_SNAPSHOT_DUPLICATE_PRIMARY_ID');
        primaryIds.add(id);
        rows.push(raw as QuestionItem);
      }
    }
    if (await countRows() !== count) throw new ServiceUnavailableException('QUESTION_SNAPSHOT_CHANGED');
    return rows;
  }

  private assertWrite(result: any) {
    if (!result?.status || !['Success', '0'].includes(String(result.status.error_code)) || (result.status.code !== undefined && result.status.code !== 0)) throw new Error('QUESTION_STORAGE_FAILED');
  }

  private async flushConfirmed() {
    const deadline = Date.now() + 30000;
    let result: any;
    // Only flush is retried: Milvus can rate-limit it to one operation / 10s.
    // Never repeat insert or paid embeddings after an ambiguous outcome.
    while (Date.now() < deadline) {
      result = await this.getMilvusClient().flush({ collection_names: [this.COLLECTION], timeout: 5000 });
      if (String(result?.status?.error_code) !== 'RateLimit') { this.assertWrite(result); break; }
      await new Promise(done => setTimeout(done, Math.min(10000, Math.max(0, deadline - Date.now()))));
    }
    this.assertWrite(result);
    const segmentIDs = Object.values(result.coll_segIDs || {}).flatMap((value: any) => value.data || []);
    while (Date.now() < deadline) {
      const state = await this.getMilvusClient().getFlushState({ segmentIDs, timeout: 2000 });
      this.assertWrite(state);
      if (state.flushed) return;
      await new Promise(done => setTimeout(done, 250));
    }
    throw new Error('QUESTION_FLUSH_TIMEOUT');
  }

  // ===== 搜索 =====

  /**
   * 混合检索题目（语义 + BM25 双路召回 → RRF 合并 → 可选 Rerank 精排）
   *
   * @param query 搜索 query
   * @param options 过滤条件 + limit + 是否开启 rerank
   */
  async search(
    query: string,
    options: {
      position?: string;
      level?: string;
      category?: string;
      limit?: number;
      rerank?: boolean; // 默认 true
    } = {},
  ): Promise<Array<RerankedQuestion>> {
    await this.ensureCollection();
    try {
      const { position, level, category, limit = 5, rerank = true } = options;

      // 拼 filter（user-supplied 值必须 escape，防止 Milvus 表达式注入）
      const filters: string[] = [];
      if (position) filters.push(`position == "${escapeMilvusString(position)}"`);
      if (level) filters.push(`level == "${escapeMilvusString(level)}"`);
      if (category) filters.push(`category == "${escapeMilvusString(category)}"`);
      const filter = filters.length > 0 ? filters.join(' and ') : undefined;

      // 双路召回
      const vector = await this.embedText(query);
      const outputFields = [
        'questionId', 'position', 'level', 'category',
        'question', 'answer', 'tags', 'createdAt',
      ];

      // 混合检索：dense + BM25 → RRF
      const hybridResult = await this.getMilvusClient().hybridSearch({
        collection_name: this.COLLECTION,
        data: [
          // 语义路：dense vector
          {
            data: [vector],
            anns_field: 'vector',
            params: { nprobe: 10 },
          },
          // 关键词路：BM25（传原始文本，Milvus 自动转 sparse vector）
          // 新 SDK VectorTypes 不含 string，用 as any 绕类型（运行时 OK）
          {
            data: [query] as any,
            anns_field: 'sparse_bm25',
          },
        ],
        rerank: {
          strategy: 'rrf',
          params: { k: 60 },
        },
        limit,
        filter,
        output_fields: outputFields,
      });

      this.assertRpcSuccess(hybridResult, 'hybrid search');
      let results: Array<RerankedQuestion> = (hybridResult.results || []).map((r: any) => ({
        id: String(r.id),
        questionId: r.questionId,
        position: r.position,
        level: r.level,
        category: r.category,
        question: r.question,
        answer: r.answer,
        tags: r.tags,
        createdAt: r.createdAt,
        score: r.score,
      }));

      // Some Milvus deployments delay BM25 function materialization after an
      // insert. A dense-only fallback keeps newly imported questions searchable
      // instead of incorrectly returning an empty result set.
      if (results.length === 0) {
        const denseResult = await this.getMilvusClient().search({
          collection_name: this.COLLECTION,
          vector,
          anns_field: 'vector',
          limit,
          filter,
          output_fields: outputFields,
        } as any);
        this.assertRpcSuccess(denseResult, 'dense search');
        results = ((denseResult.results || []) as any[]).map((r: any) => ({
          id: String(r.id),
          questionId: r.questionId,
          position: r.position,
          level: r.level,
          category: r.category,
          question: r.question,
          answer: r.answer,
          tags: r.tags,
          createdAt: r.createdAt,
          score: r.score,
        }));
      }

      // Rerank 精排
      if (rerank && this.rerankEnabled && results.length > 0) {
        return await this.rerankResults(query, results);
      }

      return results;
    } catch (err: any) {
      this.logger.error(`Question search failed: ${err.message}`);
      throw err;
    }
  }

  // ===== Rerank =====

  /**
   * 通义 gte-rerank-v2 精排
   *
   * API: POST https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank
   * 模型: gte-rerank-v2
   */
  private async rerankResults(
    query: string,
    results: Array<RerankedQuestion>,
  ): Promise<Array<RerankedQuestion>> {
    try {
      const documents = results.map((r) =>
        `【${r.category}·${r.level}】${r.question}\n${r.answer}\n标签: ${r.tags}`,
      );

      const rankings = await this.llm.rerank(query, documents);

      // 按 rerank 分数重排
      const reranked = rankings
        .sort((a, b) => b.relevance_score - a.relevance_score)
        .map((r) => ({
          ...results[r.index],
          rerankScore: r.relevance_score,
        }));

      this.logger.debug(
        `Rerank: top1="${reranked[0]?.questionId}" score=${reranked[0]?.rerankScore?.toFixed(4)}`,
      );
      return reranked;
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      this.logger.warn({ event: 'question_rerank_failed', status: err?.status });
      return results.map(result => ({ ...result, rerankUnavailable: true }));
    }
  }

  async rerankCurrent(query: string, rows: RerankedQuestion[]): Promise<RerankedQuestion[]> {
    return this.rerankEnabled && rows.length ? this.rerankResults(query, rows) : rows;
  }

  // ===== 列表 / 删除 =====

  /**
   * 列出所有题目（按 position 过滤）
   */
  /** Initial presentation reads stored rows only. It must not call embedding or
   * reranking before the candidate has even seen a question. Selection is bounded
   * category/level matching, not a semantic retrieval quality claim. */
  async selectInitial(position: string, level: string, category: string): Promise<QuestionItem[]> {
    await this.ensureCollection();
    const result = await this.getMilvusClient().query({
      collection_name: this.COLLECTION,
      consistency_level: ConsistencyLevelEnum.Strong,
      filter: `category == "${escapeMilvusString(category)}" and level == "${escapeMilvusString(level)}"`,
      output_fields: ['questionId', 'position', 'level', 'category', 'question', 'tags', 'createdAt'],
      limit: 100,
    });
    this.assertRpcSuccess(result, 'initial-selection');
    if (!Array.isArray(result.data)) throw new Error('Question selection response is not confirmed');
    return result.data
      .filter((row: any) => row.category === category && row.level === level
        && typeof row.questionId === 'string' && row.questionId.length > 0
        && typeof row.question === 'string' && row.question.trim().length > 0)
      .sort((a: any, b: any) => Number(b.position === position) - Number(a.position === position)
        || String(a.questionId).localeCompare(String(b.questionId)))
      .slice(0, 5)
      .map((row: any) => ({ ...row, answer: '' }));
  }

  async list(position?: string, limit = 20): Promise<QuestionItem[]> {
    await this.ensureCollection();
    try {
      const filter = position ? `position == "${escapeMilvusString(position)}"` : undefined;
      const result = await this.getMilvusClient().query({
        collection_name: this.COLLECTION,
        consistency_level: ConsistencyLevelEnum.Strong,
        filter,
        output_fields: ['questionId', 'position', 'level', 'category', 'question', 'answer', 'tags', 'createdAt'],
        limit,
      });
      this.assertRpcSuccess(result, 'list');
      return ((result.data as any) || []).map((r: any) => ({
        id: String(r.id),
        questionId: r.questionId,
        position: r.position,
        level: r.level,
        category: r.category,
        question: r.question,
        answer: r.answer,
        tags: r.tags,
        createdAt: r.createdAt,
      }));
    } catch (err: any) {
      this.logger.error(`Question list failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * 按 questionId 删除
   */
  async deleteQuestion(questionId: string): Promise<{ deleted: boolean }> {
    await this.ensureCollection();
    try {
      const result = await this.getMilvusClient().delete({
        collection_name: this.COLLECTION,
        filter: `questionId == "${escapeMilvusString(questionId)}"`,
      });
      this.assertRpcSuccess(result, 'delete');
      const remaining = await this.getMilvusClient().query({ collection_name: this.COLLECTION, consistency_level: ConsistencyLevelEnum.Strong,
        filter: `questionId == "${escapeMilvusString(questionId)}"`, output_fields: ['questionId'], limit: 1 });
      this.assertRpcSuccess(remaining, 'delete verification');
      if (!Array.isArray(remaining.data) || remaining.data.length > 0) return { deleted: false };
      return { deleted: true };
    } catch (err: any) {
      this.logger.error(`deleteQuestion failed: ${err.message}`);
      return { deleted: false };
    }
  }

  // ===== 内部工具 =====

  private assertRpcSuccess(result: any, operation: string) {
    const code = result?.status?.error_code ?? result?.error_code;
    if ((code !== 0 && code !== '0' && code !== 'Success') || Number(result?.status?.code ?? 0) !== 0) throw new ServiceUnavailableException(`题库${operation}未确认成功`);
  }

  private async embedText(text: string): Promise<number[]> {
    return this.llm.embedText(text);
  }

  /**
   * LLM 从文本中提取结构化面试题
   * 通过统一网关调用 Qwen chat.completions
   */
  async extractQuestionsFromText(
    text: string,
    position: string,
    level: string = 'P5',
    category: string = '通用',
  ): Promise<Array<Omit<QuestionItem, 'id' | 'createdAt'>>> {
    const prompt = `你是一位资深的面试题库整理员。请从以下【面试题文本】中提取所有结构化面试题。

【岗位参考】${position}（难度参考 ${level}）

【输出要求】严格 JSON 数组，字段：
[
  {
    "question": "完整的题干（保留原始表述）",
    "answer": "参考答案（如果文本里没有，写'参见 XX 文档 / 无标准答案'）",
    "tags": ["技术标签1", "技术标签2"]
  }
]

【注意事项】
1. 一道题一个对象，多道题用逗号分隔
2. 题干必须从原文摘，不要改写
3. 标签用 2-4 个关键词（如"Redis" "限流" "分布式"）
4. 对技术文档：可基于原文的关键概念生成 1-5 道面试题，答案必须由原文事实支撑
5. 跳过纯标题 / 目录 / 版权信息
6. 只有文本既无明确题目也无可用于出题的技术内容时才返回空数组 []

【面试题文本】
${text.slice(0, 6000)}
`;
    try {
      const res = await this.llm.chat({
        messages: [
          { role: 'system', content: '你是一个专业的面试题整理 AI，只输出 JSON。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.1,
        maxTokens: 4096,
      });
      const content = res.content || '{}';
      let parsed: any = {};
      try {
        parsed = JSON.parse(content);
      } catch {
        const m = content.match(/\[[\s\S]*\]/);
        if (m) parsed = JSON.parse(m[0]);
      }
      const items: any[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.questions)
          ? parsed.questions
          : Array.isArray(parsed.items)
            ? parsed.items
            : [];
      return items.slice(0, QUESTION_BATCH_LIMIT)
        .filter((it) => it?.question && it?.answer)
        .map((it, idx) => ({
          questionId: `q-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          position,
          level,
          category,
          question: String(it.question).slice(0, 1000),
          answer: String(it.answer).slice(0, 2000),
          tags: (Array.isArray(it.tags) ? it.tags.filter((tag: unknown) => typeof tag === 'string' && Buffer.byteLength(tag) <= 40).slice(0, 10) : []).join('、'),
        }));
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      this.logger.error(`LLM extract questions failed: ${err.message}`);
      return [];
    }
  }

  /**
   * 从文件/URL 导入题目（先解析文本，再 LLM 提取）
   */
  async importQuestions(args: {
    text: string;
    position: string;
    level?: string;
    category?: string;
    source: string;
  }): Promise<{ count: number; questionIds: string[] }> {
    const extracted = await this.extractQuestionsFromText(
      args.text,
      args.position,
      args.level,
      args.category,
    );
    if (extracted.length === 0) {
      return { count: 0, questionIds: [] };
    }
    await this.addQuestions(extracted);
    this.logger.log(`✅ Imported ${extracted.length} questions from ${args.source}`);
    return {
      count: extracted.length,
      questionIds: extracted.map((q) => q.questionId),
    };
  }
}

/** Separate namespace: old source remains untouched during and after adoption. */
@Injectable()
export class QuestionCatalogIndexService extends QuestionVectorIndexService {
  protected get COLLECTION() { return tenantCollection('question_catalog_v1'); }
}
