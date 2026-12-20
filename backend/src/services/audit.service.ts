import { prisma } from '../lib/prisma.js';

export interface CreateAuditLogInput {
    actorId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown>;
}

export async function createAuditLog(input: CreateAuditLogInput) {
    return prisma.auditLog.create({
        data: {
            actorId: input.actorId ?? null,
            action: input.action,
            entityType: input.entityType,
            entityId: input.entityId,
            metadata: input.metadata
                ? JSON.parse(JSON.stringify(input.metadata))
                : undefined,
        },
    });
}