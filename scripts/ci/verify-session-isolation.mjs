import assert from 'node:assert/strict';

/**
 * Real login tokens only. Rows are synthetic and removed before the caller continues.
 * This does not prove production tenancy, device logout, or a public deployment.
 */
export async function verifySessionIsolation({ request, prisma, ownerToken, foreignToken, ownerUserId, foreignUserId, check }) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerUserId }, select: { id: true, organizationId: true } });
  const foreign = await prisma.user.findUniqueOrThrow({ where: { id: foreignUserId }, select: { id: true, organizationId: true } });
  assert.notEqual(owner.organizationId, foreign.organizationId);
  const periodStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const interview = await prisma.interview.create({
    data: {
      userId: owner.id,
      organizationId: owner.organizationId,
      position: 'Synthetic isolation role',
      level: 'P5',
      status: 'IN_PROGRESS',
      summary: 'synthetic session isolation fixture',
    },
  });
  const ledger = await prisma.usageLedger.create({
    data: {
      userId: owner.id,
      organizationId: owner.organizationId,
      interviewId: interview.id,
      type: 'INTERVIEW_START',
      periodStart,
      units: 1,
    },
  });
  try {
    const ownerList = await request('/interview/list', { token: ownerToken });
    const foreignList = await request('/interview/list', { token: foreignToken });
    check('owner lists the signed-in practice session', ownerList.status === 200 && ownerList.data.some(row => row.id === interview.id));
    check('foreign login cannot list that practice session', foreignList.status === 200 && !foreignList.data.some(row => row.id === interview.id));

    const ownerRead = await request(`/interview/${interview.id}`, { token: ownerToken });
    const foreignRead = await request(`/interview/${interview.id}`, { token: foreignToken });
    check('owner reads the practice session', ownerRead.status === 200 && ownerRead.data.id === interview.id && ownerRead.data.userId === owner.id);
    check('foreign login cannot read the practice session', foreignRead.status === 404);

    const foreignEnd = await request(`/interview/${interview.id}/end`, { method: 'POST', token: foreignToken });
    const foreignDelete = await request(`/interview/${interview.id}`, { method: 'DELETE', token: foreignToken });
    const foreignMessage = await request(`/interview/${interview.id}/message`, {
      method: 'POST', token: foreignToken, body: { content: 'synthetic', operation: 'ANSWER', presentationId: 'not-owned' },
    });
    check('foreign login cannot end, delete, or answer the practice session', [foreignEnd.status, foreignDelete.status, foreignMessage.status].every(status => status === 404));
    const stillThere = await prisma.interview.findUnique({ where: { id: interview.id }, select: { id: true, status: true } });
    check('rejected foreign writes leave the practice session in progress', stillThere?.id === interview.id && stillThere.status === 'IN_PROGRESS');

    const foreignMemories = await request(`/interview/memories/${encodeURIComponent(owner.id)}`, { token: foreignToken });
    const foreignResumes = await request(`/interview/resumes/${encodeURIComponent(owner.id)}`, { token: foreignToken });
    const ownerMemories = await request(`/interview/memories/${encodeURIComponent(owner.id)}`, { token: ownerToken });
    check('foreign login cannot read the owner memory or resume path', foreignMemories.status === 400 && foreignResumes.status === 400);
    check('owner can open the own memory path', ownerMemories.status === 200 && ownerMemories.data.userId === owner.id);

    const foreignSummary = await request('/usage/summary?userId=' + encodeURIComponent(owner.id), { token: foreignToken });
    const ownerSummary = await request('/usage/summary', { token: ownerToken });
    check('usage summary follows the login and ignores a requested user id', foreignSummary.status === 200 && foreignSummary.data.scope === 'USER' && ownerSummary.status === 200);
    check('foreign usage does not include the owner practice start', foreignSummary.data.monthly_usage.interview_count.value !== ownerSummary.data.monthly_usage.interview_count.value);
    const foreignUnits = foreignSummary.data.monthly_usage.interview_count.value ?? 0;
    const ownerUnits = ownerSummary.data.monthly_usage.interview_count.value;
    check('owner usage includes the synthetic practice start', ownerUnits === foreignUnits + 1);
  } finally {
    await prisma.usageLedger.deleteMany({ where: { id: ledger.id } });
    await prisma.interview.deleteMany({ where: { id: interview.id, userId: owner.id } });
  }
}
