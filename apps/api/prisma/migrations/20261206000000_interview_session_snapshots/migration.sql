-- Durable Interview session-level AgentVersion snapshot.
-- Write-once per interview; new publications must not alter already-bound sessions.
CREATE TABLE "interview_session_snapshots" (
    "organizationId" TEXT NOT NULL DEFAULT 'default-organization',
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "agentVersionId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "adapterId" TEXT NOT NULL,
    "systemPrompt" TEXT NOT NULL,
    "fingerprints" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_session_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "interview_session_snapshots_interviewId_key" ON "interview_session_snapshots"("interviewId");
CREATE UNIQUE INDEX "interview_session_snapshots_id_organizationId_key" ON "interview_session_snapshots"("id", "organizationId");
CREATE UNIQUE INDEX "interview_session_snapshots_interviewId_organizationId_key" ON "interview_session_snapshots"("interviewId", "organizationId");
CREATE INDEX "interview_session_snapshots_organizationId_idx" ON "interview_session_snapshots"("organizationId");
CREATE INDEX "interview_session_snapshots_agentVersionId_idx" ON "interview_session_snapshots"("agentVersionId");

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_interviewId_fkey"
FOREIGN KEY ("interviewId") REFERENCES "interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_agentId_fkey"
FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_agentVersionId_fkey"
FOREIGN KEY ("agentVersionId") REFERENCES "agent_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_interviewId_org_fk"
FOREIGN KEY ("interviewId", "organizationId") REFERENCES "interviews"("id", "organizationId") DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_applicationId_org_fk"
FOREIGN KEY ("applicationId", "organizationId") REFERENCES "applications"("id", "organizationId") DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_agentId_org_fk"
FOREIGN KEY ("agentId", "organizationId") REFERENCES "agents"("id", "organizationId") DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "interview_session_snapshots" ADD CONSTRAINT "interview_session_snapshots_agentVersionId_org_fk"
FOREIGN KEY ("agentVersionId", "organizationId") REFERENCES "agent_versions"("id", "organizationId") DEFERRABLE INITIALLY DEFERRED;
