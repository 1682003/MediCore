import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, allowRoles, AuthRequest } from "../middleware/auth";

const router = Router();

const appointmentSchema = z.object({
  patientId: z.string().uuid(),
  providerId: z.string().uuid(),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
  reason: z.string().max(500).optional(),
});

router.use(authenticate);

// Each role sees only appointments within its permitted scope.
router.get("/", async (req: AuthRequest, res) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;

    let where: any = {};

    if (role === "PATIENT") {
      where = { patient: { userId } };
    } else if (role === "CLINICIAN") {
      where = { provider: { userId } };
    } else if (role === "NURSE") {
      const assignments = await prisma.nurseAssignment.findMany({
        where: { nurseUserId: userId },
        select: { patientId: true },
      });
      where = { patientId: { in: assignments.map((item) => item.patientId) } };
    } else if (!["ADMIN", "RECEPTIONIST"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        patient: {
          select: {
            id: true,
            medicalRecordNo: true,
            user: { select: { fullName: true } },
          },
        },
        provider: {
          select: {
            id: true,
            specialization: true,
            department: { select: { name: true } },
            user: { select: { fullName: true } },
          },
        },
      },
      orderBy: { startAt: "asc" },
      take: 100,
    });

    await prisma.auditLog.create({
      data: {
        actorId: userId,
        action: "LIST_APPOINTMENTS",
        resource: "Appointment",
        details: { role },
        ipAddress: req.ip,
      },
    });

    return res.json(appointments);
  } catch (error) {
    console.error("Appointment list error:", error);
    return res.status(500).json({ error: "Unable to retrieve appointments" });
  }
});

// Booking uses PostgreSQL transaction-scoped advisory locks.
// This serializes competing bookings for the same patient/provider.
router.post(
  "/",
  allowRoles("ADMIN", "RECEPTIONIST", "PATIENT"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = appointmentSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid appointment information",
          details: parsed.error.flatten(),
        });
      }

      const data = parsed.data;
      const startAt = new Date(data.startAt);
      const endAt = new Date(data.endAt);

      if (
        !Number.isFinite(startAt.getTime()) ||
        !Number.isFinite(endAt.getTime()) ||
        startAt <= new Date() ||
        endAt <= startAt
      ) {
        return res.status(400).json({
          error: "Appointment must have a future start and valid end time",
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        // Lock keys are sorted to avoid lock-order deadlocks.
        const lockKeys = [
          `provider:${data.providerId}`,
          `patient:${data.patientId}`,
        ].sort();

        for (const key of lockKeys) {
          await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS locked
          `;
        }

        const patient = await tx.patient.findUnique({
          where: { id: data.patientId },
          select: { id: true, userId: true },
        });

        if (!patient) {
          return { error: "PATIENT_NOT_FOUND" as const };
        }

        if (
          req.auth!.role === "PATIENT" &&
          patient.userId !== req.auth!.userId
        ) {
          return { error: "PATIENT_OWNERSHIP" as const };
        }

        const provider = await tx.provider.findUnique({
          where: { id: data.providerId },
          select: { id: true, isAvailable: true },
        });

        if (!provider || !provider.isAvailable) {
          return { error: "PROVIDER_UNAVAILABLE" as const };
        }

        const conflict = await tx.appointment.findFirst({
          where: {
            status: { notIn: ["CANCELLED", "NO_SHOW"] },
            startAt: { lt: endAt },
            endAt: { gt: startAt },
            OR: [
              { providerId: data.providerId },
              { patientId: data.patientId },
            ],
          },
          select: { id: true },
        });

        if (conflict) {
          return { error: "SCHEDULE_CONFLICT" as const };
        }

        const appointment = await tx.appointment.create({
          data: {
            patientId: data.patientId,
            providerId: data.providerId,
            startAt,
            endAt,
            reason: data.reason,
            status: "CONFIRMED",
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "CREATE_APPOINTMENT",
            resource: "Appointment",
            resourceId: appointment.id,
            details: {
              patientId: data.patientId,
              providerId: data.providerId,
            },
            ipAddress: req.ip,
          },
        });

        return { appointment };
      }, {
        maxWait: 10000,
        timeout: 15000,
      });

      if ("error" in result) {
        if (result.error === "PATIENT_NOT_FOUND") {
          return res.status(404).json({ error: "Patient not found" });
        }

        if (result.error === "PATIENT_OWNERSHIP") {
          return res.status(403).json({ error: "Cannot book for another patient" });
        }

        if (result.error === "PROVIDER_UNAVAILABLE") {
          return res.status(400).json({ error: "Provider unavailable" });
        }

        return res.status(409).json({
          error: "Patient or doctor already has an appointment during this time",
        });
      }

      return res.status(201).json(result.appointment);
    } catch (error) {
      console.error("Appointment creation error:", error);
      return res.status(500).json({ error: "Unable to create appointment" });
    }
  }
);

router.patch("/:id/cancel", async (req: AuthRequest, res) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;
    const appointmentId = String(req.params.id);

    if (!["PATIENT", "ADMIN", "RECEPTIONIST", "CLINICIAN"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }

    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patient: { select: { userId: true } },
        provider: { select: { userId: true } },
      },
    });

    if (!appointment) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    if (role === "PATIENT" && appointment.patient.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }

    if (role === "CLINICIAN" && appointment.provider.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }

    if (["COMPLETED", "CANCELLED", "NO_SHOW"].includes(appointment.status)) {
      return res.status(409).json({
        error: "Appointment cannot be cancelled in its current state",
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.appointment.update({
        where: { id: appointmentId },
        data: { status: "CANCELLED" },
      });

      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: "CANCEL_APPOINTMENT",
          resource: "Appointment",
          resourceId: appointmentId,
          ipAddress: req.ip,
        },
      });

      return changed;
    });

    return res.json(updated);
  } catch (error) {
    console.error("Appointment cancellation error:", error);
    return res.status(500).json({ error: "Unable to cancel appointment" });
  }
});

export default router;


