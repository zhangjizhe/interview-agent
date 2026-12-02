export interface PracticeStartBody {
  mode: 'FULL_SIMULATION' | 'SKILL_PRACTICE';
  targetJobId?: string | null;
  practiceSkillId?: string | null;
  trainingRecommendationId?: string | null;
  position?: string | null;
  level?: string | null;
}

export interface PracticeStartReceipt {
  key: string;
  fingerprint: string;
  body: PracticeStartBody;
}

const KEY_PATTERN = /^[A-Za-z0-9:_-]{8,128}$/;

/** Same field rules as the API practice-start fingerprint preimage. */
export function practiceStartFingerprint(body: PracticeStartBody): string {
  return JSON.stringify({
    mode: body.mode,
    targetJobId: body.targetJobId || null,
    practiceSkillId: body.practiceSkillId || null,
    trainingRecommendationId: body.trainingRecommendationId || null,
    position: body.targetJobId ? null : (body.position || ''),
    level: body.targetJobId ? null : (body.level || 'P5'),
  });
}

export function interviewStartReceiptStorageKey(userId: string): string {
  return `ia_interview_start_receipt:${userId}`;
}

export function readInterviewStartReceipt(userId: string): PracticeStartReceipt | null {
  if (!userId) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(interviewStartReceiptStorageKey(userId)) || 'null');
    if (!parsed || typeof parsed.key !== 'string' || !KEY_PATTERN.test(parsed.key)) return null;
    if (typeof parsed.fingerprint !== 'string' || parsed.fingerprint !== practiceStartFingerprint(parsed.body)) return null;
    return parsed as PracticeStartReceipt;
  } catch {
    return null;
  }
}

export function clearInterviewStartReceipt(userId: string): void {
  if (!userId) return;
  localStorage.removeItem(interviewStartReceiptStorageKey(userId));
  sessionStorage.removeItem(interviewStartReceiptStorageKey(userId));
}

function newStartKey(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid && KEY_PATTERN.test(uuid)) return uuid;
  return `start-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * One stored key per account. The same practice settings reuse it.
 * Different settings do not rotate the key; the caller must clear it first.
 */
export function beginInterviewStart(userId: string, body: PracticeStartBody): { key: string; body: PracticeStartBody } | { blocked: true } {
  const fingerprint = practiceStartFingerprint(body);
  const existing = readInterviewStartReceipt(userId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) return { blocked: true };
    return { key: existing.key, body: existing.body };
  }
  const key = newStartKey();
  const receipt: PracticeStartReceipt = { key, fingerprint, body };
  try {
    localStorage.setItem(interviewStartReceiptStorageKey(userId), JSON.stringify(receipt));
  } catch {
    // This attempt still sends the key. A browser that rejects storage cannot replay after the tab closes.
  }
  return { key, body };
}

export function practiceStartRequestInit(key: string, body: PracticeStartBody, signal?: AbortSignal): RequestInit {
  return {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({
      position: body.position || undefined,
      level: body.level || undefined,
      targetJobId: body.targetJobId || undefined,
      mode: body.mode,
      practiceSkillId: body.mode === 'SKILL_PRACTICE' ? body.practiceSkillId || undefined : undefined,
      trainingRecommendationId: body.trainingRecommendationId || undefined,
    }),
  };
}

export function postPracticeStart(key: string, body: PracticeStartBody, signal?: AbortSignal): Promise<Response> {
  return fetch('/api/interview/start', practiceStartRequestInit(key, body, signal));
}
