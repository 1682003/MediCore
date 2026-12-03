import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, allowRoles, AuthRequest } from "../middleware/auth";
import { writeAudit } from "../lib/audit";

const router = Router();

const patientSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email().optional(),
  dateOfBirth: z.string().datetime(),
  gender: z.string().max(40).optional(),
  phone: z.string().max(30).optional(),
  address: z.string().max(300).optional(),
});

router.use(authenticate);

// Patient directory: administrative staff only.
// Clinicians must access patients through their own appointments.
router.get(
  "/",
  allowRoles("ADMIN", "RECEPTIONIST"),
  async (_req, res) => {
    try {
      const patients = await prisma.patient.findMany({
        select: {
          id: true,
          medicalRecordNo: true,
          dateOfBirth: true,
          gender: true,
          phone: true,
          createdAt: true,
          user: {
            select: { fullName: true, email: true },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      return res.json(patients);
    } catch (error) {
      console.error("Patient directory error:", error);
      return res.status(500).json({ error: "Unable to retrieve patients" });
    }
  }
);

// Individual patient access is scoped by role.
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const role = req.auth?.role;
    const userId = req.auth?.userId;
    const patientId = String(req.params.id);

    if (!role || !userId) {
      return res.status(401).json({ error: "Authentication required" });
    }

    if (!["PATIENT", "ADMIN", "RECEPTIONIST", "CLINICIAN", "NURSE"].includes(role)) {
      return res.status(403).json({ error: "Access denied" });
    }

    const patient = await prisma.patient.findUnique({
      where: { id: patientId },
      select: {
        id: true,
        userId: true,
        medicalRecordNo: true,
        dateOfBirth: true,
        gender: true,
        phone: true,
        address: true,
        createdAt: true,
        user: {
          select: { fullName: true, email: true },
        },
      },
    });

    if (!patient) {
      return res.status(404).json({ error: "Patient not found" });
    }

    // Patients can only access their own profile.
    if (role === "PATIENT" && patient.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }

    // Nurses can access only explicitly assigned patients.
    if (role === "NURSE") {
      const assignment = await prisma.nurseAssignment.findUnique({
        where: {
          nurseUserId_patientId: { nurseUserId: userId, patientId },
        },
        select: { id: true },
      });

      if (!assignment) {
        return res.status(403).json({ error: "Patient is not assigned to this nurse" });
      }

      await writeAudit(userId, "NURSE_VIEW_ASSIGNED_PATIENT", "Patient", patientId, undefined, req.ip);

      return res.json({
        id: patient.id,
        medicalRecordNo: patient.medicalRecordNo,
        fullName: patient.user?.fullName ?? null,
        dateOfBirth: patient.dateOfBirth,
        gender: patient.gender,
        phone: patient.phone,
      });
    }
    // Clinicians must have an appointment relationship with this patient.
    if (role === "CLINICIAN") {
      const provider = await prisma.provider.findFirst({
        where: { userId },
        select: { id: true },
      });

      if (!provider) {
        return res.status(403).json({ error: "Clinician profile not found" });
      }

      const assigned = await prisma.appointment.findFirst({
        where: {
          patientId,
          providerId: provider.id,
          status: { notIn: ["CANCELLED", "NO_SHOW"] },
        },
        select: { id: true },
      });

      if (!assigned) {
        return res.status(403).json({ error: "No authorized care relationship" });
      }

      const consent = await prisma.consent.findFirst({
        where: {
          patientId,
          type: { in: ["DATA_PROCESSING", "TREATMENT"] },
          status: "GRANTED",
          revokedAt: null,
        },
        select: { id: true },
      });

      if (!consent) {
        await writeAudit(
          userId,
          "PATIENT_ACCESS_DENIED_NO_CONSENT",
          "Patient",
          patientId,
          undefined,
          req.ip
        );

        return res.status(403).json({
          error: "Valid patient data-processing or treatment consent is required",
        });
      }
    }

    await writeAudit(
      userId,
      "VIEW_PATIENT",
      "Patient",
      patient.id,
      { accessRole: role },
      req.ip
    );

    // Receptionists receive demographic/administrative information only.
    if (role === "RECEPTIONIST") {
      return res.json({
        id: patient.id,
        medicalRecordNo: patient.medicalRecordNo,
        fullName: patient.user?.fullName ?? null,
        dateOfBirth: patient.dateOfBirth,
        gender: patient.gender,
        phone: patient.phone,
      });
    }

    const { userId: linkedUserId, ...safePatient } = patient;
    return res.json(safePatient);
  } catch (error) {
    console.error("Patient access error:", error);
    return res.status(500).json({ error: "Unable to retrieve patient" });
  }
});

router.post(
  "/",
  allowRoles("ADMIN", "RECEPTIONIST"),
  async (req: AuthRequest, res) => {
    try {
      const parsed = patientSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid patient information",
          details: parsed.error.flatten(),
        });
      }

      const data = parsed.data;

      const patient = await prisma.$transaction(async (tx) => {
        const user = data.email
          ? await tx.user.create({
              data: {
                email: data.email.toLowerCase(),
                passwordHash: "PENDING_PASSWORD_SETUP",
                fullName: data.fullName,
                role: "PATIENT",
              },
            })
          : null;

        const created = await tx.patient.create({
          data: {
            medicalRecordNo: `MRN-${crypto.randomUUID()}`,
            userId: user?.id,
            dateOfBirth: new Date(data.dateOfBirth),
            gender: data.gender,
            phone: data.phone,
            address: data.address,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.auth!.userId,
            action: "CREATE_PATIENT",
            resource: "Patient",
            resourceId: created.id,
            ipAddress: req.ip,
          },
        });

        return created;
      });

      return res.status(201).json(patient);
    } catch (error) {
      console.error("Patient creation error:", error);
      return res.status(500).json({
        error: "Unable to create patient. Check for duplicate email.",
      });
    }
  }
);

export default router;

