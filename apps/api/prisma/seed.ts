import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("MediCoreDemo@2026", 12);

  const accounts = [
    {
      email: "admin@medicore.local",
      fullName: "MediCore Admin",
      role: "ADMIN" as const,
    },
    {
      email: "doctor@medicore.local",
      fullName: "Dr. Demo",
      role: "CLINICIAN" as const,
    },
    {
      email: "reception@medicore.local",
      fullName: "Demo Receptionist",
      role: "RECEPTIONIST" as const,
    },
    {
      email: "patient@medicore.local",
      fullName: "Demo Patient",
      role: "PATIENT" as const,
    },    {
      email: "nurse@medicore.local",
      fullName: "Demo Nurse",
      role: "NURSE" as const,
    },
  ];

  for (const account of accounts) {
    await prisma.user.upsert({
      where: { email: account.email },
      update: {
        fullName: account.fullName,
        role: account.role,
        passwordHash,
        isActive: true,
      },
      create: {
        ...account,
        passwordHash,
      },
    });
  }

  const department = await prisma.department.upsert({
    where: { name: "General Medicine" },
    update: {},
    create: {
      name: "General Medicine",
      description: "Synthetic demonstration department",
    },
  });

  const doctor = await prisma.user.findUniqueOrThrow({
    where: { email: "doctor@medicore.local" },
  });

  await prisma.provider.upsert({
    where: { licenseNumber: "DEMO-LICENSE-001" },
    update: {
      userId: doctor.id,
      departmentId: department.id,
      specialization: "General Medicine",
      isAvailable: true,
    },
    create: {
      userId: doctor.id,
      departmentId: department.id,
      licenseNumber: "DEMO-LICENSE-001",
      specialization: "General Medicine",
    },
  });

  const patientUser = await prisma.user.findUniqueOrThrow({
    where: { email: "patient@medicore.local" },
  });

  await prisma.patient.upsert({
    where: { medicalRecordNo: "MRN-DEMO-001" },
    update: { userId: patientUser.id },
    create: {
      userId: patientUser.id,
      medicalRecordNo: "MRN-DEMO-001",
      dateOfBirth: new Date("1995-01-01"),
      gender: "Not specified",
      phone: "9000000000",
    },
  });

  const nurse = await prisma.user.findUniqueOrThrow({
    where: { email: "nurse@medicore.local" },
  });
  const demoPatient = await prisma.patient.findUniqueOrThrow({
    where: { medicalRecordNo: "MRN-DEMO-001" },
  });
  const admin = await prisma.user.findUniqueOrThrow({
    where: { email: "admin@medicore.local" },
  });

  await prisma.nurseAssignment.upsert({
    where: {
      nurseUserId_patientId: {
        nurseUserId: nurse.id,
        patientId: demoPatient.id,
      },
    },
    update: {},
    create: {
      nurseUserId: nurse.id,
      patientId: demoPatient.id,
      assignedByUserId: admin.id,
    },
  });
  console.log("Synthetic MediCore demo accounts created.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });