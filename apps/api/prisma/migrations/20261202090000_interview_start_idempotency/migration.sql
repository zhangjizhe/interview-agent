-- Durable practice-start receipt. Null keys stay unconstrained so older
-- clients can still create distinct interviews. This is not a billing ledger.
ALTER TABLE "interviews" ADD COLUMN "startIdempotencyKey" TEXT;
ALTER TABLE "interviews" ADD COLUMN "startRequestFingerprint" TEXT;

CREATE UNIQUE INDEX "interviews_organizationId_userId_startIdempotencyKey_key"
ON "interviews"("organizationId", "userId", "startIdempotencyKey");
