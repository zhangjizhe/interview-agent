import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { tenantContext } from '../organizations/tenant-context';

export type PlanTier = 'FREE' | 'PRO' | 'ENTERPRISE';

const PLAN_ENTITLEMENTS: Record<PlanTier, { maxConcurrentSessions: number; maxTeamRoles: number; monthlyGrantCny: number; label: string }> = {
  FREE: { maxConcurrentSessions: 2, maxTeamRoles: 3, monthlyGrantCny: 10, label: 'Free 体验版' },
  PRO: { maxConcurrentSessions: 20, maxTeamRoles: 10, monthlyGrantCny: 200, label: 'Pro 商用版' },
  ENTERPRISE: { maxConcurrentSessions: 200, maxTeamRoles: 25, monthlyGrantCny: 2000, label: 'Enterprise 企业版' },
};

const roundCny = (n: number) => Math.round(n * 10000) / 10000;

@Injectable()
export class CreditsService {
  constructor(private readonly prisma: PrismaService) {}

  private resolveOrgId(orgId?: string) {
    return orgId || tenantContext.getStore()?.organizationId || 'default-organization';
  }

  async getOrCreateAccount(orgId?: string) {
    const organizationId = this.resolveOrgId(orgId);
    const existing = await this.prisma.tenantCreditAccount.findUnique({ where: { organizationId } });
    if (existing) return existing;
    return this.prisma.tenantCreditAccount.create({
      data: {
        organizationId,
        planTier: 'FREE',
        balanceCny: 10.0,
        reservedCny: 0.0,
        monthlyGrantCny: 10.0,
        totalSpentCny: 0.0,
      },
    });
  }

  async getAccountSummary(orgId?: string) {
    const organizationId = this.resolveOrgId(orgId);
    const account = await this.getOrCreateAccount(organizationId);
    const ledgers = await this.prisma.tenantCreditLedger.findMany({
      where: { organizationId, accountId: account.id },
      orderBy: { createdAt: 'desc' },
      take: 15,
    });

    const settledCount = ledgers.filter((l) => l.type === 'SETTLE').length;
    const avgCostPerSessionCny = settledCount > 0 ? roundCny(account.totalSpentCny / settledCount) : 0.0703;
    const estimatedRemainingSessions = avgCostPerSessionCny > 0 ? Math.floor(account.balanceCny / avgCostPerSessionCny) : 0;

    return {
      account: {
        id: account.id,
        organizationId: account.organizationId,
        planTier: account.planTier as PlanTier,
        balanceCny: roundCny(account.balanceCny),
        reservedCny: roundCny(account.reservedCny),
        monthlyGrantCny: roundCny(account.monthlyGrantCny),
        totalSpentCny: roundCny(account.totalSpentCny),
        updatedAt: account.updatedAt,
      },
      entitlements: PLAN_ENTITLEMENTS[account.planTier as PlanTier] || PLAN_ENTITLEMENTS.FREE,
      unitEconomics: {
        avgCostPerSessionCny,
        estimatedRemainingSessions,
        settledSessionsSampled: settledCount,
      },
      recentLedgers: ledgers.map((l) => ({
        id: l.id,
        type: l.type,
        amountCny: roundCny(l.amountCny),
        balanceAfterCny: roundCny(l.balanceAfterCny),
        referenceType: l.referenceType,
        referenceId: l.referenceId,
        note: l.note,
        createdAt: l.createdAt,
      })),
    };
  }

  async grantCredits(
    params: { amountCny: number; planTier?: PlanTier; note?: string; idempotencyKey?: string },
    orgId?: string,
  ) {
    const organizationId = this.resolveOrgId(orgId);
    const amountCny = Number(params.amountCny);
    if (!Number.isFinite(amountCny) || amountCny <= 0 || amountCny > 100000) {
      throw new BadRequestException('发放额度须在 0 到 100000 CNY 之间');
    }
    if (params.planTier && !['FREE', 'PRO', 'ENTERPRISE'].includes(params.planTier)) {
      throw new BadRequestException('套餐档位仅支持 FREE / PRO / ENTERPRISE');
    }

    return this.prisma.$transaction(async (tx) => {
      if (params.idempotencyKey) {
        const dup = await tx.tenantCreditLedger.findFirst({
          where: { organizationId, idempotencyKey: params.idempotencyKey },
        });
        if (dup) {
          const acc = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: dup.accountId } });
          return { account: acc, ledger: dup, reused: true };
        }
      }

      let account = await tx.tenantCreditAccount.findUnique({ where: { organizationId } });
      if (!account) {
        account = await tx.tenantCreditAccount.create({
          data: { organizationId, planTier: 'FREE', balanceCny: 10.0, reservedCny: 0.0, monthlyGrantCny: 10.0, totalSpentCny: 0.0 },
        });
      }

      const nextTier = (params.planTier || account.planTier) as PlanTier;
      await tx.tenantCreditAccount.updateMany({
        where: { id: account.id, organizationId },
        data: {
          planTier: nextTier,
          balanceCny: { increment: roundCny(amountCny) },
          monthlyGrantCny: PLAN_ENTITLEMENTS[nextTier].monthlyGrantCny,
        },
      });
      const updated = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: account.id } });
      const ledger = await tx.tenantCreditLedger.create({
        data: {
          organizationId,
          accountId: account.id,
          type: 'GRANT',
          amountCny: roundCny(amountCny),
          balanceAfterCny: roundCny(updated.balanceCny),
          referenceType: 'admin-grant',
          referenceId: nextTier,
          idempotencyKey: params.idempotencyKey || null,
          note: params.note?.slice(0, 200) || `发放额度 ¥${roundCny(amountCny)} (${nextTier})`,
        },
      });
      return { account: updated, ledger, reused: false };
    });
  }

  async reserveCredits(
    params: { amountCny: number; referenceType: string; referenceId: string; idempotencyKey: string },
    orgId?: string,
  ) {
    const organizationId = this.resolveOrgId(orgId);
    const amountCny = roundCny(Number(params.amountCny));
    if (!Number.isFinite(amountCny) || amountCny <= 0) {
      throw new BadRequestException('预扣额度必须大于 0');
    }

    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.tenantCreditLedger.findFirst({
        where: { organizationId, idempotencyKey: params.idempotencyKey },
      });
      if (dup) {
        const acc = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: dup.accountId } });
        return { account: acc, ledger: dup, reused: true };
      }

      let account = await tx.tenantCreditAccount.findUnique({ where: { organizationId } });
      if (!account) {
        account = await tx.tenantCreditAccount.create({
          data: { organizationId, planTier: 'FREE', balanceCny: 10.0, reservedCny: 0.0, monthlyGrantCny: 10.0, totalSpentCny: 0.0 },
        });
      }

      // P0 并发安全：单条原子条件 UPDATE ... WHERE balanceCny >= amountCny，PostgreSQL 行级排他锁杜绝并发超扣
      const guard = await tx.tenantCreditAccount.updateMany({
        where: {
          id: account.id,
          organizationId,
          balanceCny: { gte: amountCny },
        },
        data: {
          balanceCny: { decrement: amountCny },
          reservedCny: { increment: amountCny },
        },
      });
      if (guard.count !== 1) {
        const latest = await tx.tenantCreditAccount.findUnique({ where: { id: account.id } });
        throw new ConflictException(`租户可用额度不足（当前 ¥${roundCny(latest?.balanceCny ?? 0)}，需预扣 ¥${amountCny}）`);
      }

      const updated = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: account.id } });
      const ledger = await tx.tenantCreditLedger.create({
        data: {
          organizationId,
          accountId: account.id,
          type: 'RESERVE',
          amountCny: -amountCny,
          balanceAfterCny: roundCny(updated.balanceCny),
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          idempotencyKey: params.idempotencyKey,
          note: `预扣额度 ¥${amountCny}`,
        },
      });
      return { account: updated, ledger, reused: false };
    });
  }

  async settleCredits(
    params: { reservedCny: number; actualCny: number; referenceType: string; referenceId: string; idempotencyKey: string },
    orgId?: string,
  ) {
    const organizationId = this.resolveOrgId(orgId);
    const reservedCny = roundCny(Math.max(0, Number(params.reservedCny)));
    const actualCny = roundCny(Math.max(0, Number(params.actualCny)));

    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.tenantCreditLedger.findFirst({
        where: { organizationId, idempotencyKey: params.idempotencyKey },
      });
      if (dup) {
        const acc = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: dup.accountId } });
        return { account: acc, ledger: dup, reused: true };
      }

      const account = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { organizationId } });
      const refundDiff = roundCny(reservedCny - actualCny);
      const releaseReserved = roundCny(Math.min(account.reservedCny, reservedCny));

      // 原子结算：按实扣调整 balanceCny 与 reservedCny，避免并发覆盖
      await tx.tenantCreditAccount.updateMany({
        where: { id: account.id, organizationId },
        data: {
          ...(refundDiff >= 0
            ? { balanceCny: { increment: refundDiff } }
            : { balanceCny: { decrement: Math.min(account.balanceCny, Math.abs(refundDiff)) } }),
          reservedCny: { decrement: releaseReserved },
          totalSpentCny: { increment: actualCny },
        },
      });
      const updated = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: account.id } });
      const ledger = await tx.tenantCreditLedger.create({
        data: {
          organizationId,
          accountId: account.id,
          type: 'SETTLE',
          amountCny: -actualCny,
          balanceAfterCny: roundCny(updated.balanceCny),
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          idempotencyKey: params.idempotencyKey,
          note: `实际结算 ¥${actualCny}（原预扣 ¥${reservedCny}，退还差额 ¥${Math.max(0, refundDiff)}）`,
        },
      });
      return { account: updated, ledger, reused: false };
    });
  }

  async refundCredits(
    params: { amountCny: number; referenceType: string; referenceId: string; idempotencyKey: string; note?: string },
    orgId?: string,
  ) {
    const organizationId = this.resolveOrgId(orgId);
    const amountCny = roundCny(Number(params.amountCny));
    if (!Number.isFinite(amountCny) || amountCny <= 0) {
      throw new BadRequestException('冲正金额必须大于 0');
    }

    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.tenantCreditLedger.findFirst({
        where: { organizationId, idempotencyKey: params.idempotencyKey },
      });
      if (dup) {
        const acc = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: dup.accountId } });
        return { account: acc, ledger: dup, reused: true };
      }

      const account = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { organizationId } });
      const releaseReserved = roundCny(Math.min(account.reservedCny, amountCny));

      await tx.tenantCreditAccount.updateMany({
        where: { id: account.id, organizationId },
        data: {
          balanceCny: { increment: amountCny },
          reservedCny: { decrement: releaseReserved },
        },
      });
      const updated = await tx.tenantCreditAccount.findUniqueOrThrow({ where: { id: account.id } });
      const ledger = await tx.tenantCreditLedger.create({
        data: {
          organizationId,
          accountId: account.id,
          type: 'REFUND',
          amountCny,
          balanceAfterCny: roundCny(updated.balanceCny),
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          idempotencyKey: params.idempotencyKey,
          note: params.note || `调用失败冲正 ¥${amountCny}`,
        },
      });
      return { account: updated, ledger, reused: false };
    });
  }
}
