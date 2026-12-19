import type { ItemCategory, ItemReport, ReportType, UserRole } from '@prisma/client';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  CATEGORY_DISPLAY_NAMES,
  serializeReport,
  type ReportWithAuthorAndImages,
} from '../lib/reportSerializer.js';
import { fetchAiHealth, requestEmbeddings } from './aiClient.js';
import { createNotification } from './notification.service.js';

export const MATCH_DISCLAIMER =
  'Similarity scores are heuristic rankings only and do not verify ownership.';

const RELATED_CATEGORY_PAIRS = new Set<string>([
  'ID_CARDS:WALLETS',
  'WALLETS:ID_CARDS',
  'BAGS:WALLETS',
  'WALLETS:BAGS',
  'ACCESSORIES:BAGS',
  'BAGS:ACCESSORIES',
  'ACCESSORIES:ELECTRONICS',
  'ELECTRONICS:ACCESSORIES',
  'ACCESSORIES:KEYS',
  'KEYS:ACCESSORIES',
]);

export function normalizeReportText(report: {
  title: string;
  description: string;
  category: ItemCategory;
}): string {
  const categoryLabel = CATEGORY_DISPLAY_NAMES[report.category] ?? report.category;
  const cleanTitle = report.title.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const cleanDesc = report.description.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return `[${categoryLabel}] ${cleanTitle}. ${cleanDesc}`;
}

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      return 0;
    }
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  const cos = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, cos));
}

export function computeVersionCheckedCosineSimilarity(
  source: { embedding: number[]; modelVersion: string },
  target: { embedding: number[]; modelVersion: string },
  activeModelVersion?: string
): { compatible: true; score: number } | { compatible: false; reason: string } {
  if (source.modelVersion !== target.modelVersion) {
    return {
      compatible: false,
      reason: `Skipped candidate: embedding modelVersion mismatch (source=${source.modelVersion}, target=${target.modelVersion})`,
    };
  }
  if (activeModelVersion && source.modelVersion !== activeModelVersion) {
    return {
      compatible: false,
      reason: `Skipped candidate: embedding modelVersion (${source.modelVersion}) does not match active AI model (${activeModelVersion})`,
    };
  }
  return {
    compatible: true,
    score: cosineSimilarity(source.embedding, target.embedding),
  };
}

export function computeCategoryScore(a: ItemCategory, b: ItemCategory): number {
  if (a === b) return 1.0;
  if (RELATED_CATEGORY_PAIRS.has(`${a}:${b}`)) return 0.35;
  return 0.0;
}

function tokenizeLocation(location: string): Set<string> {
  const stopWords = new Set(['the', 'in', 'at', 'on', 'near', 'by', 'of', 'to', 'and', 'a']);
  const tokens = location
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !stopWords.has(token));
  return new Set(tokens);
}

export function computeLocationScore(locA: string, locB: string): number {
  const normA = locA.toLowerCase().replace(/\s+/g, ' ').trim();
  const normB = locB.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;
  if (normA.includes(normB) || normB.includes(normA)) return 0.75;

  const setA = tokenizeLocation(normA);
  const setB = tokenizeLocation(normB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function computeDateCompatibility(
  source: { type: ReportType; occurredAt: Date },
  target: { type: ReportType; occurredAt: Date }
): { valid: boolean; score: number; diffDays: number } {
  const sourceMs = source.occurredAt.getTime();
  const targetMs = target.occurredAt.getTime();
  if (!Number.isFinite(sourceMs) || !Number.isFinite(targetMs)) {
    return { valid: false, score: 0, diffDays: Infinity };
  }

  if (source.type === target.type) {
    return { valid: false, score: 0, diffDays: Infinity };
  }

  const lostMs = source.type === 'LOST' ? sourceMs : targetMs;
  const foundMs = source.type === 'FOUND' ? sourceMs : targetMs;
  const maxInversionMs = env.MATCH_MAX_DATE_INVERSION_HOURS * 3600 * 1000;

  // An item cannot be found significantly before it was reported lost.
  if (foundMs < lostMs - maxInversionMs) {
    return { valid: false, score: 0, diffDays: Infinity };
  }

  const diffDays = Math.abs(foundMs - lostMs) / 86_400_000;
  const score = Math.exp(-diffDays / 14);
  return {
    valid: true,
    score: Math.max(0, Math.min(1, score)),
    diffDays,
  };
}

export function buildMatchExplanations(params: {
  semanticScore: number;
  categoryScore: number;
  locationScore: number;
  dateScore: number;
  diffDays: number;
  sourceCategory: ItemCategory;
  targetCategory: ItemCategory;
  targetLocation: string;
}): string[] {
  const reasons: string[] = [];

  if (params.semanticScore >= 0.75) {
    reasons.push(
      `High text similarity (${Math.round(params.semanticScore * 100)}% MiniLM cosine)`
    );
  } else if (params.semanticScore >= 0.45) {
    reasons.push(
      `Moderate text similarity (${Math.round(params.semanticScore * 100)}% MiniLM cosine)`
    );
  } else {
    reasons.push(
      `Low text similarity (${Math.round(params.semanticScore * 100)}% MiniLM cosine)`
    );
  }

  if (params.categoryScore === 1) {
    reasons.push(
      `Exact category match (${CATEGORY_DISPLAY_NAMES[params.targetCategory] ?? params.targetCategory})`
    );
  } else if (params.categoryScore > 0) {
    reasons.push(
      `Related categories (${CATEGORY_DISPLAY_NAMES[params.sourceCategory]} & ${CATEGORY_DISPLAY_NAMES[params.targetCategory]})`
    );
  } else {
    reasons.push('Different item categories');
  }

  if (params.locationScore >= 0.75) {
    reasons.push(`Strong location match (${params.targetLocation})`);
  } else if (params.locationScore > 0.25) {
    reasons.push(`Partial location overlap (${params.targetLocation})`);
  } else {
    reasons.push('Different campus locations');
  }

  const roundedDays = Math.round(params.diffDays);
  if (roundedDays <= 1) {
    reasons.push('Reported within ~1 day of each other');
  } else {
    reasons.push(`Reported ${roundedDays} days apart`);
  }

  return reasons;
}

export function getScoringWeights() {
  const wSem = env.MATCH_WEIGHT_SEMANTIC;
  const wCat = env.MATCH_WEIGHT_CATEGORY;
  const wLoc = env.MATCH_WEIGHT_LOCATION;
  const wDate = env.MATCH_WEIGHT_DATE;
  const sum = wSem + wCat + wLoc + wDate;
  if (sum <= 0) {
    return { semantic: 0.65, category: 0.2, location: 0.1, date: 0.05 };
  }
  return {
    semantic: wSem / sum,
    category: wCat / sum,
    location: wLoc / sum,
    date: wDate / sum,
  };
}

export async function resolveActiveAiModelVersion(timeoutMs?: number): Promise<string> {
  const health = await fetchAiHealth(timeoutMs);
  if (!health.model_loaded || !health.model_version?.trim()) {
    throw Errors.serviceUnavailable('AI embedding model is not loaded');
  }

  const activeVersion = health.model_version.trim();
  if (activeVersion !== env.AI_MODEL_VERSION) {
    console.warn(
      `[SmartFind] AI model version drift detected: backend configured="${env.AI_MODEL_VERSION}", ai-service active="${activeVersion}"`
    );
    if (env.AI_STRICT_MODEL_VERSION) {
      throw Errors.serviceUnavailable(
        `AI model version mismatch: expected ${env.AI_MODEL_VERSION}, got ${activeVersion}`
      );
    }
  }

  return activeVersion;
}

async function ensureEmbeddingsForReports(
  reports: Array<
    ItemReport & {
      embedding: { normalizedText: string; modelVersion: string; embedding: number[] } | null;
    }
  >,
  activeModelVersion: string,
  options: { timeoutMs?: number; maxBatches?: number } = {}
): Promise<Map<string, { embedding: number[]; modelVersion: string }>> {
  const result = new Map<string, { embedding: number[]; modelVersion: string }>();
  const staleOrMissing: Array<{ reportId: string; normalizedText: string }> = [];

  for (const report of reports) {
    const normalizedText = normalizeReportText(report);
    if (
      report.embedding &&
      report.embedding.normalizedText === normalizedText &&
      report.embedding.modelVersion === activeModelVersion &&
      report.embedding.embedding.length > 0
    ) {
      result.set(report.id, {
        embedding: report.embedding.embedding,
        modelVersion: report.embedding.modelVersion,
      });
    } else {
      staleOrMissing.push({ reportId: report.id, normalizedText });
    }
  }

  if (staleOrMissing.length === 0) {
    return result;
  }

  const batchSize = 32;
  const maxItems =
    options.maxBatches !== undefined ? options.maxBatches * batchSize : staleOrMissing.length;
  const toEmbed = staleOrMissing.slice(0, maxItems);

  for (let i = 0; i < toEmbed.length; i += batchSize) {
    const batch = toEmbed.slice(i, i + batchSize);
    const embedResponse = await requestEmbeddings(
      batch.map((item) => item.normalizedText),
      options.timeoutMs
    );

    if (embedResponse.model_version !== activeModelVersion) {
      console.warn(
        `[SmartFind] Skipping /embed batch: returned model_version="${embedResponse.model_version}" does not match active "/health" version="${activeModelVersion}"`
      );
      continue;
    }

    await Promise.all(
      batch.map(async (item, idx) => {
        const vector = embedResponse.embeddings[idx];
        const normalizedText = embedResponse.normalized_texts[idx] ?? item.normalizedText;
        await prisma.itemEmbedding.upsert({
          where: { reportId: item.reportId },
          create: {
            reportId: item.reportId,
            modelVersion: embedResponse.model_version,
            normalizedText,
            embedding: vector,
          },
          update: {
            modelVersion: embedResponse.model_version,
            normalizedText,
            embedding: vector,
          },
        });
        result.set(item.reportId, {
          embedding: vector,
          modelVersion: embedResponse.model_version,
        });
      })
    );
  }

  return result;
}

export async function refreshMatchesForReport(
  reportId: string,
  options: {
    bestEffort?: boolean;
    viewer?: { id: string; role: UserRole };
    limit?: number;
    timeoutMs?: number;
    maxEmbedBatches?: number;
  } = {}
) {
  const source = await prisma.itemReport.findUnique({
    where: { id: reportId },
    include: {
      embedding: true,
      author: { select: { id: true, name: true } },
      images: { orderBy: { sortOrder: 'asc' } },
    },
  });

  if (!source) {
    throw Errors.notFound('Report not found');
  }

  if (source.status !== 'ACTIVE') {
    await prisma.matchCandidate.deleteMany({
      where: {
        OR: [{ sourceReportId: source.id }, { targetReportId: source.id }],
        status: 'SUGGESTED',
      },
    });
    if (!options.bestEffort) {
      throw Errors.badRequest('Matches can only be refreshed for active reports');
    }
    return { available: true, candidates: [] };
  }

  const oppositeType: ReportType = source.type === 'LOST' ? 'FOUND' : 'LOST';
  const candidateReports = await prisma.itemReport.findMany({
    where: {
      id: { not: source.id },
      type: oppositeType,
      status: 'ACTIVE',
    },
    include: {
      embedding: true,
      author: { select: { id: true, name: true } },
      images: { orderBy: { sortOrder: 'asc' } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const dateFiltered: Array<{
    report: ReportWithAuthorAndImages & {
      embedding: { normalizedText: string; modelVersion: string; embedding: number[] } | null;
    };
    dateScore: number;
    diffDays: number;
  }> = [];

  for (const candidate of candidateReports) {
    const dateCompat = computeDateCompatibility(source, candidate);
    if (dateCompat.valid) {
      dateFiltered.push({
        report: candidate,
        dateScore: dateCompat.score,
        diffDays: dateCompat.diffDays,
      });
    }
  }

  const effectiveTimeoutMs =
    options.timeoutMs ?? (options.bestEffort ? env.AI_BEST_EFFORT_TIMEOUT_MS : undefined);

  let activeModelVersion: string;
  let embeddingsMap: Map<string, { embedding: number[]; modelVersion: string }>;
  try {
    activeModelVersion = await resolveActiveAiModelVersion(effectiveTimeoutMs);
    embeddingsMap = await ensureEmbeddingsForReports(
      [source, ...dateFiltered.map((entry) => entry.report)],
      activeModelVersion,
      {
        timeoutMs: effectiveTimeoutMs,
        maxBatches: options.maxEmbedBatches,
      }
    );
  } catch (err) {
    if (options.bestEffort) {
      return { available: false, candidates: [], skippedIncompatible: [] };
    }
    throw err;
  }

  const sourceEmbedding = embeddingsMap.get(source.id);
  if (!sourceEmbedding) {
    if (!options.bestEffort) {
      throw Errors.serviceUnavailable(
        `Unable to generate source embedding with active AI model (${activeModelVersion})`
      );
    }
    return { available: false, candidates: [], skippedIncompatible: [] };
  }

  const weights = getScoringWeights();
  const skippedIncompatible: Array<{ reportId: string; reason: string }> = [];
  const scored: Array<{
    target: ReportWithAuthorAndImages;
    semanticScore: number;
    categoryScore: number;
    locationScore: number;
    dateScore: number;
    totalScore: number;
    modelVersion: string;
    explanations: string[];
  }> = [];

  for (const entry of dateFiltered) {
    const targetEmbedding = embeddingsMap.get(entry.report.id);
    if (!targetEmbedding) {
      const reason = entry.report.embedding
        ? `Skipped candidate: cached embedding (${entry.report.embedding.modelVersion}) incompatible with active model (${activeModelVersion})`
        : 'Skipped candidate: embedding unavailable';
      skippedIncompatible.push({ reportId: entry.report.id, reason });
      continue;
    }

    const simCheck = computeVersionCheckedCosineSimilarity(
      sourceEmbedding,
      targetEmbedding,
      activeModelVersion
    );
    if (!simCheck.compatible) {
      console.warn(`[SmartFind] ${simCheck.reason} (candidate=${entry.report.id})`);
      skippedIncompatible.push({ reportId: entry.report.id, reason: simCheck.reason });
      continue;
    }
    const semanticScore = simCheck.score;
    const categoryScore = computeCategoryScore(source.category, entry.report.category);
    const locationScore = computeLocationScore(source.location, entry.report.location);
    const totalScore =
      weights.semantic * semanticScore +
      weights.category * categoryScore +
      weights.location * locationScore +
      weights.date * entry.dateScore;

    if (totalScore < env.MATCH_MIN_SCORE) continue;

    scored.push({
      target: entry.report,
      semanticScore,
      categoryScore,
      locationScore,
      dateScore: entry.dateScore,
      totalScore,
      modelVersion: sourceEmbedding.modelVersion,
      explanations: buildMatchExplanations({
        semanticScore,
        categoryScore,
        locationScore,
        dateScore: entry.dateScore,
        diffDays: entry.diffDays,
        sourceCategory: source.category,
        targetCategory: entry.report.category,
        targetLocation: entry.report.location,
      }),
    });
  }

  scored.sort((a, b) => b.totalScore - a.totalScore);
  const maxStored = Math.min(options.limit ?? 20, 50);
  const topScored = scored.slice(0, maxStored);
  const keepTargetIds = topScored.map((item) => item.target.id);

  // Remove stale SUGGESTED matches in both directions without touching DISMISSED or CLAIMED states.
  await prisma.matchCandidate.deleteMany({
    where: {
      sourceReportId: source.id,
      status: 'SUGGESTED',
      ...(keepTargetIds.length > 0 ? { targetReportId: { notIn: keepTargetIds } } : {}),
    },
  });
  await prisma.matchCandidate.deleteMany({
    where: {
      targetReportId: source.id,
      status: 'SUGGESTED',
      ...(keepTargetIds.length > 0 ? { sourceReportId: { notIn: keepTargetIds } } : {}),
    },
  });

  const persisted = [];
  for (const item of topScored) {
    const existing = await prisma.matchCandidate.findUnique({
      where: {
        sourceReportId_targetReportId: {
          sourceReportId: source.id,
          targetReportId: item.target.id,
        },
      },
    });

    const shouldNotify =
      item.totalScore >= env.MATCH_NOTIFY_THRESHOLD &&
      (!existing || (existing.status === 'SUGGESTED' && existing.notifiedAt === null)) &&
      item.target.authorId !== source.authorId;

    const record = await prisma.matchCandidate.upsert({
      where: {
        sourceReportId_targetReportId: {
          sourceReportId: source.id,
          targetReportId: item.target.id,
        },
      },
      create: {
        sourceReportId: source.id,
        targetReportId: item.target.id,
        semanticScore: item.semanticScore,
        categoryScore: item.categoryScore,
        locationScore: item.locationScore,
        dateScore: item.dateScore,
        totalScore: item.totalScore,
        modelVersion: item.modelVersion,
        notifiedAt: shouldNotify ? new Date() : null,
      },
      update: {
        semanticScore: item.semanticScore,
        categoryScore: item.categoryScore,
        locationScore: item.locationScore,
        dateScore: item.dateScore,
        totalScore: item.totalScore,
        modelVersion: item.modelVersion,
        ...(shouldNotify ? { notifiedAt: new Date() } : {}),
      },
    });

    if (shouldNotify) {
      await createNotification({
        userId: source.authorId,
        type: 'MATCH_FOUND',
        title: 'Potential AI match found',
        message: `A ${item.target.type.toLowerCase()} report "${item.target.title}" matched "${source.title}" (${Math.round(item.totalScore * 100)}% composite score).`,
        relatedReportId: source.id,
      });

      // Keep reciprocal candidate & target author notification in sync without redundant AI calls.
      const reciprocalExisting = await prisma.matchCandidate.findUnique({
        where: {
          sourceReportId_targetReportId: {
            sourceReportId: item.target.id,
            targetReportId: source.id,
          },
        },
      });
      const notifyTargetAuthor =
        !reciprocalExisting ||
        (reciprocalExisting.status === 'SUGGESTED' && reciprocalExisting.notifiedAt === null);

      await prisma.matchCandidate.upsert({
        where: {
          sourceReportId_targetReportId: {
            sourceReportId: item.target.id,
            targetReportId: source.id,
          },
        },
        create: {
          sourceReportId: item.target.id,
          targetReportId: source.id,
          semanticScore: item.semanticScore,
          categoryScore: item.categoryScore,
          locationScore: item.locationScore,
          dateScore: item.dateScore,
          totalScore: item.totalScore,
          modelVersion: item.modelVersion,
          notifiedAt: notifyTargetAuthor ? new Date() : null,
        },
        update: {
          semanticScore: item.semanticScore,
          categoryScore: item.categoryScore,
          locationScore: item.locationScore,
          dateScore: item.dateScore,
          totalScore: item.totalScore,
          modelVersion: item.modelVersion,
          ...(notifyTargetAuthor ? { notifiedAt: new Date() } : {}),
        },
      });

      if (notifyTargetAuthor) {
        await createNotification({
          userId: item.target.authorId,
          type: 'MATCH_FOUND',
          title: 'Potential AI match found',
          message: `A ${source.type.toLowerCase()} report "${source.title}" matched "${item.target.title}" (${Math.round(item.totalScore * 100)}% composite score).`,
          relatedReportId: item.target.id,
        });
      }
    }

    persisted.push({
      id: record.id,
      sourceReportId: record.sourceReportId,
      targetReportId: record.targetReportId,
      semanticScore: record.semanticScore,
      categoryScore: record.categoryScore,
      locationScore: record.locationScore,
      dateScore: record.dateScore,
      totalScore: record.totalScore,
      modelVersion: record.modelVersion,
      status: record.status,
      explanations: item.explanations,
      disclaimer: MATCH_DISCLAIMER,
      targetReport: serializeReport(item.target, options.viewer),
    });
  }

  return { available: true, candidates: persisted, skippedIncompatible };
}

export async function getMatchesForReport(
  reportId: string,
  viewer: { id: string; role: UserRole },
  pagination: { page: number; limit: number }
) {
  const source = await prisma.itemReport.findUnique({ where: { id: reportId } });
  if (!source) {
    throw Errors.notFound('Report not found');
  }
  if (viewer.role !== 'ADMIN' && source.authorId !== viewer.id) {
    throw Errors.forbidden('Only the report author or an admin can view match results');
  }

  if (source.status !== 'ACTIVE') {
    return {
      items: [],
      meta: {
        page: pagination.page,
        limit: pagination.limit,
        total: 0,
        totalPages: 0,
      },
    };
  }

  const where = {
    sourceReportId: reportId,
    status: { in: ['SUGGESTED' as const, 'CLAIMED' as const] },
    targetReport: {
      status: 'ACTIVE' as const,
      type: (source.type === 'LOST' ? 'FOUND' : 'LOST') as ReportType,
    },
  };

  const [total, candidates] = await Promise.all([
    prisma.matchCandidate.count({ where }),
    prisma.matchCandidate.findMany({
      where,
      include: {
        targetReport: {
          include: {
            author: { select: { id: true, name: true } },
            images: { orderBy: { sortOrder: 'asc' } },
          },
        },
      },
      orderBy: { totalScore: 'desc' },
      skip: (pagination.page - 1) * pagination.limit,
      take: pagination.limit,
    }),
  ]);

  const items = candidates.map((candidate) => {
    const dateCompat = computeDateCompatibility(source, candidate.targetReport);
    return {
      id: candidate.id,
      sourceReportId: candidate.sourceReportId,
      targetReportId: candidate.targetReportId,
      semanticScore: candidate.semanticScore,
      categoryScore: candidate.categoryScore,
      locationScore: candidate.locationScore,
      dateScore: candidate.dateScore,
      totalScore: candidate.totalScore,
      modelVersion: candidate.modelVersion,
      status: candidate.status,
      explanations: buildMatchExplanations({
        semanticScore: candidate.semanticScore,
        categoryScore: candidate.categoryScore,
        locationScore: candidate.locationScore,
        dateScore: candidate.dateScore,
        diffDays: dateCompat.diffDays,
        sourceCategory: source.category,
        targetCategory: candidate.targetReport.category,
        targetLocation: candidate.targetReport.location,
      }),
      disclaimer: MATCH_DISCLAIMER,
      targetReport: serializeReport(candidate.targetReport, viewer),
    };
  });

  return {
    items,
    meta: {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
    },
  };
}
