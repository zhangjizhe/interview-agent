import { tenantContext } from '../modules/organizations/tenant-context';
import { HttpStatus } from '@nestjs/common';
import { UsageService } from '../modules/llm/usage/usage.service';

describe('UsageService', () => {
  const now = new Date('2026-12-15T03:00:00.000Z');
  const periodStart = new Date('2026-12-01T00:00:00.000Z');
  const prisma = {
    organization: { findUniqueOrThrow: jest.fn(async () => ({ plan: { monthlyInterviews: 2 } })) },
    usageLedger: { aggregate: jest.fn(), upsert: jest.fn(), findMany: jest.fn() },
    sessionCost: { findMany: jest.fn() },
    evaluationRun: { findMany: jest.fn() },
  };
  const config = { get: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    config.get.mockReturnValue(undefined);
    prisma.usageLedger.aggregate.mockResolvedValue({ _sum: { units: 0 } });
    prisma.usageLedger.findMany.mockResolvedValue([]);
    prisma.sessionCost.findMany.mockResolvedValue([]);
    prisma.evaluationRun.findMany.mockResolvedValue([]);
  });

  function service() {
    return new UsageService(prisma as any, config as any, {} as any);
  }

  it('records each interview start once', async () => {
    await service().recordInterviewStart('user-a', 'interview-a');
    await service().recordInterviewStart('user-a', 'interview-a');
    expect(prisma.usageLedger.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.usageLedger.upsert).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { interviewId_type: { interviewId: 'interview-a', type: 'INTERVIEW_START' } },
    }));
  });

  it('rejects an exhausted monthly interview quota server-side', async () => {
    config.get.mockReturnValue('2');
    prisma.usageLedger.aggregate.mockResolvedValueOnce({ _sum: { units: 2 } });
    await expect(tenantContext.run({ organizationId: 'org-a', userId: 'user-a' }, () => service().assertInterviewAllowed('user-a'))).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: expect.objectContaining({ code: 'QUOTA_EXCEEDED', remaining: 0, unit: 'interview_start', resetTimezone: 'Asia/Shanghai' }),
    });
    expect(prisma.usageLedger.aggregate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-a', userId: 'user-a', type: 'INTERVIEW_START' }),
    }));
  });

  it('refuses another user id before reading usage', async () => {
    await expect(tenantContext.run({ organizationId: 'org-a', userId: 'user-a' }, () => service().summary('user-b', now))).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    expect(prisma.usageLedger.findMany).not.toHaveBeenCalled();
  });

  it('returns only the caller aggregate and keeps unknown cost unset', async () => {
    prisma.usageLedger.aggregate.mockResolvedValue({ _sum: { units: 1 } });
    prisma.usageLedger.findMany.mockResolvedValue([
      { id: 'other', userId: 'user-b', organizationId: 'org-a', type: 'INTERVIEW_START', units: 5, createdAt: now, periodStart, interviewId: 'other', metadata: { prompt: 'secret prompt' } },
      { id: 'own', userId: 'user-a', organizationId: 'org-a', type: 'INTERVIEW_START', units: 1, createdAt: now, periodStart, interviewId: 'own', metadata: null },
      { id: 'chat', userId: 'user-a', organizationId: 'org-a', type: 'LLM_CALL', units: 1, createdAt: now, periodStart, interviewId: 'own', metadata: null },
    ]);
    prisma.sessionCost.findMany.mockResolvedValue([{
      interviewId: 'own', llmCalls: 1, totalTokens: 12, estimatedCostCny: 0, costStatus: 'unavailable', startedAt: now,
      interview: { userId: 'user-a', organizationId: 'org-a' },
    }]);
    const summary = await tenantContext.run({ organizationId: 'org-a', userId: 'user-a' }, () => service().summary('user-a', now));
    expect(prisma.usageLedger.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-a', organizationId: 'org-a' }),
    }));
    expect(summary).toMatchObject({
      scope: 'USER',
      quotaScope: 'USER',
      interview_count: 1,
      interviewsRemaining: 1,
      estimated_cost: null,
      estimated_cost_status: 'unknown',
      resetTimezone: 'Asia/Shanghai',
    });
    expect(JSON.stringify(summary)).not.toContain('secret prompt');
    expect(summary.estimated_cost).not.toBe(0);
  });
});
