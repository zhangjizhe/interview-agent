-- CreateEnum
CREATE TYPE "AgentTeamSessionStatus" AS ENUM ('ACTIVE', 'WAITING_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "agent_team_sessions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT 'default-organization',
    "workspaceId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "agentVersionId" TEXT NOT NULL,
    "externalSessionId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "status" "AgentTeamSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "currentRoleId" TEXT,
    "state" JSONB NOT NULL DEFAULT '{}',
    "history" JSONB NOT NULL DEFAULT '[]',
    "checkpointSeq" INTEGER NOT NULL DEFAULT 0,
    "turnCount" INTEGER NOT NULL DEFAULT 0,
    "maxTurns" INTEGER NOT NULL DEFAULT 12,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "agent_team_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_team_sessions_id_organizationId_key" ON "agent_team_sessions"("id", "organizationId");

-- CreateIndex
CREATE INDEX "agent_team_sessions_organizationId_workspaceId_createdAt_idx" ON "agent_team_sessions"("organizationId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "agent_team_sessions_organizationId_createdByUserId_status_idx" ON "agent_team_sessions"("organizationId", "createdByUserId", "status");

-- CreateIndex
CREATE INDEX "agent_team_sessions_organizationId_externalSessionId_idx" ON "agent_team_sessions"("organizationId", "externalSessionId");

-- AddForeignKey
ALTER TABLE "agent_team_sessions" ADD CONSTRAINT "agent_team_sessions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
