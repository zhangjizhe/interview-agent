import { createHash } from 'crypto';

export interface PracticeStartReceiptInput {
  mode: string;
  targetJobId?: string | null;
  practiceSkillId?: string | null;
  trainingRecommendationId?: string | null;
  position?: string | null;
  level?: string | null;
}

/** Canonical preimage shared with the candidate client's stored receipt. */
export function practiceStartCanonical(input: PracticeStartReceiptInput): string {
  return JSON.stringify({
    mode: input.mode,
    targetJobId: input.targetJobId || null,
    practiceSkillId: input.practiceSkillId || null,
    trainingRecommendationId: input.trainingRecommendationId || null,
    position: input.targetJobId ? null : (input.position || ''),
    level: input.targetJobId ? null : (input.level || 'P5'),
  });
}

export function practiceStartFingerprint(input: PracticeStartReceiptInput): string {
  return createHash('sha256').update(practiceStartCanonical(input)).digest('hex').slice(0, 32);
}
