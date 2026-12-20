import {
    ClaimStatus,
    HandoverStatus,
    MatchStatus,
    ReportStatus,
    ReportType,
    UserRole,
} from '@prisma/client';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export interface SubmitClaimInput {
    reportId: string;
    claimantId: string;
    lostReportId?: string;
    privateProof: string;
    supportingEvidence?: string;
}

export interface ReviewClaimInput {
    claimId: string;
    reviewerId: string;
    reviewerRole: UserRole;
    decision: 'MORE_INFO_NEEDED' | 'APPROVED' | 'REJECTED';
    reviewNotes?: string;
    requestedInfoPrompt?: string;
}

interface SerializableHandover {
    id: string;
    claimId: string;
    reportId: string;
    expiresAt: Date;
    attemptCount: number;
    maxAttempts: number;
    status: HandoverStatus;
    initiatedById: string;
    verifiedById: string | null;
    completedAt: Date | null;
    createdAt: Date;
}

interface SerializableClaim {
    id: string;
    reportId: string;
    claimantId: string;
    lostReportId: string | null;
    supportingEvidence: string | null;
    requestedInfoPrompt: string | null;
    additionalDetails: string | null;
    status: ClaimStatus;
    reviewedById: string | null;
    reviewNotes: string | null;
    reviewedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    report: {
        id: string;
        authorId: string;
        title?: string;
        type?: ReportType;
        status?: ReportStatus;
    };
    handover?: SerializableHandover | null;
}

function serializeClaim(
    claim: SerializableClaim,
    viewerId: string,
    viewerRole: UserRole
) {
    const isClaimant = claim.claimantId === viewerId;
    const isReportOwner = claim.report.authorId === viewerId;
    const isAdmin = viewerRole === UserRole.ADMIN;

    if (!isClaimant && !isReportOwner && !isAdmin) {
        throw Errors.forbidden('You are not authorized to access this claim');
    }

    // Claimants must never see internal reviewer-only fields; privateProof is never exposed.
    const canSeeReviewerFields = isReportOwner || isAdmin;

    return {
        id: claim.id,
        reportId: claim.reportId,
        claimantId: claim.claimantId,
        lostReportId: claim.lostReportId,
        supportingEvidence: claim.supportingEvidence,
        requestedInfoPrompt: claim.requestedInfoPrompt,
        additionalDetails: claim.additionalDetails,
        status: claim.status,
        reviewedById: canSeeReviewerFields ? claim.reviewedById : null,
        reviewNotes: canSeeReviewerFields ? claim.reviewNotes : null,
        reviewedAt: canSeeReviewerFields ? claim.reviewedAt : null,
        createdAt: claim.createdAt,
        updatedAt: claim.updatedAt,
        ...(claim.handover !== undefined
            ? {
                handover: claim.handover
                    ? {
                        id: claim.handover.id,
                        claimId: claim.handover.claimId,
                        reportId: claim.handover.reportId,
                        expiresAt: claim.handover.expiresAt,
                        attemptCount: claim.handover.attemptCount,
                        maxAttempts: claim.handover.maxAttempts,
                        status: claim.handover.status,
                        initiatedById: claim.handover.initiatedById,
                        verifiedById: claim.handover.verifiedById,
                        completedAt: claim.handover.completedAt,
                        createdAt: claim.handover.createdAt,
                    }
                    : null,
            }
            : {}),
    };
}

const claimSafeSelect = {
    id: true,
    reportId: true,
    claimantId: true,
    lostReportId: true,
    supportingEvidence: true,
    requestedInfoPrompt: true,
    additionalDetails: true,
    status: true,
    reviewedById: true,
    reviewNotes: true,
    reviewedAt: true,
    createdAt: true,
    updatedAt: true,
    report: {
        select: {
            id: true,
            authorId: true,
            title: true,
            type: true,
            status: true,
        },
    },
    handover: {
        select: {
            id: true,
            claimId: true,
            reportId: true,
            expiresAt: true,
            attemptCount: true,
            maxAttempts: true,
            status: true,
            initiatedById: true,
            verifiedById: true,
            completedAt: true,
            createdAt: true,
        },
    },
} as const;

export async function submitOwnershipClaim(input: SubmitClaimInput) {
    const proof = input.privateProof.trim();

    if (proof.length < 10 || proof.length > 2000) {
        throw Errors.badRequest(
            'Ownership proof must contain between 10 and 2000 characters'
        );
    }

    if (input.supportingEvidence && input.supportingEvidence.trim().length > 2000) {
        throw Errors.badRequest('Supporting evidence is too long');
    }

    const report = await prisma.itemReport.findUnique({
        where: { id: input.reportId },
        select: {
            id: true,
            type: true,
            status: true,
            authorId: true,
        },
    });

    if (!report || report.type !== ReportType.FOUND) {
        throw Errors.notFound('Found report not found');
    }

    if (report.status !== ReportStatus.ACTIVE) {
        throw Errors.conflict('This report is no longer active');
    }

    if (report.authorId === input.claimantId) {
        throw Errors.forbidden('You cannot claim your own found report');
    }

    if (input.lostReportId) {
        const lostReport = await prisma.itemReport.findFirst({
            where: {
                id: input.lostReportId,
                authorId: input.claimantId,
                type: ReportType.LOST,
                status: ReportStatus.ACTIVE,
            },
            select: { id: true },
        });

        if (!lostReport) {
            throw Errors.badRequest('Linked lost report must be your own active lost report');
        }
    }

    return prisma.$transaction(async (tx) => {
        const existingClaim = await tx.ownershipClaim.findFirst({
            where: {
                reportId: input.reportId,
                claimantId: input.claimantId,
                status: {
                    in: [
                        ClaimStatus.PENDING,
                        ClaimStatus.MORE_INFO_NEEDED,
                        ClaimStatus.APPROVED,
                    ],
                },
            },
            select: { id: true },
        });

        if (existingClaim) {
            throw Errors.conflict('You already have an active claim for this report');
        }

        const approvedClaim = await tx.ownershipClaim.findFirst({
            where: {
                reportId: input.reportId,
                status: ClaimStatus.APPROVED,
            },
            select: { id: true },
        });

        if (approvedClaim) {
            throw Errors.conflict('This report already has an approved ownership claim');
        }

        const claim = await tx.ownershipClaim.create({
            data: {
                reportId: input.reportId,
                claimantId: input.claimantId,
                lostReportId: input.lostReportId ?? null,
                privateProof: proof,
                supportingEvidence: input.supportingEvidence?.trim() || null,
            },
            select: claimSafeSelect,
        });

        await tx.notification.create({
            data: {
                userId: report.authorId,
                type: 'CLAIM_SUBMITTED',
                title: 'New ownership claim',
                message: 'Someone has submitted an ownership claim for your found item.',
                relatedReportId: report.id,
                relatedClaimId: claim.id,
            },
        });

        await tx.auditLog.create({
            data: {
                actorId: input.claimantId,
                action: 'CLAIM_SUBMITTED',
                entityType: 'OwnershipClaim',
                entityId: claim.id,
                metadata: {
                    reportId: report.id,
                    lostReportId: input.lostReportId ?? null,
                },
            },
        });

        return serializeClaim(claim, input.claimantId, UserRole.STUDENT);
    });
}

export async function reviewOwnershipClaim(input: ReviewClaimInput) {
    const notes = input.reviewNotes?.trim() || null;
    const prompt = input.requestedInfoPrompt?.trim() || null;

    if (input.decision === 'MORE_INFO_NEEDED' && !prompt) {
        throw Errors.badRequest('A prompt is required when requesting more information');
    }

    if (prompt && prompt.length > 1000) {
        throw Errors.badRequest('Requested information prompt is too long');
    }

    if (notes && notes.length > 2000) {
        throw Errors.badRequest('Review notes are too long');
    }

    const notificationDetails = {
        MORE_INFO_NEEDED: {
            type: 'CLAIM_MORE_INFO' as const,
            title: 'More information required',
            message: 'The found item owner has requested additional ownership information.',
            auditAction: 'CLAIM_MORE_INFO',
        },
        APPROVED: {
            type: 'CLAIM_APPROVED' as const,
            title: 'Ownership claim approved',
            message: 'Your ownership claim has been approved. Please arrange the handover.',
            auditAction: 'CLAIM_APPROVED',
        },
        REJECTED: {
            type: 'CLAIM_REJECTED' as const,
            title: 'Ownership claim rejected',
            message: 'Your ownership claim was rejected.',
            auditAction: 'CLAIM_REJECTED',
        },
    }[input.decision];

    return prisma.$transaction(async (tx) => {
        const claim = await tx.ownershipClaim.findUnique({
            where: { id: input.claimId },
            include: {
                report: {
                    select: {
                        id: true,
                        authorId: true,
                        status: true,
                    },
                },
                handover: {
                    select: { id: true },
                },
            },
        });

        if (!claim) {
            throw Errors.notFound('Ownership claim not found');
        }

        const isOwner = claim.report.authorId === input.reviewerId;
        const isAdmin = input.reviewerRole === UserRole.ADMIN;

        if (!isOwner && !isAdmin) {
            throw Errors.forbidden('Only the found report owner or an admin can review this claim');
        }

        if (claim.handover) {
            throw Errors.conflict('Cannot review a claim after handover has started');
        }

        if (
            claim.status !== ClaimStatus.PENDING &&
            claim.status !== ClaimStatus.MORE_INFO_NEEDED
        ) {
            throw Errors.conflict('This claim has already been reviewed');
        }

        if (claim.report.status !== ReportStatus.ACTIVE) {
            throw Errors.conflict('The found report is no longer active');
        }

        if (input.decision === 'APPROVED') {
            const otherApproved = await tx.ownershipClaim.findFirst({
                where: {
                    reportId: claim.reportId,
                    id: { not: claim.id },
                    status: ClaimStatus.APPROVED,
                },
                select: { id: true },
            });

            if (otherApproved) {
                throw Errors.conflict('Another claim for this report is already approved');
            }
        }

        const updated = await tx.ownershipClaim.updateMany({
            where: {
                id: claim.id,
                status: {
                    in: [ClaimStatus.PENDING, ClaimStatus.MORE_INFO_NEEDED],
                },
                handover: { is: null },
            },
            data: {
                status: input.decision,
                reviewedById: input.reviewerId,
                reviewedAt: new Date(),
                reviewNotes: notes,
                requestedInfoPrompt: input.decision === 'MORE_INFO_NEEDED' ? prompt : null,
            },
        });

        if (updated.count === 0) {
            throw Errors.conflict('This claim has already been reviewed or handed over');
        }

        if (input.decision === 'APPROVED' && claim.lostReportId) {
            await tx.matchCandidate.updateMany({
                where: {
                    status: MatchStatus.SUGGESTED,
                    OR: [
                        { sourceReportId: claim.reportId, targetReportId: claim.lostReportId },
                        { sourceReportId: claim.lostReportId, targetReportId: claim.reportId },
                    ],
                },
                data: { status: MatchStatus.CLAIMED },
            });
        }

        const updatedClaim = await tx.ownershipClaim.findUniqueOrThrow({
            where: { id: claim.id },
            select: claimSafeSelect,
        });

        await tx.notification.create({
            data: {
                userId: claim.claimantId,
                type: notificationDetails.type,
                title: notificationDetails.title,
                message: notificationDetails.message,
                relatedReportId: claim.reportId,
                relatedClaimId: claim.id,
            },
        });

        await tx.auditLog.create({
            data: {
                actorId: input.reviewerId,
                action: notificationDetails.auditAction,
                entityType: 'OwnershipClaim',
                entityId: claim.id,
                metadata: {
                    reportId: claim.reportId,
                    decision: input.decision,
                },
            },
        });

        return serializeClaim(updatedClaim, input.reviewerId, input.reviewerRole);
    });
}

export async function submitAdditionalClaimInfo(
    claimId: string,
    claimantId: string,
    additionalDetails: string
) {
    const details = additionalDetails.trim();

    if (details.length < 5 || details.length > 2000) {
        throw Errors.badRequest('Additional information must contain 5 to 2000 characters');
    }

    return prisma.$transaction(async (tx) => {
        const existing = await tx.ownershipClaim.findUnique({
            where: { id: claimId },
            select: { id: true, claimantId: true, status: true },
        });

        if (!existing) {
            throw Errors.notFound('Ownership claim not found');
        }

        if (existing.claimantId !== claimantId) {
            throw Errors.forbidden('Only the claimant can submit additional details');
        }

        const result = await tx.ownershipClaim.updateMany({
            where: {
                id: claimId,
                claimantId,
                status: ClaimStatus.MORE_INFO_NEEDED,
            },
            data: {
                additionalDetails: details,
                status: ClaimStatus.PENDING,
            },
        });

        if (result.count === 0) {
            throw Errors.conflict('This claim cannot accept additional information');
        }

        const claim = await tx.ownershipClaim.findUniqueOrThrow({
            where: { id: claimId },
            select: claimSafeSelect,
        });

        await tx.notification.create({
            data: {
                userId: claim.report.authorId,
                type: 'CLAIM_SUBMITTED',
                title: 'Additional claim information received',
                message: 'The claimant has submitted the additional information you requested.',
                relatedReportId: claim.reportId,
                relatedClaimId: claim.id,
            },
        });

        await tx.auditLog.create({
            data: {
                actorId: claimantId,
                action: 'CLAIM_ADDITIONAL_INFO_SUBMITTED',
                entityType: 'OwnershipClaim',
                entityId: claim.id,
                metadata: { reportId: claim.reportId },
            },
        });

        return serializeClaim(claim, claimantId, UserRole.STUDENT);
    });
}

export async function withdrawOwnershipClaim(claimId: string, claimantId: string) {
    return prisma.$transaction(async (tx) => {
        const existing = await tx.ownershipClaim.findUnique({
            where: { id: claimId },
            select: { id: true, claimantId: true, status: true, reportId: true },
        });

        if (!existing) {
            throw Errors.notFound('Ownership claim not found');
        }

        if (existing.claimantId !== claimantId) {
            throw Errors.forbidden('Only the claimant can withdraw this claim');
        }

        if (
            existing.status !== ClaimStatus.PENDING &&
            existing.status !== ClaimStatus.MORE_INFO_NEEDED
        ) {
            throw Errors.conflict('Cannot withdraw a claim after approval, rejection, or prior withdrawal');
        }

        const updated = await tx.ownershipClaim.updateMany({
            where: {
                id: claimId,
                claimantId,
                status: {
                    in: [ClaimStatus.PENDING, ClaimStatus.MORE_INFO_NEEDED],
                },
            },
            data: {
                status: ClaimStatus.WITHDRAWN,
            },
        });

        if (updated.count === 0) {
            throw Errors.conflict('Claim could not be withdrawn');
        }

        const claim = await tx.ownershipClaim.findUniqueOrThrow({
            where: { id: claimId },
            select: claimSafeSelect,
        });

        await tx.auditLog.create({
            data: {
                actorId: claimantId,
                action: 'CLAIM_WITHDRAWN',
                entityType: 'OwnershipClaim',
                entityId: claim.id,
                metadata: { reportId: claim.reportId },
            },
        });

        return serializeClaim(claim, claimantId, UserRole.STUDENT);
    });
}

export async function listUserClaims(userId: string, userRole: UserRole) {
    const claims = await prisma.ownershipClaim.findMany({
        where: {
            OR: [{ claimantId: userId }, { report: { authorId: userId } }],
        },
        select: claimSafeSelect,
        orderBy: { createdAt: 'desc' },
        take: 100,
    });

    return claims.map((claim) => serializeClaim(claim, userId, userRole));
}

export async function getClaimById(
    claimId: string,
    viewerId: string,
    viewerRole: UserRole
) {
    const claim = await prisma.ownershipClaim.findUnique({
        where: { id: claimId },
        select: claimSafeSelect,
    });

    if (!claim) {
        throw Errors.notFound('Ownership claim not found');
    }

    return serializeClaim(claim, viewerId, viewerRole);
}

export async function listAllClaimsForAdmin(
    adminRole: UserRole,
    adminId: string,
    pagination: { page: number; limit: number }
) {
    if (adminRole !== UserRole.ADMIN) {
        throw Errors.forbidden('Admin privileges required');
    }

    const [total, claims] = await Promise.all([
        prisma.ownershipClaim.count({}),
        prisma.ownershipClaim.findMany({
            where: {},
            select: claimSafeSelect,
            orderBy: { createdAt: 'desc' },
            skip: (pagination.page - 1) * pagination.limit,
            take: pagination.limit,
        }),
    ]);

    return {
        items: claims.map((claim) => serializeClaim(claim, adminId, adminRole)),
        meta: {
            page: pagination.page,
            limit: pagination.limit,
            total,
            totalPages: Math.ceil(total / pagination.limit),
        },
    };
}
