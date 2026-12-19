import crypto from 'node:crypto';
import { vi } from 'vitest';

export interface StoreState {
  users: any[];
  sessions: any[];
  itemReports: any[];
  itemImages: any[];
  itemEmbeddings: any[];
  matchCandidates: any[];
  notifications: any[];
}

export function createInMemoryPrisma() {
  const state: StoreState = {
    users: [],
    sessions: [],
    itemReports: [],
    itemImages: [],
    itemEmbeddings: [],
    matchCandidates: [],
    notifications: [],
  };

  const reset = () => {
    state.users.length = 0;
    state.sessions.length = 0;
    state.itemReports.length = 0;
    state.itemImages.length = 0;
    state.itemEmbeddings.length = 0;
    state.matchCandidates.length = 0;
    state.notifications.length = 0;
  };

  const hydrateReport = (report: any, include?: any) => {
    if (!report) return null;
    const copy = { ...report };
    if (include?.author) {
      const author = state.users.find((u) => u.id === report.authorId);
      copy.author = author ? { id: author.id, name: author.name } : { id: report.authorId, name: 'Unknown' };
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

  const matchesReportWhere = (report: any, where: any = {}): boolean => {
    if (!where) return true;
    if (where.id?.not && report.id === where.id.not) return false;
    if (typeof where.id === 'string' && report.id !== where.id) return false;
    if (where.authorId && report.authorId !== where.authorId) return false;
    if (where.type && report.type !== where.type) return false;
    if (where.status && report.status !== where.status) return false;
    if (where.category && report.category !== where.category) return false;
    if (where.location?.contains) {
      if (!report.location.toLowerCase().includes(where.location.contains.toLowerCase())) {
        return false;
      }
    }
    if (where.occurredAt) {
      if (where.occurredAt.gte && report.occurredAt < where.occurredAt.gte) return false;
      if (where.occurredAt.lte && report.occurredAt > where.occurredAt.lte) return false;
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
        if (!select) return { ...user };
        const selected: any = {};
        for (const key of Object.keys(select)) {
          if (select[key]) selected[key] = user[key];
        }
        return selected;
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
      findUnique: vi.fn(async ({ where, include }: any) => {
        const report = state.itemReports.find((r) => r.id === where.id);
        return hydrateReport(report, include);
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
        state.itemReports[idx] = {
          ...state.itemReports[idx],
          ...data,
          updatedAt: new Date(),
        };
        return hydrateReport(state.itemReports[idx], include);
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
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = state.matchCandidates.length;
        state.matchCandidates = state.matchCandidates.filter((m) => {
          if (where.status && m.status !== where.status) return true;
          if (typeof where.sourceReportId === 'string' && m.sourceReportId !== where.sourceReportId) {
            return true;
          }
          if (where.sourceReportId?.notIn && where.sourceReportId.notIn.includes(m.sourceReportId)) {
            return true;
          }
          if (typeof where.targetReportId === 'string' && m.targetReportId !== where.targetReportId) {
            return true;
          }
          if (where.targetReportId?.notIn && where.targetReportId.notIn.includes(m.targetReportId)) {
            return true;
          }
          if (Array.isArray(where.OR)) {
            const orMatch = where.OR.some(
              (c: any) =>
                (c.sourceReportId && m.sourceReportId === c.sourceReportId) ||
                (c.targetReportId && m.targetReportId === c.targetReportId)
            );
            if (!orMatch) return true;
          }
          return false;
        });
        return { count: before - state.matchCandidates.length };
      }),
      count: vi.fn(async ({ where }: any) => {
        return state.matchCandidates.filter((m) => {
          if (where.sourceReportId && m.sourceReportId !== where.sourceReportId) return false;
          if (where.status?.in && !where.status.in.includes(m.status)) return false;
          if (where.targetReport) {
            const target = state.itemReports.find((r) => r.id === m.targetReportId);
            if (!target || !matchesReportWhere(target, where.targetReport)) return false;
          }
          return true;
        }).length;
      }),
      findMany: vi.fn(async ({ where, include, orderBy, skip = 0, take = 50 }: any) => {
        let rows = state.matchCandidates.filter((m) => {
          if (where.sourceReportId && m.sourceReportId !== where.sourceReportId) return false;
          if (where.status?.in && !where.status.in.includes(m.status)) return false;
          if (where.targetReport) {
            const target = state.itemReports.find((r) => r.id === m.targetReportId);
            if (!target || !matchesReportWhere(target, where.targetReport)) return false;
          }
          return true;
        });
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
    $transaction: vi.fn(async (fn: any) => fn(prismaMock)),
  };

  return { prismaMock, state, reset };
}
