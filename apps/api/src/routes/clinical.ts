import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, allowRoles, AuthRequest } from "../middleware/auth";

const router = Router();

router.use(authenticate);

const encounterSchema = z.object({
  patientId: z.string().uuid(),
  appointmentId: z.string().uuid().optional(),
  chiefComplaint: z.string().max(1000).optional(),
  clinicalNotes: z.string().max(10000).optional(),
});

const diagnosisSchema = z.object({
  code: z.string().max(50).optional(),
  description: z.string().min(2).max(1000),
});

const prescriptionSchema = z.object({
  medicationName: z.string().min(2).max(200),
  dosage: z.string().min(1).max(100),
  frequency: z.string().min(1).max(100),
  duration: z.string().max(100).optional(),
  instructions: z.string().max(1000).optional(),
});

const labSchema = z.object({
  testName: z.string().min(2).max(200),
});

async function getProvider(userId: string) {
  return prisma.provider.findUnique({
    where: { userId },
    select: { id: true },
  });
}

async function canAccessPatient(
  role: string,
  userId: string,
  patientId: string
) {
  if (role === "ADMIN" || role === "RECEPTIONIST") return true;

  if (role === "NURSE") {
    const assignment = await prisma.nurseAssignment.findUnique({
      where: { nurseUserId_patientId: { nurseUserId: userId, patientId } },
      select: { id: true },
    });
    return !!assignment;
  }
  if (role === "PATIENT") {
    const patient = await prisma.patient.findFirst({
      where: { id: patientId, userId },
      select: { id: true },
    });

    return !!patient;
  }

  if (role === "CLINICIAN") {
    const provider = await getProvider(userId);
    if (!provider) return false;

    const consent = await prisma.consent.findFirst({
      where: {
        patientId,
        type: "TREATMENT",
        status: "GRANTED",
      },
      orderBy: { createdAt: "desc" },
    });

    return !!consent;
  }

  return false;
}

// =====================================================
// ENCOUNTERS
// =====================================================

// List encounters within the authenticated user's scope.
router.get("/encounters", async (req: AuthRequest, res) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;

    let where: any = {};

    if (role === "NURSE") {
      const assignments = await prisma.nurseAssignment.findMany({
        where: { nurseUserId: userId },
        select: { patientId: true },
      });
      where = { patientId: { in: assignments.map((item) => item.patientId) } };
    } else if (role === "PATIENT") {
      where = { patient: { userId } };
    } else if (role === "CLINICIAN") {
      where = { provider: { userId } };
    } else if (!["ADMIN", "RECEPTIONIST"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }
const encounters = await prisma.encounter.findMany({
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
            user: { select: { fullName: true } },
          },
        },
        diagnoses: true,
        prescriptions: true,
        labOrders: true,
      },
      orderBy: { startedAt: "desc" },
      take: 100,
    });

    await prisma.auditLog.create({
      data: {
        actorId: userId,
        action: "LIST_ENCOUNTERS",
        resource: "Encounter",
        details: { role },
        ipAddress: req.ip,
      },
    });

    return res.json(encounters);
  } catch (error) {
    console.error("Encounter list error:", error);
    return res.status(500).json({ error: "Unable to retrieve encounters" });
  }
});

// Create an encounter.
router.post(
  "/encounters",
  allowRoles("CLINICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = encounterSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid encounter information",
          details: parsed.error.flatten(),
        });
      }

      const data = parsed.data;
      const role = req.auth!.role;
      const userId = req.auth!.userId;

      const provider =
        role === "CLINICIAN" ? await getProvider(userId) : null;

      if (role === "CLINICIAN" && !provider) {
        return res.status(403).json({ error: "Provider profile not found" });
      }

      const patient = await prisma.patient.findUnique({
        where: { id: data.patientId },
        select: { id: true },
      });

      if (!patient) {
        return res.status(404).json({ error: "Patient not found" });
      }

      const consent = await prisma.consent.findFirst({
        where: {
          patientId: data.patientId,
          type: "TREATMENT",
          status: "GRANTED",
        },
        orderBy: { createdAt: "desc" },
      });

      if (role === "CLINICIAN" && !consent) {
        return res.status(403).json({
          error: "Active treatment consent is required",
        });
      }

      let appointment: any = null;

      if (data.appointmentId) {
        appointment = await prisma.appointment.findUnique({
          where: { id: data.appointmentId },
        });

        if (
          !appointment ||
          appointment.patientId !== data.patientId ||
          (provider && appointment.providerId !== provider.id)
        ) {
          return res.status(400).json({
            error: "Appointment does not match this patient/provider",
          });
        }

        if (
          ["CANCELLED", "COMPLETED", "NO_SHOW"].includes(appointment.status)
        ) {
          return res.status(409).json({
            error: "Appointment cannot start an encounter",
          });
        }
      }

      const providerId = provider?.id ?? appointment?.providerId;

      if (!providerId) {
        return res.status(400).json({
          error: "An appointment is required when an administrator creates an encounter",
        });
      }

      const encounter = await prisma.$transaction(async (tx) => {
        const created = await tx.encounter.create({
          data: {
            patientId: data.patientId,
            providerId,
            appointmentId: data.appointmentId,
            chiefComplaint: data.chiefComplaint,
            clinicalNotes: data.clinicalNotes,
            status: "OPEN",
          },
        });

        if (data.appointmentId) {
          await tx.appointment.update({
            where: { id: data.appointmentId },
            data: { status: "IN_PROGRESS" },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "CREATE_ENCOUNTER",
            resource: "Encounter",
            resourceId: created.id,
            details: { patientId: data.patientId },
            ipAddress: req.ip,
          },
        });

        return created;
      });

      return res.status(201).json(encounter);
    } catch (error) {
      console.error("Encounter creation error:", error);
      return res.status(500).json({ error: "Unable to create encounter" });
    }
  }
);

// Complete an encounter.
router.patch(
  "/encounters/:id/complete",
  allowRoles("CLINICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const role = req.auth!.role;
      const userId = req.auth!.userId;

      const encounter = await prisma.encounter.findUnique({
        where: { id },
      });

      if (!encounter) {
        return res.status(404).json({ error: "Encounter not found" });
      }

      if (role === "CLINICIAN") {
        const provider = await getProvider(userId);

        if (!provider || provider.id !== encounter.providerId) {
          return res.status(403).json({ error: "Access denied" });
        }
      }

      if (encounter.status !== "OPEN") {
        return res.status(409).json({
          error: "Only open encounters can be completed",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.encounter.update({
          where: { id },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
          },
        });

        if (encounter.appointmentId) {
          await tx.appointment.update({
            where: { id: encounter.appointmentId },
            data: { status: "COMPLETED" },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "COMPLETE_ENCOUNTER",
            resource: "Encounter",
            resourceId: id,
            ipAddress: req.ip,
          },
        });

        return result;
      });

      return res.json(updated);
    } catch (error) {
      console.error("Encounter completion error:", error);
      return res.status(500).json({ error: "Unable to complete encounter" });
    }
  }
);

// Add diagnosis.
router.post(
  "/encounters/:id/diagnoses",
  allowRoles("CLINICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = diagnosisSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid diagnosis",
          details: parsed.error.flatten(),
        });
      }

      const encounterId = String(req.params.id);
      const encounter = await prisma.encounter.findUnique({
        where: { id: encounterId },
      });

      if (!encounter) {
        return res.status(404).json({ error: "Encounter not found" });
      }

      if (encounter.status !== "OPEN") {
        return res.status(409).json({
          error: "Cannot add diagnosis to a non-open encounter",
        });
      }

      if (req.auth!.role === "CLINICIAN") {
        const provider = await getProvider(req.auth!.userId);

        if (!provider || provider.id !== encounter.providerId) {
          return res.status(403).json({ error: "Access denied" });
        }

        const allowed = await canAccessPatient(
          "CLINICIAN",
          req.auth!.userId,
          encounter.patientId
        );

        if (!allowed) {
          return res.status(403).json({ error: "Treatment consent required" });
        }
      }

      const diagnosis = await prisma.diagnosis.create({
        data: {
          encounterId,
          code: parsed.data.code,
          description: parsed.data.description,
        },
      });

      await prisma.auditLog.create({
        data: {
          actorId: req.auth!.userId,
          action: "ADD_DIAGNOSIS",
          resource: "Diagnosis",
          resourceId: diagnosis.id,
          ipAddress: req.ip,
        },
      });

      return res.status(201).json(diagnosis);
    } catch (error) {
      console.error("Diagnosis creation error:", error);
      return res.status(500).json({ error: "Unable to add diagnosis" });
    }
  }
);

// =====================================================
// PRESCRIPTIONS
// =====================================================

router.get("/prescriptions", async (req: AuthRequest, res) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;

    let where: any = {};

    if (role === "PATIENT") {
      where = { patient: { userId } };
    } else if (role === "CLINICIAN") {
      where = { provider: { userId } };
    } else if (!["ADMIN", "RECEPTIONIST"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }
const records = await prisma.medicationOrder.findMany({
      where,
      include: {
        patient: {
          select: { id: true, medicalRecordNo: true },
        },
        provider: {
          select: {
            user: { select: { fullName: true } },
          },
        },
        encounter: {
          select: { id: true, status: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return res.json(records);
  } catch (error) {
    console.error("Prescription list error:", error);
    return res.status(500).json({ error: "Unable to retrieve prescriptions" });
  }
});

router.post(
  "/encounters/:id/prescriptions",
  allowRoles("CLINICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = prescriptionSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid prescription",
          details: parsed.error.flatten(),
        });
      }

      const encounterId = String(req.params.id);
      const encounter = await prisma.encounter.findUnique({
        where: { id: encounterId },
      });

      if (!encounter) {
        return res.status(404).json({ error: "Encounter not found" });
      }

      if (encounter.status !== "OPEN") {
        return res.status(409).json({
          error: "Prescriptions can only be created for open encounters",
        });
      }

      const role = req.auth!.role;
      const userId = req.auth!.userId;

      if (role === "CLINICIAN") {
        const provider = await getProvider(userId);

        if (!provider || provider.id !== encounter.providerId) {
          return res.status(403).json({ error: "Access denied" });
        }

        if (
          !(await canAccessPatient(
            role,
            userId,
            encounter.patientId
          ))
        ) {
          return res.status(403).json({ error: "Treatment consent required" });
        }
      }

      const prescription = await prisma.medicationOrder.create({
        data: {
          patientId: encounter.patientId,
          providerId: encounter.providerId,
          encounterId,
          ...parsed.data,
        },
      });

      await prisma.auditLog.create({
        data: {
          actorId: userId,
          action: "CREATE_PRESCRIPTION",
          resource: "MedicationOrder",
          resourceId: prescription.id,
          ipAddress: req.ip,
        },
      });

      return res.status(201).json(prescription);
    } catch (error) {
      console.error("Prescription creation error:", error);
      return res.status(500).json({ error: "Unable to create prescription" });
    }
  }
);

// =====================================================
// LABORATORY
// =====================================================

router.get("/labs", async (req: AuthRequest, res) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;

    let where: any = {};

    if (role === "NURSE") {
      const assignments = await prisma.nurseAssignment.findMany({
        where: { nurseUserId: userId },
        select: { patientId: true },
      });
      where = { patientId: { in: assignments.map((item) => item.patientId) } };
    } else if (role === "PATIENT") {
      where = { patient: { userId } };
    } else if (role === "CLINICIAN") {
      where = { provider: { userId } };
    } else if (!["ADMIN", "RECEPTIONIST", "LAB_TECHNICIAN"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }
const orders = await prisma.labOrder.findMany({
      where,
      include: {
        results: true,
        patient: {
          select: { id: true, medicalRecordNo: true },
        },
        provider: {
          select: { user: { select: { fullName: true } } },
        },
      },
      orderBy: { orderedAt: "desc" },
      take: 100,
    });

    return res.json(orders);
  } catch (error) {
    console.error("Lab list error:", error);
    return res.status(500).json({ error: "Unable to retrieve lab orders" });
  }
});

router.post(
  "/encounters/:id/labs",
  allowRoles("CLINICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = labSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid lab order",
          details: parsed.error.flatten(),
        });
      }

      const encounterId = String(req.params.id);
      const encounter = await prisma.encounter.findUnique({
        where: { id: encounterId },
      });

      if (!encounter) {
        return res.status(404).json({ error: "Encounter not found" });
      }

      if (encounter.status !== "OPEN") {
        return res.status(409).json({
          error: "Lab orders can only be created for open encounters",
        });
      }

      const role = req.auth!.role;
      const userId = req.auth!.userId;

      if (role === "CLINICIAN") {
        const provider = await getProvider(userId);

        if (!provider || provider.id !== encounter.providerId) {
          return res.status(403).json({ error: "Access denied" });
        }

        if (
          !(await canAccessPatient(
            role,
            userId,
            encounter.patientId
          ))
        ) {
          return res.status(403).json({ error: "Treatment consent required" });
        }
      }

      const order = await prisma.labOrder.create({
        data: {
          patientId: encounter.patientId,
          providerId: encounter.providerId,
          encounterId,
          testName: parsed.data.testName,
        },
      });

      await prisma.auditLog.create({
        data: {
          actorId: userId,
          action: "CREATE_LAB_ORDER",
          resource: "LabOrder",
          resourceId: order.id,
          ipAddress: req.ip,
        },
      });

      return res.status(201).json(order);
    } catch (error) {
      console.error("Lab order creation error:", error);
      return res.status(500).json({ error: "Unable to create lab order" });
    }
  }
);

// Lab status transitions.
router.patch(
  "/labs/:id/status",
  allowRoles("LAB_TECHNICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        status: z.enum(["COLLECTED", "PROCESSING", "COMPLETED", "CANCELLED"]),
      });

      const parsed = schema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid lab status" });
      }

      const id = String(req.params.id);
      const order = await prisma.labOrder.findUnique({ where: { id } });

      if (!order) {
        return res.status(404).json({ error: "Lab order not found" });
      }

      const allowedTransitions: Record<string, string[]> = {
        ORDERED: ["COLLECTED", "CANCELLED"],
        COLLECTED: ["PROCESSING", "CANCELLED"],
        PROCESSING: ["COMPLETED", "CANCELLED"],
        COMPLETED: [],
        CANCELLED: [],
      };

      if (!allowedTransitions[order.status].includes(parsed.data.status)) {
        return res.status(409).json({
          error: `Cannot change lab status from ${order.status} to ${parsed.data.status}`,
        });
      }

      if (
        parsed.data.status === "COMPLETED" &&
        !(await prisma.labResult.findFirst({ where: { labOrderId: id } }))
      ) {
        return res.status(409).json({
          error: "A lab result must be recorded before completion",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.labOrder.update({
          where: { id },
          data: { status: parsed.data.status },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "UPDATE_LAB_STATUS",
            resource: "LabOrder",
            resourceId: id,
            details: { status: parsed.data.status },
            ipAddress: req.ip,
          },
        });

        return result;
      });

      return res.json(updated);
    } catch (error) {
      console.error("Lab status error:", error);
      return res.status(500).json({ error: "Unable to update lab status" });
    }
  }
);

// Record a lab result.
router.post(
  "/labs/:id/results",
  allowRoles("LAB_TECHNICIAN", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        value: z.string().max(500).optional(),
        unit: z.string().max(50).optional(),
        referenceRange: z.string().max(100).optional(),
        notes: z.string().max(1000).optional(),
      });

      const parsed = schema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid lab result",
          details: parsed.error.flatten(),
        });
      }

      if (
        !parsed.data.value &&
        !parsed.data.notes
      ) {
        return res.status(400).json({
          error: "A result value or note is required",
        });
      }

      const id = String(req.params.id);
      const order = await prisma.labOrder.findUnique({ where: { id } });

      if (!order) {
        return res.status(404).json({ error: "Lab order not found" });
      }

      if (!["COLLECTED", "PROCESSING"].includes(order.status)) {
        return res.status(409).json({
          error: "Results can only be recorded for collected or processing orders",
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        const created = await tx.labResult.create({
          data: {
            labOrderId: id,
            ...parsed.data,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "RECORD_LAB_RESULT",
            resource: "LabResult",
            resourceId: created.id,
            details: { labOrderId: id },
            ipAddress: req.ip,
          },
        });

        return created;
      });

      return res.status(201).json(result);
    } catch (error) {
      console.error("Lab result error:", error);
      return res.status(500).json({ error: "Unable to record lab result" });
    }
  }
);

export default router;