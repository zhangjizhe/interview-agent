import { MetricsService } from '../../metrics/metrics.service';
import { BadRequestException, HttpException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Plan, Prisma, UsageLedgerType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { requireTenant, type QuotaFailure } from '../../organizations/tenant-context';
import type { ChatParams } from '../providers/types';
import type { AnswerCacheLimits } from '../cache/answer-cache.fingerprint';
import { formatShanghaiReset, readUserInterviewLimit, utcMonthPeriod, USAGE_RESET_TIMEZONE } from './usage-period';

export class QuotaExceededException extends HttpException {
  constructor(details?: { remaining?: number; resetsAt?: string; unit?: 'interview_start' | 'llm_call'; message?: string }) {
    const period = utcMonthPeriod(new Date());
    const resetsAt = details?.resetsAt ?? period.resetsAt.toISOString();
    const resetTimeLabel = formatShanghaiReset(new Date(resetsAt));
    const remaining = details?.remaining ?? 0;
    const unit = details?.unit ?? 'llm_call';
    const message = details?.message ?? (unit === 'interview_start'
      ? `本月练习额度已用完，剩余 ${remaining} 场。重置时间 ${resetTimeLabel}。`
      : `本月模型调用额度已用完。重置时间 ${resetTimeLabel}。`);
    super({ code: 'QUOTA_EXCEEDED', message, remaining, resetsAt, resetTimezone: USAGE_RESET_TIMEZONE, resetTimeLabel, unit }, 429);
  }
}

@Injectable()
export class QuotaService {
  private readonly logger = new Logger(QuotaService.name);
  constructor(private prisma: PrismaService, private config: ConfigService, @Optional() private metrics?: MetricsService) {}

  private userInterviewLimit() {
    return readUserInterviewLimit(this.config.get<string>('quota.monthlyInterviewLimit') || process.env.QUOTA_MONTHLY_INTERVIEW_LIMIT);
  }

  /** 组织行锁串行化检查与记账；事务内不调用外部服务。失败调用也占用已提交的次数。 */
  private async consume<T>(type: UsageLedgerType, create: (tx: Prisma.TransactionClient, plan: Plan, receiptId: string) => Promise<{ result: T; interviewId?: string; metadata?: Prisma.InputJsonValue }>): Promise<T> {
    const scope = requireTenant();
    const { organizationId, userId } = scope;
    if (scope.quotaFailure) throw new HttpException(publicQuotaBody(scope.quotaFailure), scope.quotaFailure.status);
    if (!userId) throw new ServiceUnavailableException('Quota identity required');
    const period = utcMonthPeriod(new Date());
    const periodStart = period.periodStart;
    const receiptId = randomUUID();
    try {
      const accepted = await this.prisma.$transaction(async tx => {
        const organization = await tx.organization.update({ where: { id: organizationId }, data: { quotaRevision: { increment: 1 } }, include: { plan: true } });
        const plan = organization.plan;
        const limit = type === 'LLM_CALL' ? plan.monthlyLlmCalls : plan.monthlyInterviews;
        const used = (await tx.usageLedger.aggregate({ where: { organizationId, periodStart, type }, _sum: { units: true } }))._sum.units || 0;
        if (used >= limit) throw new QuotaExceededException({ remaining: 0, resetsAt: period.resetsAt.toISOString(), unit: type === 'INTERVIEW_START' ? 'interview_start' : 'llm_call' });
        if (type === 'INTERVIEW_START') {
          const userLimit = this.userInterviewLimit();
          if (userLimit !== null) {
            const userUsed = (await tx.usageLedger.aggregate({ where: { organizationId, userId, periodStart, type }, _sum: { units: true } }))._sum.units || 0;
            if (userUsed >= userLimit) throw new QuotaExceededException({ remaining: 0, resetsAt: period.resetsAt.toISOString(), unit: 'interview_start' });
          }
        }
        const { result, interviewId, metadata } = await create(tx, plan, receiptId);
        await tx.usageLedger.create({ data: { id: receiptId, userId, organizationId, interviewId, type, periodStart, units: 1, ...(metadata ? { metadata } : {}) } });
        return { result, warning: used < limit * 0.9 && used + 1 >= limit * 0.9 };
      }, { maxWait: 5000, timeout: 10000 });
      if (accepted.warning) this.logger.warn({ event: 'quota_warning', organizationId, type, periodStart: periodStart.toISOString(), threshold: 0.9 });
      return accepted.result;
    } catch (error) {
      if (isStartIdempotencyConflict(error)) throw error;
      const failure = toQuotaFailure(error);
      if (failure.code === 'QUOTA_EXCEEDED') this.metrics?.reject('quota');
      scope.quotaFailure = failure;
      throw new HttpException(publicQuotaBody(failure), failure.status);
    }
  }

  async reserveLlm(params: ChatParams): Promise<ChatParams> {
    return this.consume('LLM_CALL', async (_tx, plan) => {
      const size = Buffer.byteLength(JSON.stringify({ messages: params.messages, tools: params.tools }), 'utf8');
      if (size > plan.maxInputBytes) throw new BadRequestException({ code: 'AI_INPUT_TOO_LARGE', message: '输入超过套餐单次大小限制。' });
      const requested = params.maxTokens ?? plan.maxOutputTokens;
      if (!Number.isInteger(requested) || requested < 1) throw new BadRequestException('maxTokens must be a positive integer');
      return { result: { ...params, maxTokens: Math.min(requested, plan.maxOutputTokens) } };
    });
  }

  async reserveAuxiliary(task: 'embedding' | 'rerank', model: string, inputBytes: number) {
    return this.consume('LLM_CALL', async (_tx, plan, receiptId) => {
      if (!Number.isInteger(inputBytes) || inputBytes < 1 || inputBytes > plan.maxInputBytes) {
        throw new BadRequestException('辅助模型输入超过套餐单次大小限制');
      }
      return { result: receiptId, metadata: { task, provider: 'qwen', model, state: 'RESERVED', inputBytes, estimatedCostCny: null } };
    });
  }

  async settleAuxiliary(receiptId: string, metadata: Prisma.InputJsonValue) {
    const { organizationId, userId } = requireTenant();
    const updated = await this.prisma.usageLedger.updateMany({ where: { id: receiptId, organizationId, userId, type: 'LLM_CALL' }, data: { metadata } });
    if (updated.count !== 1) throw new ServiceUnavailableException('辅助模型费用记录无法确认');
  }

  /** Read current constraints without consuming a model call. Cache misses still
   * go through the atomic reservation and input validation above. */
  async getAnswerCacheLimits(): Promise<AnswerCacheLimits> {
    const scope = requireTenant();
    if (!scope.userId || scope.quotaFailure) throw new ServiceUnavailableException('Cache policy unavailable');
    const organization = await this.prisma.organization.findUnique({
      where: { id: scope.organizationId },
      select: { plan: { select: { id: true, maxInputBytes: true, maxOutputTokens: true, monthlyLlmCalls: true } } },
    });
    if (!organization?.plan) throw new ServiceUnavailableException('Cache policy unavailable');
    const { id: planId, ...limits } = organization.plan;
    return { planId, ...limits };
  }

  async createInterview(data: Prisma.InterviewUncheckedCreateInput) {
    const { userId } = requireTenant();
    if (data.userId !== userId) throw new BadRequestException('Invalid interview owner');
    return this.consume('INTERVIEW_START', async tx => {
      const interview = await tx.interview.create({ data });
      return { result: interview, interviewId: interview.id };
    });
  }
}

/** Same practice-start key lost the insert race. The transaction rolled back, so quota was not charged. */
export function isStartIdempotencyConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; meta?: { target?: unknown } };
  if (candidate.code !== 'P2002') return false;
  const target = candidate.meta?.target;
  const text = Array.isArray(target) ? target.join(',') : String(target ?? '');
  return text.includes('startIdempotencyKey');
}

export function publicQuotaBody(failure: QuotaFailure) {
  const { status, ...body } = failure;
  return body;
}

export function toQuotaFailure(error: unknown): QuotaFailure {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    const body = typeof response === 'object' && response ? response as Record<string, unknown> : {};
    const message = typeof body.message === 'string' ? body.message : typeof response === 'string' ? response : error.message;
    const failure: QuotaFailure = {
      status: error.getStatus(),
      code: typeof body.code === 'string' ? body.code : 'QUOTA_UNAVAILABLE',
      message,
    };
    if (typeof body.remaining === 'number') failure.remaining = body.remaining;
    if (typeof body.resetsAt === 'string') failure.resetsAt = body.resetsAt;
    if (body.resetTimezone === 'Asia/Shanghai') failure.resetTimezone = 'Asia/Shanghai';
    if (typeof body.resetTimeLabel === 'string') failure.resetTimeLabel = body.resetTimeLabel;
    if (body.unit === 'interview_start' || body.unit === 'llm_call') failure.unit = body.unit;
    return failure;
  }
  return { status: 503, code: 'QUOTA_UNAVAILABLE', message: '额度服务暂不可用，请稍后重试。' };
}
