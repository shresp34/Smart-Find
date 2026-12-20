import crypto from 'node:crypto';
import { vi } from 'vitest';

export interface StoreState {
  users: any[];
  sessions: any[];
  itemReports: any[];
  itemImages: any[];
  itemEmbeddings: any[];
  matchCandidates: any[];
  ownershipClaims: any[];
  handovers: any[];
  notifications: any[];
  auditLogs: any[];
}

function matchScalarOrFilter(value: any, condition: any): boolean {
  if (condition === undefined) return true;
  if (condition === null || typeof condition !== 'object' || condition instanceof Date) {
    if (value instanceof Date && condition instanceof Date) {
      return value.getTime() === condition.getTime();
    }
    return value === condition;
  }
  if ('not' in condition && value === condition.not) return false;
  if ('in' in condition && !condition.in.includes(value)) return false;
  if ('notIn' in condition && condition.notIn.includes(value)) return false;
  if ('gt' in condition && !(value > condition.gt)) return false;
  if ('gte' in condition && !(value >= condition.gte)) return false;
  if ('lt' in condition && !(value < condition.lt)) return false;
  if ('lte' in condition && !(value <= condition.lte)) return false;
  return true;
}

function applySelect(obj: any, select?: any): any {
  if (!select) return { ...obj };
  const result: any = {};
  for (const key of Object.keys(select)) {
    const spec = select[key];
    if (!spec) continue;
    if (typeof spec === 'object' && spec.select && obj[key] && typeof obj[key] === 'object') {
      result[key] = applySelect(obj[key], spec.select);
    } else if (typeof spec === 'object' && spec.select && obj[key] === null) {
      result[key] = null;
    } else {
      result[key] = obj[key];
    }
  }
  return result;
}

export function createInMemoryPrisma() {
  const state: StoreState = {
    users: [],
    sessions: [],
    itemReports: [],
    itemImages: [],
    itemEmbeddings: [],
    matchCandidates: [],
    ownershipClaims: [],
    handovers: [],
    notifications: [],
    auditLogs: [],
  };

  const reset = () => {
    state.users.length = 0;
    state.sessions.length = 0;
    state.itemReports.length = 0;
    state.itemImages.length = 0;
    state.itemEmbeddings.length = 0;
    state.matchCandidates.length = 0;
    state.ownershipClaims.length = 0;
    state.handovers.length = 0;
    state.notifications.length = 0;
    state.auditLogs.length = 0;
  };

  const hydrateReport = (report: any, include?: any) => {
    if (!report) return null;
    const copy = { ...report };
    if (include?.author) {
      const author = state.users.find((u) => u.id === report.authorId);
      copy.author = author
        ? { id: author.id, name: author.name }
        : { id: report.authorId, name: 'Unknown' };
    }
    if (include?.images) {
      copy.images = state.itemImages
        .filter((img) => img.reportId === report.id)
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }
    if (include?.embedding) {
      copy.embedding = state.itemEmbeddings.find((e) => e.reportId === report.id) ?? null;
    }
    return copy;
  };

  const hydrateClaim = (claim: any, spec?: { include?: any; select?: any }) => {
    if (!claim) return null;
    const hydrated: any = { ...claim };
    const report = state.itemReports.find((r) => r.id === claim.reportId) ?? null;
    const handover = state.handovers.find((h) => h.claimId === claim.id) ?? null;

    if (spec?.include?.report || spec?.select?.report) {
      hydrated.report = report ? { ...report } : null;
    }
    if (spec?.include?.handover || spec?.select?.handover) {
      hydrated.handover = handover ? { ...handover } : null;
    }
    if (spec?.select) {
      return applySelect(hydrated, spec.select);
    }
    return hydrated;
  };

  const hydrateHandover = (handover: any, spec?: { include?: any; select?: any }) => {
    if (!handover) return null;
    const hydrated: any = { ...handover };
    if (spec?.include?.claim) {
      const claim = state.ownershipClaims.find((c) => c.id === handover.claimId) ?? null;
      hydrated.claim = claim ? hydrateClaim(claim, { select: spec.include.claim.select }) : null;
    }
    return spec?.select ? applySelect(hydrated, spec.select) : hydrated;
  };

  const matchesReportWhere = (report: any, where: any = {}): boolean => {
    if (!where) return true;
    if (!matchScalarOrFilter(report.id, where.id)) return false;
    if (!matchScalarOrFilter(report.authorId, where.authorId)) return false;
    if (!matchScalarOrFilter(report.type, where.type)) return false;
    if (!matchScalarOrFilter(report.status, where.status)) return false;
    if (!matchScalarOrFilter(report.category, where.category)) return false;
    if (where.location?.contains) {
      if (!report.location.toLowerCase().includes(where.location.contains.toLowerCase())) {
        return false;
      }
    }
    if (where.occurredAt && !matchScalarOrFilter(report.occurredAt, where.occurredAt)) {
      return false;
    }
    if (Array.isArray(where.OR)) {
      const anyMatch = where.OR.some((clause: any) => matchesReportWhere(report, clause));
      if (!anyMatch) return false;
    }
    if (where.title?.contains) {
      if (!report.title.toLowerCase().includes(where.title.contains.toLowerCase())) return false;
    }
    if (where.description?.contains) {
      if (!report.description.toLowerCase().includes(where.description.contains.toLowerCase())) {
        return false;
      }
    }
    return true;
  };

  const matchesClaimWhere = (claim: any, where: any = {}): boolean => {
    if (!where) return true;
    if (!matchScalarOrFilter(claim.id, where.id)) return false;
    if (!matchScalarOrFilter(claim.reportId, where.reportId)) return false;
    if (!matchScalarOrFilter(claim.claimantId, where.claimantId)) return false;
    if (!matchScalarOrFilter(claim.status, where.status)) return false;
    if (where.handover && 'is' in where.handover) {
      const hasHandover = state.handovers.some((h) => h.claimId === claim.id);
      if (where.handover.is === null && hasHandover) return false;
    }
    if (where.report) {
      const report = state.itemReports.find((r) => r.id === claim.reportId);
      if (!report || !matchesReportWhere(report, where.report)) return false;
    }
    if (Array.isArray(where.OR)) {
      const anyMatch = where.OR.some((clause: any) => matchesClaimWhere(claim, clause));
      if (!anyMatch) return false;
    }
    return true;
  };

  const matchesHandoverWhere = (handover: any, where: any = {}): boolean => {
    if (!where) return true;
    if (!matchScalarOrFilter(handover.id, where.id)) return false;
    if (!matchScalarOrFilter(handover.claimId, where.claimId)) return false;
    if (!matchScalarOrFilter(handover.reportId, where.reportId)) return false;
    if (!matchScalarOrFilter(handover.status, where.status)) return false;
    if (!matchScalarOrFilter(handover.expiresAt, where.expiresAt)) return false;
    if (where.attemptCount && !matchScalarOrFilter(handover.attemptCount, where.attemptCount)) {
      return false;
    }
    return true;
  };

  const matchesCandidateWhere = (m: any, where: any = {}): boolean => {
    if (!where) return true;
    if (!matchScalarOrFilter(m.status, where.status)) return false;
    if (!matchScalarOrFilter(m.sourceReportId, where.sourceReportId)) return false;
    if (!matchScalarOrFilter(m.targetReportId, where.targetReportId)) return false;
    if (where.targetReport) {
      const target = state.itemReports.find((r) => r.id === m.targetReportId);
      if (!target || !matchesReportWhere(target, where.targetReport)) return false;
    }
    if (Array.isArray(where.OR)) {
      const anyMatch = where.OR.some((clause: any) => matchesCandidateWhere(m, clause));
      if (!anyMatch) return false;
    }
    return true;
  };

  const applyData = (record: any, data: any) => {
    const next = { ...record };
    for (const [key, val] of Object.entries(data)) {
      if (val && typeof val === 'object' && 'increment' in val) {
        next[key] = (next[key] ?? 0) + (val as { increment: number }).increment;
      } else if (val !== undefined) {
        next[key] = val;
      }
    }
    next.updatedAt = new Date();
    return next;
  };

  const prismaMock: any = {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    user: {
      findUnique: vi.fn(async ({ where }: any) => {
        if (where.id) return state.users.find((u) => u.id === where.id) ?? null;
        if (where.email) return state.users.find((u) => u.email === where.email) ?? null;
        return null;
      }),
      create: vi.fn(async ({ data, select }: any) => {
        const now = new Date();
        const user = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...data };
        state.users.push(user);
        return applySelect(user, select);
      }),
    },
    session: {
      create: vi.fn(async ({ data }: any) => {
        const session = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
        state.sessions.push(session);
        return { ...session };
      }),
      findUnique: vi.fn(async ({ where, include }: any) => {
        const session = state.sessions.find((s) => s.tokenHash === where.tokenHash);
        if (!session) return null;
        const copy = { ...session };
        if (include?.user) {
          copy.user = state.users.find((u) => u.id === session.userId) ?? null;
        }
        return copy;
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = state.sessions.length;
        state.sessions = state.sessions.filter((s) => s.tokenHash !== where.tokenHash);
        return { count: before - state.sessions.length };
      }),
    },
    itemReport: {
      create: vi.fn(async ({ data, include }: any) => {
        const now = new Date();
        const report = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...data };
        state.itemReports.push(report);
        return hydrateReport(report, include);
      }),
      findUnique: vi.fn(async ({ where, include, select }: any) => {
        const report = state.itemReports.find((r) => r.id === where.id);
        if (!report) return null;
        if (select) return applySelect(report, select);
        return hydrateReport(report, include);
      }),
      findFirst: vi.fn(async ({ where, select }: any) => {
        const report = state.itemReports.find((r) => matchesReportWhere(r, where)) ?? null;
        if (!report) return null;
        return select ? applySelect(report, select) : { ...report };
      }),
      findMany: vi.fn(async ({ where, include, orderBy, skip = 0, take = 50 }: any) => {
        let rows = state.itemReports.filter((r) => matchesReportWhere(r, where));
        if (orderBy?.createdAt === 'desc') {
          rows = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return rows.slice(skip, skip + take).map((r) => hydrateReport(r, include));
      }),
      count: vi.fn(async ({ where }: any) => {
        return state.itemReports.filter((r) => matchesReportWhere(r, where)).length;
      }),
      update: vi.fn(async ({ where, data, include }: any) => {
        const idx = state.itemReports.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error('Record not found');
        state.itemReports[idx] = applyData(state.itemReports[idx], data);
        return hydrateReport(state.itemReports[idx], include);
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < state.itemReports.length; i++) {
          if (matchesReportWhere(state.itemReports[i], where)) {
            state.itemReports[i] = applyData(state.itemReports[i], data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    itemImage: {
      create: vi.fn(async ({ data }: any) => {
        const img = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
        state.itemImages.push(img);
        return { ...img };
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        return state.itemImages.find((img) => img.id === where.id) ?? null;
      }),
      delete: vi.fn(async ({ where }: any) => {
        const idx = state.itemImages.findIndex((img) => img.id === where.id);
        const [removed] = state.itemImages.splice(idx, 1);
        return removed;
      }),
    },
    itemEmbedding: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const idx = state.itemEmbeddings.findIndex((e) => e.reportId === where.reportId);
        const now = new Date();
        if (idx === -1) {
          const rec = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...create };
          state.itemEmbeddings.push(rec);
          return { ...rec };
        }
        state.itemEmbeddings[idx] = { ...state.itemEmbeddings[idx], ...update, updatedAt: now };
        return { ...state.itemEmbeddings[idx] };
      }),
    },
    matchCandidate: {
      findUnique: vi.fn(async ({ where }: any) => {
        const key = where.sourceReportId_targetReportId;
        if (!key) return null;
        return (
          state.matchCandidates.find(
            (m) =>
              m.sourceReportId === key.sourceReportId && m.targetReportId === key.targetReportId
          ) ?? null
        );
      }),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const key = where.sourceReportId_targetReportId;
        const idx = state.matchCandidates.findIndex(
          (m) => m.sourceReportId === key.sourceReportId && m.targetReportId === key.targetReportId
        );
        const now = new Date();
        if (idx === -1) {
          const rec = {
            id: crypto.randomUUID(),
            status: 'SUGGESTED',
            notifiedAt: null,
            createdAt: now,
            updatedAt: now,
            ...create,
          };
          state.matchCandidates.push(rec);
          return { ...rec };
        }
        state.matchCandidates[idx] = {
          ...state.matchCandidates[idx],
          ...update,
          updatedAt: now,
        };
        return { ...state.matchCandidates[idx] };
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < state.matchCandidates.length; i++) {
          if (matchesCandidateWhere(state.matchCandidates[i], where)) {
            state.matchCandidates[i] = applyData(state.matchCandidates[i], data);
            count += 1;
          }
        }
        return { count };
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = state.matchCandidates.length;
        state.matchCandidates = state.matchCandidates.filter((m) => !matchesCandidateWhere(m, where));
        return { count: before - state.matchCandidates.length };
      }),
      count: vi.fn(async ({ where }: any) => {
        return state.matchCandidates.filter((m) => matchesCandidateWhere(m, where)).length;
      }),
      findMany: vi.fn(async ({ where, include, orderBy, skip = 0, take = 50 }: any) => {
        let rows = state.matchCandidates.filter((m) => matchesCandidateWhere(m, where));
        if (orderBy?.totalScore === 'desc') {
          rows = rows.sort((a, b) => b.totalScore - a.totalScore);
        }
        return rows.slice(skip, skip + take).map((m) => {
          const copy = { ...m };
          if (include?.targetReport) {
            const target = state.itemReports.find((r) => r.id === m.targetReportId);
            copy.targetReport = hydrateReport(target, include.targetReport.include);
          }
          return copy;
        });
      }),
    },
    ownershipClaim: {
      create: vi.fn(async ({ data, select, include }: any) => {
        const now = new Date();
        const rec = {
          id: crypto.randomUUID(),
          lostReportId: null,
          supportingEvidence: null,
          requestedInfoPrompt: null,
          additionalDetails: null,
          status: 'PENDING',
          reviewedById: null,
          reviewNotes: null,
          reviewedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.ownershipClaims.push(rec);
        return hydrateClaim(rec, { select, include });
      }),
      findUnique: vi.fn(async ({ where, select, include }: any) => {
        const rec = state.ownershipClaims.find((c) => c.id === where.id);
        return hydrateClaim(rec, { select, include });
      }),
      findUniqueOrThrow: vi.fn(async ({ where, select, include }: any) => {
        const rec = state.ownershipClaims.find((c) => c.id === where.id);
        if (!rec) throw new Error('OwnershipClaim not found');
        return hydrateClaim(rec, { select, include });
      }),
      findFirst: vi.fn(async ({ where, select, include }: any) => {
        const rec = state.ownershipClaims.find((c) => matchesClaimWhere(c, where));
        return hydrateClaim(rec, { select, include });
      }),
      findMany: vi.fn(async ({ where, select, include, orderBy, skip = 0, take = 50 }: any) => {
        let rows = state.ownershipClaims.filter((c) => matchesClaimWhere(c, where));
        if (orderBy?.createdAt === 'desc') {
          rows = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return rows.slice(skip, skip + take).map((c) => hydrateClaim(c, { select, include }));
      }),
      count: vi.fn(async ({ where }: any) => {
        return state.ownershipClaims.filter((c) => matchesClaimWhere(c, where)).length;
      }),
      update: vi.fn(async ({ where, data, select, include }: any) => {
        const idx = state.ownershipClaims.findIndex((c) => c.id === where.id);
        if (idx === -1) throw new Error('OwnershipClaim not found');
        state.ownershipClaims[idx] = applyData(state.ownershipClaims[idx], data);
        return hydrateClaim(state.ownershipClaims[idx], { select, include });
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < state.ownershipClaims.length; i++) {
          if (matchesClaimWhere(state.ownershipClaims[i], where)) {
            state.ownershipClaims[i] = applyData(state.ownershipClaims[i], data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    handover: {
      create: vi.fn(async ({ data }: any) => {
        if (state.handovers.some((h) => h.claimId === data.claimId)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const now = new Date();
        const rec = {
          id: crypto.randomUUID(),
          attemptCount: 0,
          maxAttempts: 5,
          status: 'PENDING',
          verifiedById: null,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.handovers.push(rec);
        return { ...rec };
      }),
      findUnique: vi.fn(async ({ where, include, select }: any) => {
        const rec = state.handovers.find(
          (h) => (where.id && h.id === where.id) || (where.claimId && h.claimId === where.claimId)
        );
        return hydrateHandover(rec, { include, select });
      }),
      findUniqueOrThrow: vi.fn(async ({ where, include, select }: any) => {
        const rec = state.handovers.find(
          (h) => (where.id && h.id === where.id) || (where.claimId && h.claimId === where.claimId)
        );
        if (!rec) throw new Error('Handover not found');
        return hydrateHandover(rec, { include, select });
      }),
      findFirst: vi.fn(async ({ where, include, select }: any) => {
        const rec = state.handovers.find((h) => matchesHandoverWhere(h, where));
        return hydrateHandover(rec, { include, select });
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < state.handovers.length; i++) {
          if (matchesHandoverWhere(state.handovers[i], where)) {
            state.handovers[i] = applyData(state.handovers[i], data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    notification: {
      create: vi.fn(async ({ data }: any) => {
        const rec = {
          id: crypto.randomUUID(),
          isRead: false,
          readAt: null,
          createdAt: new Date(),
          ...data,
        };
        state.notifications.push(rec);
        return { ...rec };
      }),
      findMany: vi.fn(async ({ where, orderBy, take = 50 }: any) => {
        let rows = state.notifications.filter((n) => n.userId === where.userId);
        if (orderBy?.createdAt === 'desc') {
          rows = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return rows.slice(0, take).map((n) => ({ ...n }));
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        return state.notifications.find((n) => n.id === where.id) ?? null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const idx = state.notifications.findIndex((n) => n.id === where.id);
        state.notifications[idx] = { ...state.notifications[idx], ...data };
        return { ...state.notifications[idx] };
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < state.notifications.length; i++) {
          const n = state.notifications[i];
          if (n.userId === where.userId && (where.isRead === undefined || n.isRead === where.isRead)) {
            state.notifications[i] = { ...n, ...data };
            count += 1;
          }
        }
        return { count };
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: any) => {
        const rec = {
          id: crypto.randomUUID(),
          createdAt: new Date(),
          ...data,
        };
        state.auditLogs.push(rec);
        return { ...rec };
      }),
    },
    $transaction: vi.fn(async (fn: any) => {
      // Snapshot state so thrown errors inside $transaction roll back mutations just like PostgreSQL.
      const snapshot = structuredClone(state);
      try {
        return await fn(prismaMock);
      } catch (err) {
        for (const key of Object.keys(state) as Array<keyof StoreState>) {
          state[key].splice(0, state[key].length, ...snapshot[key]);
        }
        throw err;
      }
    }),
  };

  return { prismaMock, state, reset };
}
