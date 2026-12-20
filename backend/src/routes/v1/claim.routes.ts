import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
    getClaimById,
    listUserClaims,
    reviewOwnershipClaim,
    submitAdditionalClaimInfo,
    submitOwnershipClaim,
    withdrawOwnershipClaim,
} from '../../services/claim.service.js';
import { initiateHandover } from '../../services/handover.service.js';

export const claimRouter = Router();

const submitClaimSchema = z.object({
    reportId: z.string().uuid(),
    lostReportId: z.string().uuid().optional(),
    privateProof: z.string().min(10).max(2000),
    supportingEvidence: z.string().max(2000).optional(),
});

const reviewClaimSchema = z.object({
    decision: z.enum(['MORE_INFO_NEEDED', 'APPROVED', 'REJECTED']),
    reviewNotes: z.string().max(2000).optional(),
    requestedInfoPrompt: z.string().max(1000).optional(),
});

const claimIdSchema = z.object({
    id: z.string().uuid(),
});

const additionalInfoSchema = z.object({
    additionalDetails: z.string().min(5).max(2000),
});

claimRouter.post(
    '/',
    requireAuth,
    validate(submitClaimSchema, 'body'),
    async (req, res) => {
        const claim = await submitOwnershipClaim({
            ...req.body,
            claimantId: req.user!.id,
        });

        return sendSuccess(res, claim, 201);
    }
);

claimRouter.get('/me', requireAuth, async (req, res) => {
    const claims = await listUserClaims(req.user!.id, req.user!.role);
    return sendSuccess(res, claims);
});

claimRouter.get(
    '/:id',
    requireAuth,
    validate(claimIdSchema, 'params'),
    async (req, res) => {
        const claim = await getClaimById(req.params.id, req.user!.id, req.user!.role);
        return sendSuccess(res, claim);
    }
);

claimRouter.patch(
    '/:id/review',
    requireAuth,
    validate(claimIdSchema, 'params'),
    validate(reviewClaimSchema, 'body'),
    async (req, res) => {
        const claim = await reviewOwnershipClaim({
            ...req.body,
            claimId: req.params.id,
            reviewerId: req.user!.id,
            reviewerRole: req.user!.role,
        });

        return sendSuccess(res, claim);
    }
);

claimRouter.patch(
    '/:id/additional-info',
    requireAuth,
    validate(claimIdSchema, 'params'),
    validate(additionalInfoSchema, 'body'),
    async (req, res) => {
        const claim = await submitAdditionalClaimInfo(
            req.params.id,
            req.user!.id,
            req.body.additionalDetails
        );

        return sendSuccess(res, claim);
    }
);

claimRouter.post(
    '/:id/withdraw',
    requireAuth,
    validate(claimIdSchema, 'params'),
    async (req, res) => {
        const claim = await withdrawOwnershipClaim(req.params.id, req.user!.id);
        return sendSuccess(res, claim);
    }
);

claimRouter.post(
    '/:id/handover',
    requireAuth,
    validate(claimIdSchema, 'params'),
    async (req, res) => {
        const result = await initiateHandover(
            req.params.id,
            req.user!.id,
            req.user!.role
        );
        return sendSuccess(res, result, 201);
    }
);