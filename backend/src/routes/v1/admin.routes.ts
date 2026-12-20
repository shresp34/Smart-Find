import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { serializeReport } from '../../lib/reportSerializer.js';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { listAllClaimsForAdmin } from '../../services/claim.service.js';

export const adminRouter = Router();

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

adminRouter.get(
  '/reports',
  requireAuth,
  requireRole('ADMIN'),
  validate(paginationQuerySchema, 'query'),
  async (req, res) => {
    const { page, limit } = req.validatedQuery as z.infer<typeof paginationQuerySchema>;
    const [total, reports] = await Promise.all([
      prisma.itemReport.count({}),
      prisma.itemReport.findMany({
        where: {},
        include: {
          author: { select: { id: true, name: true } },
          images: { orderBy: { sortOrder: 'asc' } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return sendSuccess(
      res,
      reports.map((report) => serializeReport(report, req.user)),
      200,
      {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      }
    );
  }
);

adminRouter.get(
  '/claims',
  requireAuth,
  requireRole('ADMIN'),
  validate(paginationQuerySchema, 'query'),
  async (req, res) => {
    const pagination = req.validatedQuery as z.infer<typeof paginationQuerySchema>;
    const result = await listAllClaimsForAdmin(req.user!.role, req.user!.id, pagination);
    return sendSuccess(res, result.items, 200, result.meta);
  }
);
