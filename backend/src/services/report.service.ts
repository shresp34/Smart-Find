import type { ItemCategory, Prisma, ReportStatus, ReportType, UserRole } from '@prisma/client';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { serializeReport } from '../lib/reportSerializer.js';
import { refreshMatchesForReport } from './matching.service.js';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  createSignedReportImageUpload,
  deleteStoredImage,
  getStoredReportImageContent,
  MAX_IMAGE_SIZE_BYTES,
  MAX_IMAGES_PER_REPORT,
  verifyStoredReportImage,
} from './storage.service.js';

export interface ListReportsFilter {
  q?: string;
  type?: ReportType;
  category?: ItemCategory;
  location?: string;
  status?: ReportStatus;
  dateFrom?: Date;
  dateTo?: Date;
  mine?: boolean;
  page: number;
  limit: number;
}

export interface CreateReportInput {
  type: ReportType;
  title: string;
  description: string;
  privateDetails?: string;
  category: ItemCategory;
  location: string;
  occurredAt: Date;
}

export interface UpdateReportInput {
  title?: string;
  description?: string;
  privateDetails?: string | null;
  category?: ItemCategory;
  location?: string;
  occurredAt?: Date;
}

export async function listReports(
  filter: ListReportsFilter,
  viewer?: { id: string; role: UserRole }
) {
  if (filter.mine && !viewer) {
    throw Errors.unauthorized('Authentication required to filter your own reports');
  }

  const where: Prisma.ItemReportWhereInput = {};
  if (filter.mine && viewer) {
    where.authorId = viewer.id;
    if (filter.status) {
      where.status = filter.status;
    }
  } else {
    where.status = filter.status ?? 'ACTIVE';
  }

  if (filter.type) where.type = filter.type;
  if (filter.category) where.category = filter.category;
  if (filter.location) {
    where.location = { contains: filter.location.trim(), mode: 'insensitive' };
  }
  if (filter.dateFrom || filter.dateTo) {
    where.occurredAt = {
      ...(filter.dateFrom ? { gte: filter.dateFrom } : {}),
      ...(filter.dateTo ? { lte: filter.dateTo } : {}),
    };
  }
  if (filter.q && filter.q.trim()) {
    const query = filter.q.trim();
    where.OR = [
      { title: { contains: query, mode: 'insensitive' } },
      { description: { contains: query, mode: 'insensitive' } },
      { location: { contains: query, mode: 'insensitive' } },
    ];
  }

  const [total, records] = await Promise.all([
    prisma.itemReport.count({ where }),
    prisma.itemReport.findMany({
      where,
      include: {
        author: { select: { id: true, name: true } },
        images: { orderBy: { sortOrder: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (filter.page - 1) * filter.limit,
      take: filter.limit,
    }),
  ]);

  return {
    items: records.map((record) => serializeReport(record, viewer)),
    meta: {
      page: filter.page,
      limit: filter.limit,
      total,
      totalPages: Math.ceil(total / filter.limit),
    },
  };
}

export async function createReport(
  input: CreateReportInput,
  author: { id: string; role: UserRole }
) {
  const created = await prisma.itemReport.create({
    data: {
      type: input.type,
      title: input.title.trim(),
      description: input.description.trim(),
      privateDetails: input.privateDetails?.trim() || null,
      category: input.category,
      location: input.location.trim(),
      occurredAt: input.occurredAt,
      authorId: author.id,
      status: 'ACTIVE',
    },
    include: {
      author: { select: { id: true, name: true } },
      images: { orderBy: { sortOrder: 'asc' } },
    },
  });

  // Best-effort embedding & matching with bounded timeout/batch size so report creation stays responsive.
  await refreshMatchesForReport(created.id, {
    bestEffort: true,
    viewer: author,
    timeoutMs: env.AI_BEST_EFFORT_TIMEOUT_MS,
    maxEmbedBatches: 1,
  }).catch(() => undefined);

  return serializeReport(created, author);
}

export async function getReportById(
  reportId: string,
  viewer?: { id: string; role: UserRole }
) {
  const report = await prisma.itemReport.findUnique({
    where: { id: reportId },
    include: {
      author: { select: { id: true, name: true } },
      images: { orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!report) {
    throw Errors.notFound('Report not found');
  }
  return serializeReport(report, viewer);
}

export async function updateReport(
  reportId: string,
  input: UpdateReportInput,
  actor: { id: string; role: UserRole }
) {
  const existing = await prisma.itemReport.findUnique({ where: { id: reportId } });
  if (!existing) {
    throw Errors.notFound('Report not found');
  }
  if (actor.role !== 'ADMIN' && existing.authorId !== actor.id) {
    throw Errors.forbidden('You can only edit your own reports');
  }
  if (existing.status !== 'ACTIVE' && actor.role !== 'ADMIN') {
    throw Errors.badRequest('Only active reports can be edited');
  }

  const semanticFieldsChanged =
    (input.title !== undefined && input.title.trim() !== existing.title) ||
    (input.description !== undefined && input.description.trim() !== existing.description) ||
    (input.category !== undefined && input.category !== existing.category) ||
    (input.location !== undefined && input.location.trim() !== existing.location) ||
    (input.occurredAt !== undefined &&
      input.occurredAt.getTime() !== existing.occurredAt.getTime());

  const updated = await prisma.itemReport.update({
    where: { id: reportId },
    data: {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.privateDetails !== undefined
        ? { privateDetails: input.privateDetails?.trim() || null }
        : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.location !== undefined ? { location: input.location.trim() } : {}),
      ...(input.occurredAt !== undefined ? { occurredAt: input.occurredAt } : {}),
    },
    include: {
      author: { select: { id: true, name: true } },
      images: { orderBy: { sortOrder: 'asc' } },
    },
  });

  if (semanticFieldsChanged && updated.status === 'ACTIVE') {
    await refreshMatchesForReport(updated.id, {
      bestEffort: true,
      viewer: actor,
      timeoutMs: env.AI_BEST_EFFORT_TIMEOUT_MS,
      maxEmbedBatches: 1,
    }).catch(() => undefined);
  }

  return serializeReport(updated, actor);
}

export async function withdrawReport(
  reportId: string,
  actor: { id: string; role: UserRole }
) {
  const existing = await prisma.itemReport.findUnique({ where: { id: reportId } });
  if (!existing) {
    throw Errors.notFound('Report not found');
  }
  if (actor.role !== 'ADMIN' && existing.authorId !== actor.id) {
    throw Errors.forbidden('You can only withdraw your own reports');
  }
  if (existing.status === 'RESOLVED') {
    throw Errors.badRequest('Resolved reports cannot be withdrawn');
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.matchCandidate.deleteMany({
      where: {
        OR: [{ sourceReportId: reportId }, { targetReportId: reportId }],
        status: 'SUGGESTED',
      },
    });
    return tx.itemReport.update({
      where: { id: reportId },
      data: { status: 'WITHDRAWN' },
      include: {
        author: { select: { id: true, name: true } },
        images: { orderBy: { sortOrder: 'asc' } },
      },
    });
  });

  return serializeReport(updated, actor);
}

export async function authorizeReportImageUpload(
  reportId: string,
  input: { fileName: string; mimeType: string; sizeBytes: number },
  actor: { id: string; role: UserRole }
) {
  const report = await prisma.itemReport.findUnique({
    where: { id: reportId },
    include: { images: true },
  });
  if (!report) {
    throw Errors.notFound('Report not found');
  }
  if (actor.role !== 'ADMIN' && report.authorId !== actor.id) {
    throw Errors.forbidden('You can only upload images to your own reports');
  }
  if (report.status !== 'ACTIVE') {
    throw Errors.badRequest('Images can only be uploaded to active reports');
  }
  if (report.images.length >= MAX_IMAGES_PER_REPORT) {
    throw Errors.badRequest(`Maximum of ${MAX_IMAGES_PER_REPORT} images per report exceeded`);
  }

  return createSignedReportImageUpload(
    reportId,
    input.fileName,
    input.mimeType,
    input.sizeBytes
  );
}

export async function attachReportImage(
  reportId: string,
  input: { storagePath: string; publicUrl?: string; mimeType: string; sizeBytes: number },
  actor: { id: string; role: UserRole }
) {
  const report = await prisma.itemReport.findUnique({
    where: { id: reportId },
    include: { images: true },
  });
  if (!report) {
    throw Errors.notFound('Report not found');
  }
  if (actor.role !== 'ADMIN' && report.authorId !== actor.id) {
    throw Errors.forbidden('You can only modify your own reports');
  }
  if (report.status !== 'ACTIVE') {
    throw Errors.badRequest('Images can only be added to active reports');
  }
  if (report.images.length >= MAX_IMAGES_PER_REPORT) {
    throw Errors.badRequest(`Maximum of ${MAX_IMAGES_PER_REPORT} images per report exceeded`);
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.has(input.mimeType)) {
    throw Errors.badRequest('Unsupported image MIME type');
  }
  if (input.sizeBytes <= 0 || input.sizeBytes > MAX_IMAGE_SIZE_BYTES) {
    throw Errors.badRequest('Image size must be between 1 byte and 5 MB');
  }
  await verifyStoredReportImage(
    input.storagePath,
    reportId,
    input.mimeType,
    input.sizeBytes
  );
  const nextSortOrder =
    report.images.length === 0
      ? 0
      : Math.max(...report.images.map((img) => img.sortOrder)) + 1;

  return prisma.itemImage.create({
    data: {
      reportId,
      storagePath: input.storagePath,
      publicUrl: input.publicUrl ?? null,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sortOrder: nextSortOrder,
    },
  });
}

export async function removeReportImage(
  reportId: string,
  imageId: string,
  actor: { id: string; role: UserRole }
) {
  const report = await prisma.itemReport.findUnique({ where: { id: reportId } });
  if (!report) {
    throw Errors.notFound('Report not found');
  }
  if (actor.role !== 'ADMIN' && report.authorId !== actor.id) {
    throw Errors.forbidden('You can only modify your own reports');
  }
  if (report.status !== 'ACTIVE') {
    throw Errors.badRequest('Images can only be removed from active reports');
  }

  const image = await prisma.itemImage.findUnique({ where: { id: imageId } });
  if (!image || image.reportId !== reportId) {
    throw Errors.notFound('Image not found on this report');
  }

  await prisma.itemImage.delete({ where: { id: imageId } });
  await deleteStoredImage(image.storagePath);
  return { deleted: true as const };
}
export async function getReportImageContent(
  reportId: string,
  imageId: string
) {
  const image = await prisma.itemImage.findFirst({
    where: { id: imageId, reportId },
  });

  if (!image) {
    throw Errors.notFound('Image not found');
  }

  return getStoredReportImageContent(image.storagePath, reportId);
}