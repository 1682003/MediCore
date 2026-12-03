import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, allowRoles, AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authenticate);

router.get("/assignments", allowRoles("NURSE"), async (req: AuthRequest, res) => {
  try {
    const assignments = await prisma.nurseAssignment.findMany({
      where: { nurseUserId: req.auth!.userId },
      include: {
        patient: {
          select: {
            id: true,
            medicalRecordNo: true,
            dateOfBirth: true,
            gender: true,
            phone: true,
            user: { select: { fullName: true } },
          },
        },
      },
      orderBy: { assignedAt: "desc" },
    });

    await prisma.auditLog.create({
      data: {
        actorId: req.auth!.userId,
        action: "VIEW_NURSE_ASSIGNMENTS",
        resource: "NurseAssignment",
        details: { count: assignments.length },
        ipAddress: req.ip,
      },
    });

    return res.json(assignments.map((item) => ({
      assignmentId: item.id,
      assignedAt: item.assignedAt,
      ...item.patient,
      fullName: item.patient.user?.fullName ?? null,
    })));
  } catch (error) {
    console.error("Nurse assignments error:", error);
    return res.status(500).json({ error: "Unable to retrieve assignments" });
  }
});

router.post("/assignments", allowRoles("ADMIN"), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      nurseUserId: z.string().uuid(),
      patientId: z.string().uuid(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Valid nurseUserId and patientId are required" });
    }

    const nurse = await prisma.user.findFirst({
      where: { id: parsed.data.nurseUserId, role: "NURSE", isActive: true },
      select: { id: true },
    });

    if (!nurse) {
      return res.status(404).json({ error: "Active nurse not found" });
    }

    const patient = await prisma.patient.findUnique({
      where: { id: parsed.data.patientId },
      select: { id: true },
    });

    if (!patient) {
      return res.status(404).json({ error: "Patient not found" });
    }

    const existing = await prisma.nurseAssignment.findUnique({
      where: {
        nurseUserId_patientId: {
          nurseUserId: nurse.id,
          patientId: patient.id,
        },
      },
    });

    if (existing) {
      return res.status(409).json({ error: "Patient is already assigned to this nurse" });
    }

    const assignment = await prisma.nurseAssignment.create({
      data: {
        nurseUserId: nurse.id,
        patientId: patient.id,
        assignedByUserId: req.auth!.userId,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: req.auth!.userId,
        action: "ASSIGN_PATIENT_TO_NURSE",
        resource: "NurseAssignment",
        resourceId: assignment.id,
        ipAddress: req.ip,
      },
    });

    return res.status(201).json(assignment);
  } catch (error) {
    console.error("Nurse assignment creation error:", error);
    return res.status(500).json({ error: "Unable to assign patient" });
  }
});

router.delete("/assignments/:id", allowRoles("ADMIN"), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const assignment = await prisma.nurseAssignment.findUnique({ where: { id } });

    if (!assignment) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    await prisma.nurseAssignment.delete({ where: { id } });

    await prisma.auditLog.create({
      data: {
        actorId: req.auth!.userId,
        action: "REVOKE_NURSE_ASSIGNMENT",
        resource: "NurseAssignment",
        resourceId: id,
        ipAddress: req.ip,
      },
    });

    return res.json({ message: "Nurse assignment revoked" });
  } catch (error) {
    console.error("Nurse assignment deletion error:", error);
    return res.status(500).json({ error: "Unable to revoke assignment" });
  }
});

export default router;
