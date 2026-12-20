import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryPrisma } from './helpers/inMemoryPrisma.js';

const { prismaMock, state, reset } = createInMemoryPrisma();

vi.mock('../src/lib/prisma.js', () => ({
  prisma: prismaMock,
}));

vi.mock('../src/services/aiClient.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/aiClient.js')>();
  return {
    ...actual,
    fetchAiHealth: vi.fn(async () => {
      const { Errors } = await import('../src/lib/errors.js');
      throw Errors.serviceUnavailable('AI disabled for Phase 3 claim/handover tests');
    }),
  };
});

const { createApp } = await import('../src/app.js');

describe('Phase 3 Claims, Match Integration, Privacy & OTP Handover', () => {
  const app = createApp();

  beforeEach(() => {
    reset();
  });

  async function registerUser(email: string, name: string, role: 'STUDENT' | 'ADMIN' = 'STUDENT') {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/register').send({
      email,
      name,
      password: 'Password123!',
    });
    expect(res.status).toBe(201);
    if (role === 'ADMIN') {
      const user = state.users.find((u) => u.id === res.body.data.user.id)!;
      user.role = 'ADMIN';
    }
    return { agent, user: res.body.data.user };
  }

  async function createReport(
    agent: ReturnType<typeof request.agent>,
    overrides: Partial<{
      type: 'LOST' | 'FOUND';
      title: string;
      description: string;
      privateDetails: string;
      category: string;
      location: string;
    }> = {}
  ) {
    const res = await agent.post('/api/v1/reports').send({
      type: overrides.type ?? 'FOUND',
      title: overrides.title ?? 'Black Sony wireless headphones',
      description:
        overrides.description ?? 'Found black Sony over-ear headphones in a hard case',
      privateDetails: overrides.privateDetails ?? 'Tiny sticker on inside hinge',
      category: overrides.category ?? 'ELECTRONICS',
      location: overrides.location ?? 'Main Library',
      occurredAt: '2026-12-19T12:00:00.000Z',
    });
    expect(res.status).toBe(201);
    return res.body.data;
  }

  it('handles claim submission, duplicate prevention, info requests, withdrawal, and privacy isolation', async () => {
    const finder = await registerUser('finder@campus.edu', 'Finder');
    const claimant = await registerUser('claimant@campus.edu', 'Claimant');
    const stranger = await registerUser('stranger@campus.edu', 'Stranger');
    const admin = await registerUser('admin@campus.edu', 'Admin', 'ADMIN');

    const foundReport = await createReport(finder.agent, { type: 'FOUND' });
    const lostReport = await createReport(claimant.agent, {
      type: 'LOST',
      title: 'Missing Sony headphones',
    });

    // Finder cannot claim own found report
    const selfClaim = await finder.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      privateProof: 'I am the finder trying to claim my own report',
    });
    expect(selfClaim.status).toBe(403);

    // Claimant cannot link someone else's lost report
    const strangerLost = await createReport(stranger.agent, { type: 'LOST' });
    const invalidLink = await claimant.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      lostReportId: strangerLost.id,
      privateProof: 'Serial ends in 9821 and sticker on hinge',
    });
    expect(invalidLink.status).toBe(400);

    // Valid claim submission
    const submitRes = await claimant.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      lostReportId: lostReport.id,
      privateProof: 'Serial ends in 9821 and yellow sticker inside case',
      supportingEvidence: 'Purchase receipt email screenshot',
    });
    expect(submitRes.status).toBe(201);
    const claimId = submitRes.body.data.id;
    expect(submitRes.body.data).not.toHaveProperty('privateProof');

    // Duplicate active claim prevented
    const dupRes = await claimant.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      privateProof: 'Another attempt to submit a duplicate active claim',
    });
    expect(dupRes.status).toBe(409);

    // Stranger cannot view claim details
    const strangerView = await stranger.agent.get(`/api/v1/claims/${claimId}`);
    expect(strangerView.status).toBe(403);

    // Request more info without prompt -> 400
    const missingPrompt = await finder.agent.patch(`/api/v1/claims/${claimId}/review`).send({
      decision: 'MORE_INFO_NEEDED',
      reviewNotes: 'Need color of inside pouch',
    });
    expect(missingPrompt.status).toBe(400);

    // Request more info with prompt -> succeeds; claimant sees prompt but NOT internal reviewNotes
    const moreInfoRes = await finder.agent.patch(`/api/v1/claims/${claimId}/review`).send({
      decision: 'MORE_INFO_NEEDED',
      reviewNotes: 'Internal note: check sticker shape carefully',
      requestedInfoPrompt: 'What sticker is inside the carrying case?',
    });
    expect(moreInfoRes.status).toBe(200);
    expect(moreInfoRes.body.data.status).toBe('MORE_INFO_NEEDED');

    const claimantView = await claimant.agent.get(`/api/v1/claims/${claimId}`);
    expect(claimantView.status).toBe(200);
    expect(claimantView.body.data).not.toHaveProperty('privateProof');
    expect(claimantView.body.data.requestedInfoPrompt).toBe(
      'What sticker is inside the carrying case?'
    );
    expect(claimantView.body.data.reviewNotes).toBeNull();
    expect(claimantView.body.data.reviewedById).toBeNull();

    // Admin and finder CAN see reviewNotes (still never privateProof)
    const adminView = await admin.agent.get(`/api/v1/claims/${claimId}`);
    expect(adminView.status).toBe(200);
    expect(adminView.body.data).not.toHaveProperty('privateProof');
    expect(adminView.body.data.reviewNotes).toBe('Internal note: check sticker shape carefully');

    // Non-claimant cannot submit additional details
    const badAdditional = await stranger.agent
      .patch(`/api/v1/claims/${claimId}/additional-info`)
      .send({ additionalDetails: 'It is a round star sticker' });
    expect(badAdditional.status).toBe(403);

    // Claimant submits additional details -> returns to PENDING
    const addInfoRes = await claimant.agent
      .patch(`/api/v1/claims/${claimId}/additional-info`)
      .send({ additionalDetails: 'Yellow star sticker inside the zipper pocket' });
    expect(addInfoRes.status).toBe(200);
    expect(addInfoRes.body.data.status).toBe('PENDING');

    // Stranger cannot withdraw claimant's claim
    const strangerWithdraw = await stranger.agent.post(`/api/v1/claims/${claimId}/withdraw`);
    expect(strangerWithdraw.status).toBe(403);

    // Claimant withdraws pending claim -> WITHDRAWN + audit log; can re-claim afterwards
    const withdrawRes = await claimant.agent.post(`/api/v1/claims/${claimId}/withdraw`);
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.data.status).toBe('WITHDRAWN');
    expect(
      state.auditLogs.some((a) => a.action === 'CLAIM_WITHDRAWN' && a.entityId === claimId)
    ).toBe(true);

    // Cannot withdraw again
    const withdrawAgain = await claimant.agent.post(`/api/v1/claims/${claimId}/withdraw`);
    expect(withdrawAgain.status).toBe(409);

    // Verify notification & audit log actions recorded so far
    expect(state.auditLogs.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'CLAIM_SUBMITTED',
        'CLAIM_MORE_INFO',
        'CLAIM_ADDITIONAL_INFO_SUBMITTED',
        'CLAIM_WITHDRAWN',
      ])
    );
  });

  it('protects against concurrent reviews, updates linked MatchCandidate on approval, and blocks withdrawal after approval/rejection', async () => {
    const finder = await registerUser('finder2@campus.edu', 'Finder 2');
    const claimant = await registerUser('claimant2@campus.edu', 'Claimant 2');
    const claimantB = await registerUser('claimantb@campus.edu', 'Claimant B');

    const foundReport = await createReport(finder.agent, { type: 'FOUND' });
    const lostReport = await createReport(claimant.agent, { type: 'LOST' });
    const unrelatedLost = await createReport(claimantB.agent, { type: 'LOST' });

    // Seed a valid MatchCandidate between foundReport and lostReport, plus an unrelated one
    state.matchCandidates.push(
      {
        id: 'match-linked',
        sourceReportId: foundReport.id,
        targetReportId: lostReport.id,
        semanticScore: 0.9,
        categoryScore: 1,
        locationScore: 1,
        dateScore: 1,
        totalScore: 0.93,
        modelVersion: 'all-MiniLM-L6-v2',
        status: 'SUGGESTED',
        notifiedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'match-unrelated',
        sourceReportId: foundReport.id,
        targetReportId: unrelatedLost.id,
        semanticScore: 0.5,
        categoryScore: 1,
        locationScore: 1,
        dateScore: 1,
        totalScore: 0.67,
        modelVersion: 'all-MiniLM-L6-v2',
        status: 'SUGGESTED',
        notifiedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      }
    );

    const claim1 = await claimant.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      lostReportId: lostReport.id,
      privateProof: 'Engraved initials A.K. under earcup',
    });
    const claim1Id = claim1.body.data.id;

    const claim2 = await claimantB.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      privateProof: 'Black headphones with braided cable',
    });
    const claim2Id = claim2.body.data.id;

    // Concurrent review race on claim1: only one decision succeeds
    const [r1, r2] = await Promise.all([
      finder.agent.patch(`/api/v1/claims/${claim1Id}/review`).send({ decision: 'APPROVED' }),
      finder.agent.patch(`/api/v1/claims/${claim1Id}/review`).send({ decision: 'REJECTED' }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Ensure claim1 is APPROVED (if r2 won REJECTED, re-test deterministic approval on a fresh claim; actually in JS single-threaded async, r1 enters prisma.$transaction first!)
    expect(r1.status).toBe(200);
    expect(r1.body.data.status).toBe('APPROVED');

    // Found report must NOT be resolved upon claim approval (only after OTP handover)
    const foundStillActive = state.itemReports.find((r) => r.id === foundReport.id)!;
    expect(foundStillActive.status).toBe('ACTIVE');

    // Linked MatchCandidate updated to CLAIMED; unrelated remains SUGGESTED
    expect(state.matchCandidates.find((m) => m.id === 'match-linked')!.status).toBe('CLAIMED');
    expect(state.matchCandidates.find((m) => m.id === 'match-unrelated')!.status).toBe(
      'SUGGESTED'
    );

    // Approved claim cannot be approved again or withdrawn
    const reApprove = await finder.agent
      .patch(`/api/v1/claims/${claim1Id}/review`)
      .send({ decision: 'APPROVED' });
    expect(reApprove.status).toBe(409);

    const withdrawApproved = await claimant.agent.post(`/api/v1/claims/${claim1Id}/withdraw`);
    expect(withdrawApproved.status).toBe(409);

    // Cannot approve a second claim on the same found report while claim1 is approved
    const approveSecond = await finder.agent
      .patch(`/api/v1/claims/${claim2Id}/review`)
      .send({ decision: 'APPROVED' });
    expect(approveSecond.status).toBe(409);

    // Reject claim2 -> cannot withdraw after rejection
    const rejectSecond = await finder.agent
      .patch(`/api/v1/claims/${claim2Id}/review`)
      .send({ decision: 'REJECTED' });
    expect(rejectSecond.status).toBe(200);

    const withdrawRejected = await claimantB.agent.post(`/api/v1/claims/${claim2Id}/withdraw`);
    expect(withdrawRejected.status).toBe(409);

    expect(state.auditLogs.map((a) => a.action)).toEqual(
      expect.arrayContaining(['CLAIM_APPROVED', 'CLAIM_REJECTED'])
    );
  });

  it('enforces OTP handover security: initiation auth, one-time OTP, hash storage, concurrent verification, report resolution, and privacy', async () => {
    const finder = await registerUser('finder3@campus.edu', 'Finder 3');
    const claimant = await registerUser('claimant3@campus.edu', 'Claimant 3');
    const admin = await registerUser('admin3@campus.edu', 'Admin 3', 'ADMIN');

    const foundReport = await createReport(finder.agent, { type: 'FOUND' });
    const lostReport = await createReport(claimant.agent, { type: 'LOST' });

    const claimRes = await claimant.agent.post('/api/v1/claims').send({
      reportId: foundReport.id,
      lostReportId: lostReport.id,
      privateProof: 'Blue lanyard attached and sticker inside lid',
    });
    const claimId = claimRes.body.data.id;

    // Cannot initiate handover before approval
    const preApprovalHandover = await finder.agent.post(`/api/v1/claims/${claimId}/handover`);
    expect(preApprovalHandover.status).toBe(409);

    await finder.agent.patch(`/api/v1/claims/${claimId}/review`).send({ decision: 'APPROVED' });

    // Claimant cannot initiate handover
    const claimantInitiate = await claimant.agent.post(`/api/v1/claims/${claimId}/handover`);
    expect(claimantInitiate.status).toBe(403);

    // Finder initiates handover -> returns 6-digit OTP once; DB stores only hash
    const initRes = await finder.agent.post(`/api/v1/claims/${claimId}/handover`);
    expect(initRes.status).toBe(201);
    const { handover, otp } = initRes.body.data;
    expect(otp).toMatch(/^\d{6}$/);
    expect(handover).not.toHaveProperty('otpHash');

    const dbHandover = state.handovers.find((h) => h.id === handover.id)!;
    expect(dbHandover.otpHash).not.toBe(otp);
    expect(dbHandover.otpHash.startsWith('$argon2id$')).toBe(true);

    // Duplicate handover initiation rejected
    const dupInit = await admin.agent.post(`/api/v1/claims/${claimId}/handover`);
    expect(dupInit.status).toBe(409);

    // GET handover does not expose otp or otpHash
    const getHandover = await claimant.agent.get(`/api/v1/handovers/${handover.id}`);
    expect(getHandover.status).toBe(200);
    expect(getHandover.body.data).not.toHaveProperty('otp');
    expect(getHandover.body.data).not.toHaveProperty('otpHash');

    // Unauthorized verification by finder or admin -> 403
    const finderVerify = await finder.agent
      .post(`/api/v1/handovers/${handover.id}/verify`)
      .send({ otp });
    expect(finderVerify.status).toBe(403);

    const adminVerify = await admin.agent
      .post(`/api/v1/handovers/${handover.id}/verify`)
      .send({ otp });
    expect(adminVerify.status).toBe(403);

    // Wrong OTP increments attemptCount persistently (not rolled back!)
    const wrongOtp = otp === '000000' ? '999999' : '000000';
    const wrongVerify = await claimant.agent
      .post(`/api/v1/handovers/${handover.id}/verify`)
      .send({ otp: wrongOtp });
    expect(wrongVerify.status).toBe(400);
    expect(state.handovers.find((h) => h.id === handover.id)!.attemptCount).toBe(1);

    // Concurrent valid OTP verification -> only one succeeds, second gets 409
    const [v1, v2] = await Promise.all([
      claimant.agent.post(`/api/v1/handovers/${handover.id}/verify`).send({ otp }),
      claimant.agent.post(`/api/v1/handovers/${handover.id}/verify`).send({ otp }),
    ]);
    expect([v1.status, v2.status].sort()).toEqual([200, 409]);

    const completed = v1.status === 200 ? v1.body.data : v2.body.data;
    expect(completed.status).toBe('COMPLETED');
    expect(completed).not.toHaveProperty('otpHash');

    // Both found and linked lost reports are RESOLVED
    expect(state.itemReports.find((r) => r.id === foundReport.id)!.status).toBe('RESOLVED');
    expect(state.itemReports.find((r) => r.id === lostReport.id)!.status).toBe('RESOLVED');

    // Both finder and claimant received HANDOVER_COMPLETED notification
    const completedNotifs = state.notifications.filter((n) => n.type === 'HANDOVER_COMPLETED');
    expect(completedNotifs.map((n) => n.userId).sort()).toEqual(
      [finder.user.id, claimant.user.id].sort()
    );

    // Admin endpoints enforce ADMIN role and never leak privateProof
    const studentAdminRes = await claimant.agent.get('/api/v1/admin/claims');
    expect(studentAdminRes.status).toBe(403);
    const adminClaimsRes = await admin.agent.get('/api/v1/admin/claims');
    expect(adminClaimsRes.status).toBe(200);
    expect(adminClaimsRes.body.data[0]).not.toHaveProperty('privateProof');

    expect(state.auditLogs.map((a) => a.action)).toEqual(
      expect.arrayContaining(['HANDOVER_INITIATED', 'HANDOVER_COMPLETED'])
    );
  });

  it('locks handover persistently after 5 incorrect OTP attempts and expires stale OTPs persistently', async () => {
    const finder = await registerUser('finder4@campus.edu', 'Finder 4');
    const claimant = await registerUser('claimant4@campus.edu', 'Claimant 4');

    // 1. Test 5-attempt lockout
    const found1 = await createReport(finder.agent, { type: 'FOUND' });
    const claim1 = await claimant.agent.post('/api/v1/claims').send({
      reportId: found1.id,
      privateProof: 'Red case with white monogram letter J',
    });
    await finder.agent
      .patch(`/api/v1/claims/${claim1.body.data.id}/review`)
      .send({ decision: 'APPROVED' });

    const init1 = await finder.agent.post(`/api/v1/claims/${claim1.body.data.id}/handover`);
    const handover1Id = init1.body.data.handover.id;
    const wrongOtp1 = init1.body.data.otp === '111111' ? '222222' : '111111';

    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await claimant.agent
        .post(`/api/v1/handovers/${handover1Id}/verify`)
        .send({ otp: wrongOtp1 });
      expect(res.status).toBe(400);
      expect(state.handovers.find((h) => h.id === handover1Id)!.attemptCount).toBe(attempt);
      expect(state.handovers.find((h) => h.id === handover1Id)!.status).toBe('PENDING');
    }

    // 5th wrong attempt locks the handover persistently (not rolled back!)
    const fifth = await claimant.agent
      .post(`/api/v1/handovers/${handover1Id}/verify`)
      .send({ otp: wrongOtp1 });
    expect(fifth.status).toBe(409);
    const lockedRecord = state.handovers.find((h) => h.id === handover1Id)!;
    expect(lockedRecord.attemptCount).toBe(5);
    expect(lockedRecord.status).toBe('LOCKED');
    expect(
      state.auditLogs.some((a) => a.action === 'HANDOVER_LOCKED' && a.entityId === handover1Id)
    ).toBe(true);

    // Even the real OTP cannot succeed once locked
    const afterLock = await claimant.agent
      .post(`/api/v1/handovers/${handover1Id}/verify`)
      .send({ otp: init1.body.data.otp });
    expect(afterLock.status).toBe(409);

    // 2. Test OTP expiration persistence
    const found2 = await createReport(finder.agent, { type: 'FOUND', title: 'Brown wallet' });
    const claim2 = await claimant.agent.post('/api/v1/claims').send({
      reportId: found2.id,
      privateProof: 'Contains student transit card ending 4412',
    });
    await finder.agent
      .patch(`/api/v1/claims/${claim2.body.data.id}/review`)
      .send({ decision: 'APPROVED' });

    const init2 = await finder.agent.post(`/api/v1/claims/${claim2.body.data.id}/handover`);
    const handover2Id = init2.body.data.handover.id;
    // Force expiration in DB
    state.handovers.find((h) => h.id === handover2Id)!.expiresAt = new Date(Date.now() - 60_000);

    const expiredRes = await claimant.agent
      .post(`/api/v1/handovers/${handover2Id}/verify`)
      .send({ otp: init2.body.data.otp });
    expect(expiredRes.status).toBe(400);
    expect(state.handovers.find((h) => h.id === handover2Id)!.status).toBe('EXPIRED');
    expect(
      state.auditLogs.some((a) => a.action === 'HANDOVER_EXPIRED' && a.entityId === handover2Id)
    ).toBe(true);
    // Found report stays ACTIVE when OTP expired
    expect(state.itemReports.find((r) => r.id === found2.id)!.status).toBe('ACTIVE');
  });
});
