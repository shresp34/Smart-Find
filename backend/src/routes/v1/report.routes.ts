import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  attachReportImage,
  authorizeReportImageUpload,
  createReport,
  getReportById,
  getReportImageContent,
  listReports,
  removeReportImage,
  updateReport,
  withdrawReport,
} from '../../services/report.service.js';

export const reportRouter = Router();

const reportTypeSchema = z.enum(['LOST', 'FOUND']);
const categorySchema = z.enum([
  'ELECTRONICS',
  'ID_CARDS',
  'WALLETS',
  'KEYS',
  'BAGS',
  'BOOKS',
  'CLOTHING',
  'ACCESSORIES',
  'OTHER',
]);
const reportStatusSchema = z.enum(['ACTIVE', 'RESOLVED', 'WITHDRAWN']);

const idParamSchema = z.object({
  id: z.string().uuid(),
});

const imageIdParamSchema = z.object({
  id: z.string().uuid(),
  imageId: z.string().uuid(),
});

const MAX_FUTURE_SKEW_MS = 24 * 3600 * 1000;

const occurredAtSchema = z.coerce
  .date()
  .refine((date) => date.getTime() <= Date.now() + MAX_FUTURE_SKEW_MS, {
    message: 'occurredAt cannot be more than 24 hours in the future',
  });

const listReportsQuerySchema = z
  .object({
    q: z.string().max(200).optional(),
    type: reportTypeSchema.optional(),
    category: categorySchema.optional(),
    location: z.string().max(140).optional(),
    status: reportStatusSchema.optional(),
    dateFrom: z.coerce.date().optional(),
    dateTo: z.coerce.date().optional(),
    mine: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(12),
  })
  .refine((data) => !data.dateFrom || !data.dateTo || data.dateFrom <= data.dateTo, {
    message: 'dateFrom must be earlier than or equal to dateTo',
    path: ['dateTo'],
  });

const createReportSchema = z.object({
  type: reportTypeSchema,
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(10).max(2000),
  privateDetails: z.string().trim().max(1000).optional(),
  category: categorySchema,
  location: z.string().trim().min(2).max(140),
  occurredAt: occurredAtSchema,
});

const updateReportSchema = z
  .object({
    title: z.string().trim().min(3).max(140).optional(),
    description: z.string().trim().min(10).max(2000).optional(),
    privateDetails: z.string().trim().max(1000).nullable().optional(),
    category: categorySchema.optional(),
    location: z.string().trim().min(2).max(140).optional(),
    occurredAt: occurredAtSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const uploadUrlSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.coerce.number().int().min(1).max(5 * 1024 * 1024),
});

const attachImageSchema = z.object({
  storagePath: z.string().trim().min(1).max(500),
  publicUrl: z.string().url().optional(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.coerce.number().int().min(1).max(5 * 1024 * 1024),
});

reportRouter.get('/reports', validate(listReportsQuerySchema, 'query'), async (req, res) => {
  const filter = req.validatedQuery as z.infer<typeof listReportsQuerySchema>;
  const result = await listReports(filter, req.user);
  return sendSuccess(res, result.items, 200, result.meta);
});

reportRouter.post('/reports', requireAuth, validate(createReportSchema), async (req, res) => {
  const report = await createReport(req.body, req.user!);
  return sendSuccess(res, report, 201);
});

reportRouter.get('/reports/:id', validate(idParamSchema, 'params'), async (req, res) => {
  const report = await getReportById(req.params.id, req.user);
  return sendSuccess(res, report);
});

reportRouter.patch(
  '/reports/:id',
  requireAuth,
  validate(idParamSchema, 'params'),
  validate(updateReportSchema),
  async (req, res) => {
    const report = await updateReport(req.params.id, req.body, req.user!);
    return sendSuccess(res, report);
  }
);

reportRouter.delete(
  '/reports/:id',
  requireAuth,
  validate(idParamSchema, 'params'),
  async (req, res) => {
    const report = await withdrawReport(req.params.id, req.user!);
    return sendSuccess(res, report);
  }
);

reportRouter.post(
  '/reports/:id/images/upload-url',
  requireAuth,
  validate(idParamSchema, 'params'),
  validate(uploadUrlSchema),
  async (req, res) => {
    const result = await authorizeReportImageUpload(req.params.id, req.body, req.user!);
    return sendSuccess(res, result);
  }
);

reportRouter.post(
  '/reports/:id/images',
  requireAuth,
  validate(idParamSchema, 'params'),
  validate(attachImageSchema),
  async (req, res) => {
    const image = await attachReportImage(req.params.id, req.body, req.user!);
    return sendSuccess(res, image, 201);
  }
);

reportRouter.get(
  '/reports/:id/images/:imageId/content',
  requireAuth,
  validate(imageIdParamSchema, 'params'),
  async (req, res) => {
    const image = await getReportImageContent(
      req.params.id,
      req.params.imageId
    );

    res.setHeader('Content-Type', image.mimeType);
    res.setHeader('Content-Length', image.buffer.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    return res.status(200).send(image.buffer);
  }
);
reportRouter.delete(
  '/reports/:id/images/:imageId',
  requireAuth,
  validate(imageIdParamSchema, 'params'),
  async (req, res) => {
    const result = await removeReportImage(req.params.id, req.params.imageId, req.user!);
    return sendSuccess(res, result);
  }
);
