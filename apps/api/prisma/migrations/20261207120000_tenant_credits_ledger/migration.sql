-- CreateEnum
CREATE TYPE "TenantPlanTier" AS ENUM ('FREE', 'PRO', 'ENTERPRISE');

-- CreateEnum
CREATE TYPE "CreditLedgerType" AS ENUM ('GRANT', 'RESERVE', 'SETTLE', 'REFUND');

-- CreateTable
CREATE TABLE "tenant_credit_accounts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "planTier" "TenantPlanTier" NOT NULL DEFAULT 'FREE',
    "balanceCny" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
    "reservedCny" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "monthlyGrantCny" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
    "totalSpentCny" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_credit_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_credit_ledgers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "type" "CreditLedgerType" NOT NULL,
    "amountCny" DOUBLE PRECISION NOT NULL,
    "balanceAfterCny" DOUBLE PRECISION NOT NULL,
    "referenceType" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_credit_ledgers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_credit_accounts_organizationId_key" ON "tenant_credit_accounts"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_credit_ledgers_organizationId_idempotencyKey_key" ON "tenant_credit_ledgers"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "tenant_credit_ledgers_organizationId_createdAt_idx" ON "tenant_credit_ledgers"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "tenant_credit_ledgers_accountId_createdAt_idx" ON "tenant_credit_ledgers"("accountId", "createdAt");

-- AddForeignKey
ALTER TABLE "tenant_credit_accounts" ADD CONSTRAINT "tenant_credit_accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_credit_ledgers" ADD CONSTRAINT "tenant_credit_ledgers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_credit_ledgers" ADD CONSTRAINT "tenant_credit_ledgers_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "tenant_credit_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
