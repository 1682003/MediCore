import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, allowRoles, AuthRequest } from "../middleware/auth";
import { writeAudit } from "../lib/audit";

const router = Router();

const appointmentSchema = z.object({
  patientId: z.string().uuid(),
  providerId: z.string().uuid(),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
  reason: z.string().optional(),
});

router.use(authenticate);

router.get("/", async (req: AuthRequest, res) => {
  try {
    if (
      !["ADMIN", "RECEPTIONIST", "CLINICIAN", "PATIENT"].includes(
        req.auth?.role ?? ""
      )
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const patientFilter =
      req.auth?.role === "PATIENT"
        ? { patient: { userId: req.auth.userId } }
        : {};

    const appointments = await prisma.appointment.findMany({
      where: patientFilter,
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

    return res.json(appointments);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Unable to retrieve appointments" });
  }
});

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

      if (startAt <= new Date() || endAt <= startAt) {
        return res.status(400).json({
          error: "Appointment must have a future start and valid end time",
        });
      }

      const patient = await prisma.patient.findUnique({
        where: { id: data.patientId },
      });

      if (!patient) {
        return res.status(404).json({ error: "Patient not found" });
      }

      if (
        req.auth?.role === "PATIENT" &&
        patient.userId !== req.auth.userId
      ) {
        return res.status(403).json({ error: "Cannot book for another patient" });
      }

      const provider = await prisma.provider.findUnique({
        where: { id: data.providerId },
      });

      if (!provider || !provider.isAvailable) {
        return res.status(400).json({ error: "Provider unavailable" });
      }

      const conflict = await prisma.appointment.findFirst({
        where: {
          providerId: data.providerId,
          status: {
            notIn: ["CANCELLED", "NO_SHOW"],
          },
          startAt: { lt: endAt },
          endAt: { gt: startAt },
        },
      });

      if (conflict) {
        return res.status(409).json({
          error: "Doctor already has an appointment during this time",
        });
      }

      const appointment = await prisma.appointment.create({
        data: {
          patientId: data.patientId,
          providerId: data.providerId,
          startAt,
          endAt,
          reason: data.reason,
          status: "CONFIRMED",
        },
      });

      await writeAudit(
        req.auth!.userId,
        "CREATE_APPOINTMENT",
        "Appointment",
        appointment.id,
        undefined,
        req.ip
      );

      return res.status(201).json(appointment);
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: "Unable to create appointment" });
    }
  }
);

router.patch(
  "/:id/cancel",
  async (req: AuthRequest, res) => {
    try {
      const appointment = await prisma.appointment.findUnique({
        where: { id: String(req.params.id) },
      });

      if (!appointment) {
        return res.status(404).json({ error: "Appointment not found" });
      }

      if (
        req.auth?.role === "PATIENT" &&
        (
          appointment.patientId === "" ||
          !(await prisma.patient.findFirst({
            where: {
              id: appointment.patientId,
              userId: req.auth.userId,
            },
          }))
        )
      ) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (
        !["PATIENT", "ADMIN", "RECEPTIONIST"].includes(
          req.auth?.role ?? ""
        )
      ) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (["COMPLETED", "CANCELLED"].includes(appointment.status)) {
        return res.status(409).json({
          error: "Appointment cannot be cancelled in its current state",
        });
      }

      const updated = await prisma.appointment.update({
        where: { id: appointment.id },
        data: { status: "CANCELLED" },
      });

      await writeAudit(
        req.auth!.userId,
        "CANCEL_APPOINTMENT",
        "Appointment",
        updated.id,
        undefined,
        req.ip
      );

      return res.json(updated);
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: "Unable to cancel appointment" });
    }
  }
);

export default router;