import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, allowRoles, AuthRequest } from "../middleware/auth";
import { writeAudit } from "../lib/audit";

const router = Router();

const patientSchema = z.object({
  fullName: z.string().min(2),
  email: z.string().email().optional(),
  dateOfBirth: z.string().datetime(),
  gender: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
});

router.use(authenticate);

router.get(
  "/",
  allowRoles("ADMIN", "RECEPTIONIST", "CLINICIAN"),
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
      console.error(error);
      return res.status(500).json({ error: "Unable to retrieve patients" });
    }
  }
);

router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const patient = await prisma.patient.findUnique({
      where: { id: String(req.params.id) },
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

    if (
      req.auth?.role === "PATIENT" &&
      patient.userId !== req.auth.userId
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    if (
      !["PATIENT", "ADMIN", "RECEPTIONIST", "CLINICIAN"].includes(
        req.auth?.role ?? ""
      )
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    await writeAudit(
      req.auth!.userId,
      "VIEW_PATIENT",
      "Patient",
      patient.id,
      undefined,
      req.ip
    );

    return res.json(patient);
  } catch (error) {
    console.error(error);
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

        return tx.patient.create({
          data: {
            medicalRecordNo: `MRN-${crypto.randomUUID()}`,
            userId: user?.id,
            dateOfBirth: new Date(data.dateOfBirth),
            gender: data.gender,
            phone: data.phone,
            address: data.address,
          },
        });
      });

      await writeAudit(
        req.auth!.userId,
        "CREATE_PATIENT",
        "Patient",
        patient.id,
        undefined,
        req.ip
      );

      return res.status(201).json(patient);
    } catch (error) {
      console.error(error);
      return res.status(500).json({
        error: "Unable to create patient. Check for duplicate email.",
      });
    }
  }
);

export default router;