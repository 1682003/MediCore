import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: {
      email: {
        in: [
          "admin@medicore.local",
          "doctor@medicore.local",
          "reception@medicore.local",
          "patient@medicore.local",
        ],
      },
    },
    select: {
      id: true,
      email: true,
      role: true,
      isActive: true,
    },
  });

  const patients = await prisma.patient.findMany({
    select: {
      id: true,
      medicalRecordNo: true,
      userId: true,
    },
    take: 10,
  });

  const providers = await prisma.provider.findMany({
    select: {
      id: true,
      userId: true,
      isAvailable: true,
    },
    take: 10,
  });

  const consents = await prisma.consent.findMany({
    select: {
      patientId: true,
      type: true,
      status: true,
      revokedAt: true,
    },
    take: 20,
  });

  const appointments = await prisma.appointment.findMany({
    select: {
      id: true,
      patientId: true,
      providerId: true,
      status: true,
      startAt: true,
      endAt: true,
    },
    take: 10,
  });

  console.log("\nUSERS");
  console.log(JSON.stringify(users, null, 2));

  console.log("\nPATIENTS");
  console.log(JSON.stringify(patients, null, 2));

  console.log("\nPROVIDERS");
  console.log(JSON.stringify(providers, null, 2));

  console.log("\nCONSENTS");
  console.log(JSON.stringify(consents, null, 2));

  console.log("\nAPPOINTMENTS");
  console.log(JSON.stringify(appointments, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
