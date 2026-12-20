import crypto from 'node:crypto';
import { ClaimStatus, HandoverStatus, MatchStatus, ReportStatus, UserRole } from '@prisma/client';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

const OTP_TTL_MINUTES = 15;
const MAX_OTP_ATTEMPTS = 5;

function generateSixDigitOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

function sanitizeHandover(handover: {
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
}) {
  return {
    id: handover.id,
    claimId: handover.claimId,
    reportId: handover.reportId,
    expiresAt: handover.expiresAt,
    attemptCount: handover.attemptCount,
    maxAttempts: handover.maxAttempts,
    status: handover.status,
    initiatedById: handover.initiatedById,
    verifiedById: handover.verifiedById,
    completedAt: handover.completedAt,
    createdAt: handover.createdAt,
  };
}

export async function initiateHandover(
  claimId: string,
  actorId: string,
  actorRole: UserRole
) {
  const claim = await prisma.ownershipClaim.findUnique({
    where: { id: claimId },
    include: {
      report: {
        select: {
          id: true,
          authorId: true,
          status: true,
        },
      },
      handover: {
        select: { id: true, status: true },
      },
    },
  });

  if (!claim) {
    throw Errors.notFound('Ownership claim not found');
  }

  const isOwner = claim.report.authorId === actorId;
  const isAdmin = actorRole === UserRole.ADMIN;
  if (!isOwner && !isAdmin) {
    throw Errors.forbidden('Only the found report owner or an admin can initiate handover');
  }

  if (claim.status !== ClaimStatus.APPROVED) {
    throw Errors.conflict('Handover can only be initiated for an approved claim');
  }

  if (claim.report.status !== ReportStatus.ACTIVE) {
    throw Errors.conflict('The found report is no longer active');
  }

  if (claim.handover) {
    throw Errors.conflict('Handover has already been initiated for this claim');
  }

  const otp = generateSixDigitOtp();
  const otpHash = await hashPassword(otp);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  try {
    const handover = await prisma.$transaction(async (tx) => {
      const existingForClaim = await tx.handover.findUnique({
        where: { claimId: claim.id },
        select: { id: true },
      });

      if (existingForClaim) {
        throw Errors.conflict('Handover has already been initiated for this claim');
      }

      const activeForReport = await tx.handover.findFirst({
        where: {
          reportId: claim.reportId,
          status: { in: [HandoverStatus.PENDING, HandoverStatus.COMPLETED] },
        },
        select: { id: true },
      });

      if (activeForReport) {
        throw Errors.conflict('An active or completed handover already exists for this report');
      }

      const created = await tx.handover.create({
        data: {
          claimId: claim.id,
          reportId: claim.reportId,
          otpHash,
          expiresAt,
          attemptCount: 0,
          maxAttempts: MAX_OTP_ATTEMPTS,
          status: HandoverStatus.PENDING,
          initiatedById: actorId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          action: 'HANDOVER_INITIATED',
          entityType: 'Handover',
          entityId: created.id,
          metadata: {
            claimId: claim.id,
            reportId: claim.reportId,
            expiresAt: expiresAt.toISOString(),
          },
        },
      });

      return created;
    });

    return {
      handover: sanitizeHandover(handover),
      otp,
    };
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    ) {
      throw Errors.conflict('Handover has already been initiated for this claim');
    }
    throw err;
  }
}

export async function verifyHandoverOtp(
  handoverId: string,
  actorId: string,
  rawOtp: string
) {
  const otp = rawOtp.trim();
  if (!/^\d{6}$/.test(otp)) {
    throw Errors.badRequest('OTP must be a 6-digit numeric code');
  }

  const handover = await prisma.handover.findUnique({
    where: { id: handoverId },
    include: {
      claim: {
        select: {
          id: true,
          claimantId: true,
          lostReportId: true,
          status: true,
          report: {
            select: {
              id: true,
              authorId: true,
              status: true,
            },
          },
        },
      },
    },
  });

  if (!handover) {
    throw Errors.notFound('Handover session not found');
  }

  if (handover.claim.claimantId !== actorId) {
    throw Errors.forbidden('Only the claimant can verify the handover OTP');
  }

  if (handover.status === HandoverStatus.COMPLETED) {
    throw Errors.conflict('Handover has already been completed');
  }

  if (handover.status === HandoverStatus.LOCKED) {
    throw Errors.conflict('Handover is locked due to maximum incorrect OTP attempts');
  }

  if (handover.status === HandoverStatus.EXPIRED) {
    throw Errors.badRequest('Handover OTP has expired');
  }

  if (
    handover.claim.status !== ClaimStatus.APPROVED ||
    handover.claim.report.status !== ReportStatus.ACTIVE
  ) {
    throw Errors.conflict('Handover is no longer eligible for verification');
  }

  // Verify Argon2id OTP hash before opening the write transaction.
  const otpMatches = await verifyPassword(handover.otpHash, otp);
  const now = new Date();

  const txResult = await prisma.$transaction(async (tx) => {
    const current = await tx.handover.findUniqueOrThrow({
      where: { id: handoverId },
    });

    if (current.status !== HandoverStatus.PENDING) {
      return { outcome: 'ALREADY_FINALIZED' as const, status: current.status };
    }

    if (current.expiresAt <= now) {
      const expired = await tx.handover.updateMany({
        where: {
          id: handoverId,
          status: HandoverStatus.PENDING,
        },
        data: { status: HandoverStatus.EXPIRED },
      });

      if (expired.count > 0) {
        await tx.auditLog.create({
          data: {
            actorId,
            action: 'HANDOVER_EXPIRED',
            entityType: 'Handover',
            entityId: handoverId,
            metadata: {
              claimId: handover.claimId,
              reportId: handover.reportId,
            },
          },
        });
      }

      return { outcome: 'EXPIRED' as const };
    }

    if (!otpMatches) {
      const incremented = await tx.handover.updateMany({
        where: {
          id: handoverId,
          status: HandoverStatus.PENDING,
          expiresAt: { gt: now },
          attemptCount: { lt: current.maxAttempts },
        },
        data: {
          attemptCount: { increment: 1 },
        },
      });

      if (incremented.count === 0) {
        return { outcome: 'CONCURRENT_CONFLICT' as const };
      }

      const afterIncrement = await tx.handover.findUniqueOrThrow({
        where: { id: handoverId },
      });

      if (afterIncrement.attemptCount >= afterIncrement.maxAttempts) {
        const locked = await tx.handover.updateMany({
          where: {
            id: handoverId,
            status: HandoverStatus.PENDING,
          },
          data: { status: HandoverStatus.LOCKED },
        });

        if (locked.count > 0) {
          await tx.auditLog.create({
            data: {
              actorId,
              action: 'HANDOVER_LOCKED',
              entityType: 'Handover',
              entityId: handoverId,
              metadata: {
                claimId: handover.claimId,
                reportId: handover.reportId,
                attemptCount: afterIncrement.attemptCount,
              },
            },
          });
        }

        return { outcome: 'LOCKED' as const };
      }

      return {
        outcome: 'INVALID_OTP' as const,
        remainingAttempts: afterIncrement.maxAttempts - afterIncrement.attemptCount,
      };
    }

    const completed = await tx.handover.updateMany({
      where: {
        id: handoverId,
        status: HandoverStatus.PENDING,
        expiresAt: { gt: now },
        attemptCount: { lt: current.maxAttempts },
      },
      data: {
        status: HandoverStatus.COMPLETED,
        verifiedById: actorId,
        completedAt: now,
      },
    });

    if (completed.count === 0) {
      return { outcome: 'CONCURRENT_CONFLICT' as const };
    }

    await tx.itemReport.update({
      where: { id: handover.reportId },
      data: { status: ReportStatus.RESOLVED },
    });

    if (handover.claim.lostReportId) {
      await tx.itemReport.updateMany({
        where: {
          id: handover.claim.lostReportId,
          status: ReportStatus.ACTIVE,
        },
        data: { status: ReportStatus.RESOLVED },
      });
    }

    await tx.matchCandidate.deleteMany({
      where: {
        status: MatchStatus.SUGGESTED,
        OR: [
          { sourceReportId: handover.reportId },
          { targetReportId: handover.reportId },
          ...(handover.claim.lostReportId
            ? [
                { sourceReportId: handover.claim.lostReportId },
                { targetReportId: handover.claim.lostReportId },
              ]
            : []),
        ],
      },
    });

    const recipientIds = Array.from(
      new Set([handover.claim.report.authorId, handover.claim.claimantId])
    );

    await Promise.all(
      recipientIds.map((userId) =>
        tx.notification.create({
          data: {
            userId,
            type: 'HANDOVER_COMPLETED',
            title: 'Handover completed',
            message: 'The item handover has been verified and the report is now resolved.',
            relatedReportId: handover.reportId,
            relatedClaimId: handover.claimId,
          },
        })
      )
    );

    await tx.auditLog.create({
      data: {
        actorId,
        action: 'HANDOVER_COMPLETED',
        entityType: 'Handover',
        entityId: handoverId,
        metadata: {
          claimId: handover.claimId,
          reportId: handover.reportId,
          lostReportId: handover.claim.lostReportId,
        },
      },
    });

    const finalHandover = await tx.handover.findUniqueOrThrow({
      where: { id: handoverId },
    });

    return {
      outcome: 'COMPLETED' as const,
      handover: sanitizeHandover(finalHandover),
    };
  });

  if (txResult.outcome === 'COMPLETED') {
    return txResult.handover;
  }
  if (txResult.outcome === 'EXPIRED') {
    throw Errors.badRequest('Handover OTP has expired');
  }
  if (txResult.outcome === 'LOCKED') {
    throw Errors.conflict('Handover is locked due to maximum incorrect OTP attempts');
  }
  if (txResult.outcome === 'INVALID_OTP') {
    throw Errors.badRequest(
      `Invalid OTP. ${txResult.remainingAttempts} attempt(s) remaining.`
    );
  }
  if (txResult.outcome === 'ALREADY_FINALIZED') {
    if (txResult.status === HandoverStatus.EXPIRED) {
      throw Errors.badRequest('Handover OTP has expired');
    }
    throw Errors.conflict(`Handover is already ${txResult.status.toLowerCase()}`);
  }
  throw Errors.conflict('Handover state changed concurrently; please retry');
}

export async function getHandoverById(
  handoverId: string,
  viewerId: string,
  viewerRole: UserRole
) {
  const handover = await prisma.handover.findUnique({
    where: { id: handoverId },
    include: {
      claim: {
        select: {
          claimantId: true,
          report: { select: { authorId: true } },
        },
      },
    },
  });

  if (!handover) {
    throw Errors.notFound('Handover session not found');
  }

  const isAuthorized =
    viewerRole === UserRole.ADMIN ||
    handover.claim.claimantId === viewerId ||
    handover.claim.report.authorId === viewerId;

  if (!isAuthorized) {
    throw Errors.forbidden('You are not authorized to view this handover');
  }

  return sanitizeHandover(handover);
}
