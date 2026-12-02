import { afterEach, expect, it, vi } from 'vitest';
import { beginInterviewStart, clearInterviewStartReceipt, postPracticeStart, readInterviewStartReceipt } from './interview-start';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const full = { mode: 'FULL_SIMULATION' as const, targetJobId: 'job-1', position: '角色', level: 'P5' };

it('reuses one key for the same practice settings and blocks a different request', () => {
  const first = beginInterviewStart('owner', full);
  expect('key' in first).toBe(true);
  const second = beginInterviewStart('owner', full);
  expect(second).toEqual(first);
  expect(beginInterviewStart('owner', { ...full, mode: 'SKILL_PRACTICE', practiceSkillId: 'skill-1' })).toEqual({ blocked: true });
  expect(readInterviewStartReceipt('owner')?.key).toBe('key' in first ? first.key : '');
  sessionStorage.clear();
  expect(readInterviewStartReceipt('owner')?.key).toBe('key' in first ? first.key : '');
  clearInterviewStartReceipt('owner');
  expect(readInterviewStartReceipt('owner')).toBeNull();
  expect(localStorage.getItem('ia_interview_start_receipt:owner')).toBeNull();
  const next = beginInterviewStart('owner', full);
  expect('key' in next && 'key' in first && next.key !== first.key).toBe(true);
});

it('posts the stored key and does not send a skill id for a full simulation', async () => {
  const fetchMock = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
  const started = beginInterviewStart('owner', { ...full, practiceSkillId: 'ignored' });
  if (!('key' in started)) throw new Error('expected a key');
  await postPracticeStart(started.key, started.body);
  expect(fetchMock).toHaveBeenCalledWith('/api/interview/start', expect.objectContaining({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': started.key },
  }));
  const sent = JSON.parse(String(fetchMock.mock.calls[0][1].body));
  expect(sent.practiceSkillId).toBeUndefined();
  expect(sent.targetJobId).toBe('job-1');
  expect(sent.mode).toBe('FULL_SIMULATION');
});
