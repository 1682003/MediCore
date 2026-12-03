import { Router } from "express";
import { randomUUID } from "crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  authenticate,
  allowRoles,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

router.use(authenticate);

// =====================================================
// SHARED ACCESS HELPERS
// =====================================================

async function canAccessPatient(
  role: string,
  userId: string,
  patientId: string
) {
  if (["ADMIN", "RECEPTIONIST", "BILLING", "LAB_TECHNICIAN"].includes(role)) {
    return true;
  }

  if (role === "PATIENT") {
    const patient = await prisma.patient.findFirst({
      where: { id: patientId, userId },
      select: { id: true },
    });

    return !!patient;
  }

  if (role === "CLINICIAN") {
    const provider = await prisma.provider.findUnique({
      where: { userId },
      select: { id: true },
    });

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
// BILLING AND INVOICES
// =====================================================

const invoiceSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid().optional(),
  dueAt: z.string().datetime().optional(),
  items: z.array(
    z.object({
      description: z.string().min(2).max(300),
      quantity: z.number().int().min(1).max(1000),
      unitPrice: z.number().finite().min(0).max(10000000),
    })
  ).min(1).max(50),
});

router.get(
  "/billing/invoices",
  allowRoles("ADMIN", "BILLING", "RECEPTIONIST", "PATIENT"),
  async (req: AuthRequest, res) => {
    try {
      const role = req.auth!.role;
      const userId = req.auth!.userId;

      const where =
        role === "PATIENT"
          ? { patient: { userId } }
          : {};

      const invoices = await prisma.invoice.findMany({
        where,
        include: {
          patient: {
            select: {
              id: true,
              medicalRecordNo: true,
              user: { select: { fullName: true } },
            },
          },
          items: true,
          encounter: {
            select: { id: true, status: true },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      await prisma.auditLog.create({
        data: {
          actorId: userId,
          action: "LIST_INVOICES",
          resource: "Invoice",
          details: { role },
          ipAddress: req.ip,
        },
      });

      return res.json(invoices);
    } catch (error) {
      console.error("Invoice list error:", error);
      return res.status(500).json({ error: "Unable to retrieve invoices" });
    }
  }
);

router.post(
  "/billing/invoices",
  allowRoles("ADMIN", "BILLING"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = invoiceSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid invoice information",
          details: parsed.error.flatten(),
        });
      }

      const data = parsed.data;

      const patient = await prisma.patient.findUnique({
        where: { id: data.patientId },
        select: { id: true },
      });

      if (!patient) {
        return res.status(404).json({ error: "Patient not found" });
      }

      if (data.encounterId) {
        const encounter = await prisma.encounter.findUnique({
          where: { id: data.encounterId },
          select: { id: true, patientId: true },
        });

        if (!encounter || encounter.patientId !== data.patientId) {
          return res.status(400).json({
            error: "Encounter does not belong to this patient",
          });
        }

        const existing = await prisma.invoice.findUnique({
          where: { encounterId: data.encounterId },
        });

        if (existing) {
          return res.status(409).json({
            error: "An invoice already exists for this encounter",
          });
        }
      }

      const totalAmount = data.items.reduce(
        (sum, item) => sum + item.quantity * item.unitPrice,
        0
      );

      if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
        return res.status(400).json({ error: "Invalid invoice total" });
      }

      const invoice = await prisma.$transaction(async (tx) => {
        const created = await tx.invoice.create({
          data: {
            patientId: data.patientId,
            encounterId: data.encounterId,
            invoiceNo: `MC-${Date.now()}-${randomUUID().slice(0, 8)}`,
            totalAmount,
            dueAt: data.dueAt ? new Date(data.dueAt) : undefined,
            status: "DRAFT",
            items: {
              create: data.items,
            },
          },
          include: { items: true },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "CREATE_INVOICE",
            resource: "Invoice",
            resourceId: created.id,
            details: { totalAmount },
            ipAddress: req.ip,
          },
        });

        return created;
      });

      return res.status(201).json(invoice);
    } catch (error) {
      console.error("Invoice creation error:", error);
      return res.status(500).json({ error: "Unable to create invoice" });
    }
  }
);

// Issue a draft invoice.
router.patch(
  "/billing/invoices/:id/issue",
  allowRoles("ADMIN", "BILLING"),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);

      const invoice = await prisma.invoice.findUnique({
        where: { id },
      });

      if (!invoice) {
        return res.status(404).json({ error: "Invoice not found" });
      }

      if (invoice.status !== "DRAFT") {
        return res.status(409).json({
          error: "Only draft invoices can be issued",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.invoice.update({
          where: { id },
          data: {
            status: "ISSUED",
            issuedAt: new Date(),
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "ISSUE_INVOICE",
            resource: "Invoice",
            resourceId: id,
            ipAddress: req.ip,
          },
        });

        return result;
      });

      return res.json(updated);
    } catch (error) {
      console.error("Invoice issue error:", error);
      return res.status(500).json({ error: "Unable to issue invoice" });
    }
  }
);

// Record full payment confirmation.
router.patch(
  "/billing/invoices/:id/mark-paid",
  allowRoles("ADMIN", "BILLING"),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        paymentReference: z.string().min(3).max(150),
      });

      const parsed = schema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "A valid payment reference is required",
        });
      }

      const id = String(req.params.id);

      const invoice = await prisma.invoice.findUnique({
        where: { id },
      });

      if (!invoice) {
        return res.status(404).json({ error: "Invoice not found" });
      }

      if (!["ISSUED", "PARTIALLY_PAID", "OVERDUE"].includes(invoice.status)) {
        return res.status(409).json({
          error: "Invoice cannot be marked paid in its current state",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.invoice.update({
          where: { id },
          data: { status: "PAID" },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "MARK_INVOICE_PAID",
            resource: "Invoice",
            resourceId: id,
            details: {
              paymentReference: parsed.data.paymentReference,
              amount: invoice.totalAmount.toString(),
            },
            ipAddress: req.ip,
          },
        });

        return result;
      });

      return res.json(updated);
    } catch (error) {
      console.error("Payment update error:", error);
      return res.status(500).json({ error: "Unable to update payment status" });
    }
  }
);

// =====================================================
// PATIENT CONSENT
// =====================================================

const consentSchema = z.object({
  type: z.enum([
    "DATA_PROCESSING",
    "TREATMENT",
    "DATA_SHARING",
    "RESEARCH",
  ]),
  purpose: z.string().min(3).max(500),
});

router.get("/consents", async (req: AuthRequest, res) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;

    let where: any = {};

    if (role === "PATIENT") {
      where = { patient: { userId } };
    } else if (!["ADMIN", "RECEPTIONIST"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }

    const records = await prisma.consent.findMany({
      where,
      include: {
        patient: {
          select: {
            id: true,
            medicalRecordNo: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    return res.json(records);
  } catch (error) {
    console.error("Consent list error:", error);
    return res.status(500).json({ error: "Unable to retrieve consent records" });
  }
});

// Patient grants consent for their own record.
router.post(
  "/consents",
  allowRoles("PATIENT"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = consentSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid consent information",
          details: parsed.error.flatten(),
        });
      }

      const patient = await prisma.patient.findUnique({
        where: { userId: req.auth!.userId },
        select: { id: true },
      });

      if (!patient) {
        return res.status(404).json({ error: "Patient profile not found" });
      }

      const consent = await prisma.$transaction(async (tx) => {
        await tx.consent.updateMany({
          where: {
            patientId: patient.id,
            type: parsed.data.type,
            status: "GRANTED",
          },
          data: {
            status: "REVOKED",
            revokedAt: new Date(),
          },
        });

        const created = await tx.consent.create({
          data: {
            patientId: patient.id,
            type: parsed.data.type,
            purpose: parsed.data.purpose,
            status: "GRANTED",
            grantedAt: new Date(),
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "GRANT_CONSENT",
            resource: "Consent",
            resourceId: created.id,
            details: { type: parsed.data.type },
            ipAddress: req.ip,
          },
        });

        return created;
      });

      return res.status(201).json(consent);
    } catch (error) {
      console.error("Consent creation error:", error);
      return res.status(500).json({ error: "Unable to grant consent" });
    }
  }
);

// Patient or administrator revokes consent.
router.patch(
  "/consents/:id/revoke",
  allowRoles("PATIENT", "ADMIN"),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);

      const consent = await prisma.consent.findUnique({
        where: { id },
        include: {
          patient: {
            select: { userId: true },
          },
        },
      });

      if (!consent) {
        return res.status(404).json({ error: "Consent not found" });
      }

      if (
        req.auth!.role === "PATIENT" &&
        consent.patient.userId !== req.auth!.userId
      ) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (consent.status !== "GRANTED") {
        return res.status(409).json({
          error: "Only granted consent can be revoked",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.consent.update({
          where: { id },
          data: {
            status: "REVOKED",
            revokedAt: new Date(),
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "REVOKE_CONSENT",
            resource: "Consent",
            resourceId: id,
            details: { type: consent.type },
            ipAddress: req.ip,
          },
        });

        return result;
      });

      return res.json(updated);
    } catch (error) {
      console.error("Consent revocation error:", error);
      return res.status(500).json({ error: "Unable to revoke consent" });
    }
  }
);

// =====================================================
// FHIR R4 RESOURCE EXPORT
// =====================================================

const FHIR_BASE = "http://localhost:4001/api/v1/fhir";

function patientResource(patient: any) {
  return {
    resourceType: "Patient",
    id: patient.id,
    identifier: [
      {
        system: "urn:medicore:mrn",
        value: patient.medicalRecordNo,
      },
    ],
    name: patient.user
      ? [{ text: patient.user.fullName }]
      : [],
    gender: patient.gender?.toLowerCase(),
    birthDate: patient.dateOfBirth.toISOString().slice(0, 10),
    telecom: patient.phone
      ? [{ system: "phone", value: patient.phone }]
      : [],
    address: patient.address
      ? [{ text: patient.address }]
      : [],
  };
}

router.get("/fhir/Patient/:id", async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);

    const patient = await prisma.patient.findUnique({
      where: { id },
      include: {
        user: { select: { fullName: true } },
      },
    });

    if (!patient) {
      return res.status(404).json({ error: "Patient not found" });
    }

    const allowed = await canAccessPatient(
      req.auth!.role,
      req.auth!.userId,
      id
    );

    if (!allowed) {
      return res.status(403).json({ error: "Access denied" });
    }

    await prisma.auditLog.create({
      data: {
        actorId: req.auth!.userId,
        action: "FHIR_READ_PATIENT",
        resource: "Patient",
        resourceId: id,
        ipAddress: req.ip,
      },
    });

    return res.json(patientResource(patient));
  } catch (error) {
    console.error("FHIR patient error:", error);
    return res.status(500).json({ error: "Unable to export patient" });
  }
});

router.get("/fhir/Appointment/:id", async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);

    const appointment = await prisma.appointment.findUnique({
      where: { id },
      include: {
        patient: {
          include: { user: { select: { fullName: true } } },
        },
        provider: {
          include: { user: { select: { fullName: true } } },
        },
      },
    });

    if (!appointment) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    const role = req.auth!.role;
    const userId = req.auth!.userId;

    const allowed =
      ["ADMIN", "RECEPTIONIST"].includes(role) ||
      (role === "PATIENT" && appointment.patient.userId === userId) ||
      (role === "CLINICIAN" && appointment.provider.userId === userId);

    if (!allowed) {
      return res.status(403).json({ error: "Access denied" });
    }

    return res.json({
      resourceType: "Appointment",
      id: appointment.id,
      status: appointment.status.toLowerCase(),
      description: appointment.reason,
      start: appointment.startAt.toISOString(),
      end: appointment.endAt.toISOString(),
      participant: [
        {
          actor: {
            reference: `Patient/${appointment.patientId}`,
            display: appointment.patient.user?.fullName,
          },
          status: "accepted",
        },
        {
          actor: {
            reference: `Practitioner/${appointment.providerId}`,
            display: appointment.provider.user?.fullName,
          },
          status: "accepted",
        },
      ],
    });
  } catch (error) {
    console.error("FHIR appointment error:", error);
    return res.status(500).json({ error: "Unable to export appointment" });
  }
});

router.get("/fhir/Encounter/:id", async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);

    const encounter = await prisma.encounter.findUnique({
      where: { id },
      include: {
        patient: {
          include: { user: { select: { fullName: true } } },
        },
        provider: {
          include: { user: { select: { fullName: true } } },
        },
      },
    });

    if (!encounter) {
      return res.status(404).json({ error: "Encounter not found" });
    }

    const role = req.auth!.role;
    const userId = req.auth!.userId;

    const allowed =
      ["ADMIN", "RECEPTIONIST"].includes(role) ||
      (role === "PATIENT" && encounter.patient.userId === userId) ||
      (
        role === "CLINICIAN" &&
        encounter.provider.userId === userId &&
        await canAccessPatient(role, userId, encounter.patientId)
      );

    if (!allowed) {
      return res.status(403).json({ error: "Access denied" });
    }

    return res.json({
      resourceType: "Encounter",
      id: encounter.id,
      status: encounter.status === "OPEN"
        ? "in-progress"
        : encounter.status === "COMPLETED"
          ? "finished"
          : "cancelled",
      subject: {
        reference: `Patient/${encounter.patientId}`,
        display: encounter.patient.user?.fullName,
      },
      participant: [
        {
          individual: {
            reference: `Practitioner/${encounter.providerId}`,
            display: encounter.provider.user?.fullName,
          },
        },
      ],
      period: {
        start: encounter.startedAt.toISOString(),
        end: encounter.completedAt?.toISOString(),
      },
      reasonCode: encounter.chiefComplaint
        ? [{ text: encounter.chiefComplaint }]
        : [],
    });
  } catch (error) {
    console.error("FHIR encounter error:", error);
    return res.status(500).json({ error: "Unable to export encounter" });
  }
});

// LabResult exported as FHIR Observation.
router.get("/fhir/Observation/:id", async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);

    const result = await prisma.labResult.findUnique({
      where: { id },
      include: {
        labOrder: {
          include: {
            patient: {
              include: { user: { select: { fullName: true } } },
            },
            provider: {
              include: { user: { select: { fullName: true } } },
            },
          },
        },
      },
    });

    if (!result) {
      return res.status(404).json({ error: "Observation not found" });
    }

    const order = result.labOrder;
    const role = req.auth!.role;
    const userId = req.auth!.userId;

    const allowed =
      ["ADMIN", "RECEPTIONIST", "LAB_TECHNICIAN"].includes(role) ||
      (role === "PATIENT" && order.patient.userId === userId) ||
      (
        role === "CLINICIAN" &&
        order.provider.userId === userId &&
        await canAccessPatient(role, userId, order.patientId)
      );

    if (!allowed) {
      return res.status(403).json({ error: "Access denied" });
    }

    return res.json({
      resourceType: "Observation",
      id: result.id,
      status: order.status === "COMPLETED" ? "final" : "preliminary",
      code: {
        text: order.testName,
      },
      subject: {
        reference: `Patient/${order.patientId}`,
        display: order.patient.user?.fullName,
      },
      effectiveDateTime: result.recordedAt.toISOString(),
      valueString: result.value ?? undefined,
      valueQuantity: result.value
        ? {
            value: Number(result.value),
            unit: result.unit ?? undefined,
          }
        : undefined,
      referenceRange: result.referenceRange
        ? [{ text: result.referenceRange }]
        : undefined,
      note: result.notes
        ? [{ text: result.notes }]
        : undefined,
    });
  } catch (error) {
    console.error("FHIR observation error:", error);
    return res.status(500).json({ error: "Unable to export observation" });
  }
});

export default router;