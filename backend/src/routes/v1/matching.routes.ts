import { Router } from 'express';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  getMatchesForReport,
  refreshMatchesForReport,
} from '../../services/matching.service.js';

export const matchingRouter = Router();

const reportIdParamSchema = z.object({
  id: z.string().uuid(),
});

const matchesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

matchingRouter.get(
  '/reports/:id/matches',
  requireAuth,
  validate(reportIdParamSchema, 'params'),
  validate(matchesQuerySchema, 'query'),
  async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof matchesQuerySchema>;
    const result = await getMatchesForReport(req.params.id, req.user!, query);
    return sendSuccess(res, result.items, 200, result.meta);
  }
);

matchingRouter.post(
  '/reports/:id/matches/refresh',
  requireAuth,
  validate(reportIdParamSchema, 'params'),
  async (req, res) => {
    const report = await prisma.itemReport.findUnique({ where: { id: req.params.id } });
    if (!report) {
      throw Errors.notFound('Report not found');
    }
    if (req.user!.role !== 'ADMIN' && report.authorId !== req.user!.id) {
      throw Errors.forbidden('Only the report author or an admin can refresh matches');
    }
    if (report.status !== 'ACTIVE') {
      throw Errors.badRequest('Matches can only be refreshed for active reports');
    }

    const result = await refreshMatchesForReport(req.params.id, {
      bestEffort: false,
      viewer: req.user,
    });
    return sendSuccess(res, result.candidates);
  }
);
