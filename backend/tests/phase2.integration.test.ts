import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryPrisma } from './helpers/inMemoryPrisma.js';

const { prismaMock, state, reset } = createInMemoryPrisma();

vi.mock('../src/lib/prisma.js', () => ({
  prisma: prismaMock,
}));

const embedCalls: string[][] = [];
let aiServiceOnline = true;

function deterministicTestVector(text: string): number[] {
  const lower = text.toLowerCase();
  // 4-dimensional semantic basis covering headphones, wallet, water bottle, and backpack concepts
  const headphones =
    lower.includes('sony') || lower.includes('headphone') || lower.includes('headset') || lower.includes('bluetooth')
      ? 1
      : 0;
  const wallet =
    lower.includes('wallet') || lower.includes('billfold') || lower.includes('leather') || lower.includes('debit')
      ? 1
      : 0;
  const bottle =
    lower.includes('bottle') || lower.includes('flask') || lower.includes('hydro')
      ? 1
      : 0;
  const backpack =
    lower.includes('backpack') || lower.includes('rucksack') || lower.includes('bag')
      ? 1
      : 0;

  const vec = [headphones + 0.01, wallet + 0.01, bottle + 0.01, backpack + 0.01];
  const norm = Math.hypot(...vec);
  return vec.map((v) => v / norm);
}

vi.mock('../src/services/aiClient.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/aiClient.js')>();
  return {
    ...actual,
    requestEmbeddings: vi.fn(async (texts: string[]) => {
      if (!aiServiceOnline) {
        const { Errors } = await import('../src/lib/errors.js');
        throw Errors.serviceUnavailable('AI matching service is currently unavailable');
      }
      embedCalls.push(texts);
      return {
        model_version: 'all-MiniLM-L6-v2',
        device: 'cpu',
        dimension: 4,
        normalized_texts: texts,
        embeddings: texts.map(deterministicTestVector),
      };
    }),
  };
});

const { createApp } = await import('../src/app.js');

describe('Phase 2 Express + AI Matching Integration', () => {
  const app = createApp();

  beforeEach(() => {
    reset();
    embedCalls.length = 0;
    aiServiceOnline = true;
  });

  async function registerAndAgent(email: string, name: string) {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/register').send({
      email,
      name,
      password: 'Password123!',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('STUDENT');
    return { agent, user: res.body.data.user };
  }

  it('supports auth, report CRUD, privateDetails isolation, matching, persistence, deduplication, and notifications', async () => {
    const alice = await registerAndAgent('alice@campus.edu', 'Alice');
    const bob = await registerAndAgent('bob@campus.edu', 'Bob');

    // Bob reports a FOUND item with privateDetails
    const foundRes = await bob.agent.post('/api/v1/reports').send({
      type: 'FOUND',
      title: 'Dark Sony Bluetooth headset',
      description: 'Found wireless over-ear headphones near the quiet reading room',
      privateDetails: 'Has a tiny scratch near the left hinge and sticker inside case',
      category: 'ELECTRONICS',
      location: 'Main Library 2nd Floor',
      occurredAt: '2026-12-12T15:00:00.000Z',
    });
    expect(foundRes.status).toBe(201);
    const foundId = foundRes.body.data.id;

    // Non-author Alice cannot see Bob's privateDetails in browse or detail view
    const publicDetail = await alice.agent.get(`/api/v1/reports/${foundId}`);
    expect(publicDetail.status).toBe(200);
    expect(publicDetail.body.data.privateDetails).toBeNull();

    // Another unrelated FOUND report + same-type LOST report + impossible-date FOUND report
    await bob.agent.post('/api/v1/reports').send({
      type: 'FOUND',
      title: 'Hydro Flask water bottle',
      description: 'Blue insulated bottle left at gymnasium bleachers',
      category: 'ACCESSORIES',
      location: 'Sports Complex',
      occurredAt: '2026-12-12T16:00:00.000Z',
    });

    await bob.agent.post('/api/v1/reports').send({
      type: 'FOUND',
      title: 'Sony Bluetooth headphones found earlier',
      description: 'Found wireless headphones before they were lost',
      category: 'ELECTRONICS',
      location: 'Main Library',
      occurredAt: '2026-12-01T10:00:00.000Z', // Impossible: 10 days before Alice lost hers
    });

    // Alice reports a LOST item (different wording from Bob's FOUND report)
    const lostRes = await alice.agent.post('/api/v1/reports').send({
      type: 'LOST',
      title: 'Black Sony wireless headphones',
      description: 'Left my over-ear Bluetooth headphones on a desk in the library',
      category: 'ELECTRONICS',
      location: 'Main Library Reading Room',
      occurredAt: '2026-12-11T14:00:00.000Z',
    });
    expect(lostRes.status).toBe(201);
    const lostId = lostRes.body.data.id;

    // Alice gets ranked matches for her LOST report
    const matchesRes = await alice.agent.get(`/api/v1/reports/${lostId}/matches`);
    expect(matchesRes.status).toBe(200);
    expect(matchesRes.body.data).toHaveLength(1);
    const topMatch = matchesRes.body.data[0];
    expect(topMatch.targetReportId).toBe(foundId);
    expect(topMatch.totalScore).toBeGreaterThan(0.8);
    expect(topMatch.targetReport.privateDetails).toBeNull();
    expect(topMatch.disclaimer).toContain('do not verify ownership');
    expect(topMatch.explanations.length).toBeGreaterThanOrEqual(3);

    // Non-owner Bob cannot read Alice's report matches
    const forbiddenMatches = await bob.agent.get(`/api/v1/reports/${lostId}/matches`);
    expect(forbiddenMatches.status).toBe(403);

    // Embeddings were persisted: refreshing with unchanged text does NOT call /embed again
    const embedCountBefore = embedCalls.length;
    const refreshRes = await alice.agent.post(`/api/v1/reports/${lostId}/matches/refresh`);
    expect(refreshRes.status).toBe(200);
    expect(embedCalls.length).toBe(embedCountBefore);
    expect(state.matchCandidates.filter((m) => m.sourceReportId === lostId)).toHaveLength(1);

    // Notifications: Alice and Bob each received exactly 1 MATCH_FOUND notification (not duplicated on refresh)
    const aliceNotifs = await alice.agent.get('/api/v1/notifications');
    expect(aliceNotifs.status).toBe(200);
    expect(aliceNotifs.body.data).toHaveLength(1);
    expect(aliceNotifs.body.data[0].type).toBe('MATCH_FOUND');
    expect(aliceNotifs.body.data[0].isRead).toBe(false);

    const markRead = await alice.agent.patch(
      `/api/v1/notifications/${aliceNotifs.body.data[0].id}/read`
    );
    expect(markRead.status).toBe(200);
    expect(markRead.body.data.isRead).toBe(true);

    // Editing Alice's description triggers embedding regeneration
    const editRes = await alice.agent.patch(`/api/v1/reports/${lostId}`).send({
      description: 'Misplaced my black Sony Bluetooth headphones near the 2nd floor desks',
    });
    expect(editRes.status).toBe(200);
    expect(embedCalls.length).toBe(embedCountBefore + 1);

    // Withdrawing Bob's FOUND report removes it from active matches
    const withdrawRes = await bob.agent.delete(`/api/v1/reports/${foundId}`);
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.data.status).toBe('WITHDRAWN');

    const matchesAfterWithdraw = await alice.agent.get(`/api/v1/reports/${lostId}/matches`);
    expect(matchesAfterWithdraw.status).toBe(200);
    expect(matchesAfterWithdraw.body.data).toHaveLength(0);
  });

  it('continues report creation and keyword search when AI service is unavailable, and returns 503 on explicit refresh', async () => {
    const alice = await registerAndAgent('alice2@campus.edu', 'Alice');
    aiServiceOnline = false;

    const createRes = await alice.agent.post('/api/v1/reports').send({
      type: 'LOST',
      title: 'Brown leather wallet',
      description: 'Dropped near student union cafeteria entrance',
      category: 'WALLETS',
      location: 'Student Union',
      occurredAt: '2026-12-14T10:00:00.000Z',
    });
    expect(createRes.status).toBe(201);
    const reportId = createRes.body.data.id;

    const searchRes = await request(app).get('/api/v1/reports?q=leather');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data).toHaveLength(1);
    expect(searchRes.body.data[0].id).toBe(reportId);

    const refreshRes = await alice.agent.post(`/api/v1/reports/${reportId}/matches/refresh`);
    expect(refreshRes.status).toBe(503);
    expect(refreshRes.body.success).toBe(false);
  });

  it('rejects empty descriptions, invalid payloads, and unauthenticated match access', async () => {
    const alice = await registerAndAgent('alice3@campus.edu', 'Alice');

    const invalidReport = await alice.agent.post('/api/v1/reports').send({
      type: 'LOST',
      title: 'Hi',
      description: '   ',
      category: 'ELECTRONICS',
      location: 'Lib',
      occurredAt: 'not-a-date',
    });
    expect(invalidReport.status).toBe(400);
    expect(invalidReport.body.error.code).toBe('VALIDATION_ERROR');

    const unauthMatches = await request(app).get(
      '/api/v1/reports/00000000-0000-4000-8000-000000000001/matches'
    );
    expect(unauthMatches.status).toBe(401);

    // Date range validation: dateFrom > dateTo -> 400
    const badRange = await request(app).get(
      '/api/v1/reports?dateFrom=2026-12-20T00:00:00.000Z&dateTo=2026-12-10T00:00:00.000Z'
    );
    expect(badRange.status).toBe(400);
    expect(badRange.body.error.code).toBe('VALIDATION_ERROR');

    // Future date validation: >24h in the future -> 400
    const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    const futureReport = await alice.agent.post('/api/v1/reports').send({
      type: 'LOST',
      title: 'Future lost keys',
      description: 'Keys that have not been lost yet in the future',
      category: 'KEYS',
      location: 'Science Quad',
      occurredAt: farFuture,
    });
    expect(futureReport.status).toBe(400);
    expect(futureReport.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('cleans reciprocal stale matches, preserves DISMISSED state, checks modelVersion, and handles inactive reports & images', async () => {
    const alice = await registerAndAgent('alice4@campus.edu', 'Alice');
    const bob = await registerAndAgent('bob4@campus.edu', 'Bob');
    const carol = await registerAndAgent('carol4@campus.edu', 'Carol');

    // Verify login/me/logout flow
    const loginAgent = request.agent(app);
    const loginRes = await loginAgent
      .post('/api/v1/auth/login')
      .send({ email: 'alice4@campus.edu', password: 'Password123!' });
    expect(loginRes.status).toBe(200);
    const meRes = await loginAgent.get('/api/v1/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe('alice4@campus.edu');
    await loginAgent.post('/api/v1/auth/logout');
    const meAfterLogout = await loginAgent.get('/api/v1/auth/me');
    expect(meAfterLogout.status).toBe(401);

    // Bob creates FOUND headphones; Carol creates RESOLVED FOUND headphones & another LOST report
    const bobFound = await bob.agent.post('/api/v1/reports').send({
      type: 'FOUND',
      title: 'Sony wireless headphones',
      description: 'Black Sony Bluetooth headset found in library',
      category: 'ELECTRONICS',
      location: 'Main Library',
      occurredAt: '2026-12-12T12:00:00.000Z',
    });
    const bobFoundId = bobFound.body.data.id;

    // RESOLVED report should never match
    const resolvedFound = await carol.agent.post('/api/v1/reports').send({
      type: 'FOUND',
      title: 'Sony wireless headphones resolved',
      description: 'Black Sony Bluetooth headset already returned',
      category: 'ELECTRONICS',
      location: 'Main Library',
      occurredAt: '2026-12-12T12:00:00.000Z',
    });
    state.itemReports.find((r) => r.id === resolvedFound.body.data.id)!.status = 'RESOLVED';

    // Alice creates LOST headphones -> matches Bob's FOUND, excludes Carol's RESOLVED
    const aliceLost = await alice.agent.post('/api/v1/reports').send({
      type: 'LOST',
      title: 'Black Sony headphones',
      description: 'Lost wireless Bluetooth headphones at the library',
      category: 'ELECTRONICS',
      location: 'Main Library',
      occurredAt: '2026-12-11T12:00:00.000Z',
    });
    const aliceLostId = aliceLost.body.data.id;

    // Reciprocal match exists on Bob's report
    const bobMatchesBefore = await bob.agent.get(`/api/v1/reports/${bobFoundId}/matches`);
    expect(bobMatchesBefore.body.data).toHaveLength(1);
    expect(bobMatchesBefore.body.data[0].targetReportId).toBe(aliceLostId);

    // Seed a DISMISSED match on Bob's report to ensure cleanup preserves DISMISSED state & blocks notifications
    const carolLost = await carol.agent.post('/api/v1/reports').send({
      type: 'LOST',
      title: 'Leather wallet',
      description: 'Lost brown leather wallet near student union',
      category: 'WALLETS',
      location: 'Student Union',
      occurredAt: '2026-12-11T12:00:00.000Z',
    });
    const carolLostId = carolLost.body.data.id;
    state.matchCandidates.push({
      id: 'dismissed-match-1',
      sourceReportId: bobFoundId,
      targetReportId: carolLostId,
      semanticScore: 0.2,
      categoryScore: 0,
      locationScore: 0,
      dateScore: 0.9,
      totalScore: 0.175,
      modelVersion: 'all-MiniLM-L6-v2',
      status: 'DISMISSED',
      notifiedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Simulate modelVersion upgrade -> refresh must re-embed instead of reusing stale modelVersion
    const aliceEmbed = state.itemEmbeddings.find((e) => e.reportId === aliceLostId)!;
    aliceEmbed.modelVersion = 'old-minilm-v0';
    const embedsBeforeUpgrade = embedCalls.length;
    await alice.agent.post(`/api/v1/reports/${aliceLostId}/matches/refresh`);
    expect(embedCalls.length).toBe(embedsBeforeUpgrade + 1);
    expect(state.itemEmbeddings.find((e) => e.reportId === aliceLostId)!.modelVersion).toBe(
      'all-MiniLM-L6-v2'
    );

    // Edit Alice's report to an unrelated item (water bottle) -> reciprocal stale match on Bob's report MUST be pruned
    await alice.agent.patch(`/api/v1/reports/${aliceLostId}`).send({
      title: 'Blue Hydro Flask water bottle',
      description: 'Lost insulated metal water bottle at gymnasium',
      category: 'ACCESSORIES',
      location: 'Gymnasium',
    });

    const bobMatchesAfterEdit = await bob.agent.get(`/api/v1/reports/${bobFoundId}/matches`);
    expect(bobMatchesAfterEdit.body.data).toHaveLength(0);

    // DISMISSED match was preserved in DB and not notified
    const dismissedRecord = state.matchCandidates.find((m) => m.id === 'dismissed-match-1');
    expect(dismissedRecord).toBeDefined();
    expect(dismissedRecord.status).toBe('DISMISSED');
    expect(dismissedRecord.notifiedAt).toBeNull();

    // Notifications read-all marks unread notifications read
    const readAllRes = await alice.agent.patch('/api/v1/notifications/read-all');
    expect(readAllRes.status).toBe(200);
    const aliceNotifsAfterReadAll = await alice.agent.get('/api/v1/notifications');
    expect(aliceNotifsAfterReadAll.body.data.every((n: any) => n.isRead === true)).toBe(true);

    // Image attachment sortOrder collision check & max 3 images check
    const img1 = await alice.agent.post(`/api/v1/reports/${aliceLostId}/images`).send({
      storagePath: `reports/${aliceLostId}/img1.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
    });
    expect(img1.status).toBe(201);
    expect(img1.body.data.sortOrder).toBe(0);

    const img2 = await alice.agent.post(`/api/v1/reports/${aliceLostId}/images`).send({
      storagePath: `reports/${aliceLostId}/img2.png`,
      mimeType: 'image/png',
      sizeBytes: 2048,
    });
    expect(img2.status).toBe(201);
    expect(img2.body.data.sortOrder).toBe(1);

    // Delete first image (sortOrder 0), then attach next -> sortOrder should be 2 (no collision with 1)
    const delImg1 = await alice.agent.delete(
      `/api/v1/reports/${aliceLostId}/images/${img1.body.data.id}`
    );
    expect(delImg1.status).toBe(200);

    const img3 = await alice.agent.post(`/api/v1/reports/${aliceLostId}/images`).send({
      storagePath: `reports/${aliceLostId}/img3.webp`,
      mimeType: 'image/webp',
      sizeBytes: 2048,
    });
    expect(img3.status).toBe(201);
    expect(img3.body.data.sortOrder).toBe(2);

    const img4 = await alice.agent.post(`/api/v1/reports/${aliceLostId}/images`).send({
      storagePath: `reports/${aliceLostId}/img4.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
    });
    expect(img4.status).toBe(201);

    const img5OverLimit = await alice.agent.post(`/api/v1/reports/${aliceLostId}/images`).send({
      storagePath: `reports/${aliceLostId}/img5.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
    });
    expect(img5OverLimit.status).toBe(400);

    // Withdraw Alice's report -> refresh and image upload must be rejected with 400
    await alice.agent.delete(`/api/v1/reports/${aliceLostId}`);
    const refreshWithdrawn = await alice.agent.post(`/api/v1/reports/${aliceLostId}/matches/refresh`);
    expect(refreshWithdrawn.status).toBe(400);

    const uploadWithdrawn = await alice.agent
      .post(`/api/v1/reports/${aliceLostId}/images/upload-url`)
      .send({ fileName: 'x.jpg', mimeType: 'image/jpeg', sizeBytes: 1000 });
    expect(uploadWithdrawn.status).toBe(400);
  });
});
