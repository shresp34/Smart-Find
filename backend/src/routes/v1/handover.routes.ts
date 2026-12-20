import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { getHandoverById, verifyHandoverOtp } from '../../services/handover.service.js';

export const handoverRouter = Router();

const handoverIdSchema = z.object({
  id: z.string().uuid(),
});

const verifyOtpSchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code'),
});

handoverRouter.get(
  '/:id',
  requireAuth,
  validate(handoverIdSchema, 'params'),
  async (req, res) => {
    const handover = await getHandoverById(
      req.params.id,
      req.user!.id,
      req.user!.role
    );
    return sendSuccess(res, handover);
  }
);

handoverRouter.post(
  '/:id/verify',
  requireAuth,
  validate(handoverIdSchema, 'params'),
  validate(verifyOtpSchema, 'body'),
  async (req, res) => {
    const handover = await verifyHandoverOtp(
      req.params.id,
      req.user!.id,
      req.body.otp
    );
    return sendSuccess(res, handover);
  }
);
