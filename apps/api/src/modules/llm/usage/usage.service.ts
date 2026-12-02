import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UsageLedgerType } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { requireTenant } from '../../organizations/tenant-context';
import { QuotaExceededException, QuotaService } from './quota.service';
import { readUserInterviewLimit, usageReadWindow } from './usage-period';
import { buildUsageSummary, type UsageEvaluationRow, type UsageLedgerRow, type UsageSessionRow } from './usage-summary';

@Injectable()
export class UsageService {
  constructor(private prisma: PrismaService, private config: ConfigService, private quota: QuotaService) {}

  createInterview(data: Prisma.InterviewUncheckedCreateInput) {
    return this.quota.createInterview(data);
  }

  async cancelFailedInterview(interviewId: string) {
    await this.prisma.$transaction(async tx => {
      await tx.usageLedger.deleteMany({ where: { interviewId, type: 'INTERVIEW_START' } });
      await tx.interview.delete({ where: { id: interviewId } });
    });
  }

  async assertInterviewAllowed(userId: string): Promise<void> {
    const scope = requireTenant();
    if (!scope.userId || scope.userId !== userId) throw new ForbiddenException('只能为自己开始练习');
    const limit = this.userInterviewLimit();
    if (limit === null) return;
    const period = usageReadWindow(new Date()).month;
    const used = await this.prisma.usageLedger.aggregate({
      where: { organizationId: scope.organizationId, userId: scope.userId, periodStart: period.periodStart, type: UsageLedgerType.INTERVIEW_START },
      _sum: { units: true },
    });
    if ((used._sum.units || 0) >= limit) {
      throw new QuotaExceededException({ remaining: 0, resetsAt: period.resetsAt.toISOString(), unit: 'interview_start' });
    }
  }

  async recordInterviewStart(userId: string, interviewId: string): Promise<void> {
    await this.prisma.usageLedger.upsert({
      where: { interviewId_type: { interviewId, type: UsageLedgerType.INTERVIEW_START } },
      create: { userId, interviewId, periodStart: usageReadWindow(new Date()).month.periodStart, type: UsageLedgerType.INTERVIEW_START },
      update: {},
    });
  }

  async summary(requestedUserId: string, now = new Date()) {
    const scope = requireTenant();
    if (!scope.userId || requestedUserId !== scope.userId) throw new ForbiddenException('只能查看自己的使用量');
    const userId = scope.userId;
    const organizationId = scope.organizationId;
    const window = usageReadWindow(now);
    const organization = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, include: { plan: true } });
    const [ledger, sessions, evaluations, orgUsed] = await Promise.all([
      this.prisma.usageLedger.findMany({
        where: {
          organizationId,
          userId,
          OR: [
            { periodStart: window.month.periodStart },
            { createdAt: { gte: window.start, lt: window.end } },
          ],
        },
        select: { id: true, userId: true, organizationId: true, type: true, units: true, createdAt: true, periodStart: true, interviewId: true, metadata: true },
      }),
      this.prisma.sessionCost.findMany({
        where: {
          organizationId,
          startedAt: { gte: window.start, lt: window.end },
          interview: { userId, organizationId },
        },
        select: {
          interviewId: true, llmCalls: true, totalTokens: true, estimatedCostCny: true, costStatus: true, startedAt: true,
          interview: { select: { userId: true, organizationId: true } },
        },
      }),
      this.prisma.evaluationRun.findMany({
        where: {
          organizationId,
          createdAt: { gte: window.start, lt: window.end },
          interview: { userId, organizationId },
        },
        select: { status: true, createdAt: true, interview: { select: { userId: true, organizationId: true } } },
      }),
      this.prisma.usageLedger.aggregate({
        where: { organizationId, periodStart: window.month.periodStart, type: UsageLedgerType.INTERVIEW_START },
        _sum: { units: true },
      }),
    ]);
    const ledgerRows: UsageLedgerRow[] = ledger.map(row => ({
      id: row.id,
      userId: row.userId,
      organizationId: row.organizationId,
      type: row.type,
      units: row.units,
      createdAt: row.createdAt,
      periodStart: row.periodStart,
      interviewId: row.interviewId,
      metadata: row.metadata,
    }));
    const sessionRows: UsageSessionRow[] = sessions.map(row => ({
      interviewId: row.interviewId,
      userId: row.interview.userId,
      organizationId: row.interview.organizationId,
      llmCalls: row.llmCalls,
      totalTokens: row.totalTokens,
      estimatedCostCny: row.estimatedCostCny,
      costStatus: row.costStatus,
      startedAt: row.startedAt,
    }));
    const evaluationRows: UsageEvaluationRow[] = evaluations.map(row => ({
      userId: row.interview.userId,
      organizationId: row.interview.organizationId,
      status: row.status,
      createdAt: row.createdAt,
    }));
    return buildUsageSummary({
      now,
      userId,
      organizationId,
      orgInterviewLimit: organization.plan.monthlyInterviews,
      orgInterviewUnits: orgUsed._sum.units || 0,
      userInterviewLimit: this.userInterviewLimit(),
      ledger: ledgerRows,
      sessions: sessionRows,
      evaluations: evaluationRows,
    });
  }

  private userInterviewLimit(): number | null {
    return readUserInterviewLimit(this.config.get<string>('quota.monthlyInterviewLimit') || process.env.QUOTA_MONTHLY_INTERVIEW_LIMIT);
  }
}
