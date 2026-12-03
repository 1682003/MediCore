import { prisma } from "./prisma";

export async function writeAudit(
  actorId: string | null,
  action: string,
  resource: string,
  resourceId?: string,
  details?: Record<string, unknown>,
  ipAddress?: string
) {
  return prisma.auditLog.create({
    data: {
      actorId,
      action,
      resource,
      resourceId,
      details: details as any,
      ipAddress,
    },
  });
}