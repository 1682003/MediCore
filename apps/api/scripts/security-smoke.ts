import { prisma } from "../src/lib/prisma";

const API = "http://localhost:4001";

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error("FAILED: " + message);
  }
  console.log("PASS: " + message);
}

async function login(email: string) {
  const response = await fetch(`${API}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: "MediCoreDemo@2026",
    }),
  });

  const data = await response.json() as any;

  assert(response.status === 200, `Login ${email}`);

  return data.token as string;
}

async function request(
  path: string,
  token: string,
  method = "GET",
  body?: unknown
) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  return {
    status: response.status,
    data: await response.json() as any,
  };
}

async function main() {
  console.log("\n===== 2. LOAD DEMO IDENTITIES =====");

  const patientUser = await prisma.user.findUniqueOrThrow({
    where: { email: "patient@medicore.local" },
  });

  const doctorUser = await prisma.user.findUniqueOrThrow({
    where: { email: "doctor@medicore.local" },
  });

  const patient = await prisma.patient.findUniqueOrThrow({
    where: { userId: patientUser.id },
  });

  const provider = await prisma.provider.findUniqueOrThrow({
    where: { userId: doctorUser.id },
  });

  console.log("Demo identities loaded.");

  console.log("\n===== 3. CREATE SYNTHETIC CONSENT =====");

  let consent = await prisma.consent.findFirst({
    where: {
      patientId: patient.id,
      type: "TREATMENT",
    },
  });

  if (consent) {
    consent = await prisma.consent.update({
      where: { id: consent.id },
      data: {
        status: "GRANTED",
        purpose: "Synthetic security assessment testing",
        grantedAt: new Date(),
        revokedAt: null,
      },
    });
  } else {
    consent = await prisma.consent.create({
      data: {
        patientId: patient.id,
        type: "TREATMENT",
        status: "GRANTED",
        purpose: "Synthetic security assessment testing",
        grantedAt: new Date(),
      },
    });
  }

  console.log("Synthetic treatment consent available.");

  console.log("\n===== 4. CREATE SECOND SYNTHETIC PATIENT =====");

  let secondPatient = await prisma.patient.findUnique({
    where: { medicalRecordNo: "MRN-SECURITY-TEST-001" },
  });

  if (!secondPatient) {
    secondPatient = await prisma.patient.create({
      data: {
        medicalRecordNo: "MRN-SECURITY-TEST-001",
        dateOfBirth: new Date("1995-01-01"),
        gender: "Not specified",
        phone: "0000000000",
      },
    });
  }

  console.log("Second synthetic patient available.");

  console.log("\n===== 5. LOGIN ALL TEST ROLES =====");

  const adminToken = await login("admin@medicore.local");
  const doctorToken = await login("doctor@medicore.local");
  const receptionToken = await login("reception@medicore.local");
  const patientToken = await login("patient@medicore.local");

  console.log("\n===== 6. TEST PATIENT DIRECTORY PERMISSIONS =====");

  const adminDirectory = await request(
    "/api/v1/patients",
    adminToken
  );

  assert(adminDirectory.status === 200, "Admin can access patient directory");

  const receptionDirectory = await request(
    "/api/v1/patients",
    receptionToken
  );

  assert(
    receptionDirectory.status === 200,
    "Receptionist can access patient directory"
  );

  const doctorDirectory = await request(
    "/api/v1/patients",
    doctorToken
  );

  assert(
    doctorDirectory.status === 403,
    "Clinician cannot access unrestricted patient directory"
  );

  console.log("\n===== 7. TEST PATIENT IDOR PROTECTION =====");

  const ownProfile = await request(
    `/api/v1/patients/${patient.id}`,
    patientToken
  );

  assert(
    ownProfile.status === 200,
    "Patient can access own profile"
  );

  const otherProfile = await request(
    `/api/v1/patients/${secondPatient.id}`,
    patientToken
  );

  assert(
    otherProfile.status === 403,
    "Patient cannot access another patient's profile"
  );

  console.log("\n===== 8. TEST APPOINTMENT BOOKING =====");

  // Select a randomized future slot to avoid previous test bookings.
  const randomDays = 30 + Math.floor(Math.random() * 330);
  const randomMinutes = Math.floor(Math.random() * 1440);

  const startAt = new Date(
    Date.now() + randomDays * 24 * 60 * 60 * 1000
  );

  startAt.setHours(0, 0, 0, 0);
  startAt.setMinutes(randomMinutes);

  const endAt = new Date(startAt.getTime() + 30 * 60 * 1000);

  console.log("TEST APPOINTMENT SLOT:", startAt.toISOString());

  const booking = {
    patientId: patient.id,
    providerId: provider.id,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    reason: "Synthetic security assessment appointment",
  };

  const firstBooking = await request(
    "/api/v1/appointments",
    patientToken,
    "POST",
    booking
  );

  console.log("FIRST BOOKING HTTP STATUS:", firstBooking.status);
  console.log("FIRST BOOKING RESPONSE:", JSON.stringify(firstBooking.data, null, 2));

  assert(
    firstBooking.status === 201,
    "Patient can book an available appointment"
  );

  console.log("\n===== 9. TEST DOUBLE BOOKING PREVENTION =====");

  const secondBooking = await request(
    "/api/v1/appointments",
    patientToken,
    "POST",
    booking
  );

  assert(
    secondBooking.status === 409,
    "Overlapping appointment is rejected"
  );

  console.log("\n===== 10. TEST CONCURRENT BOOKING =====");

  const concurrentStart = new Date(startAt.getTime() + 4 * 60 * 60 * 1000);
  concurrentStart.setSeconds(0, 0);

  const concurrentBooking = {
    ...booking,
    startAt: concurrentStart.toISOString(),
    endAt: new Date(
      concurrentStart.getTime() + 30 * 60 * 1000
    ).toISOString(),
  };

  const concurrentResults = await Promise.all([
    request("/api/v1/appointments", patientToken, "POST", concurrentBooking),
    request("/api/v1/appointments", patientToken, "POST", concurrentBooking),
  ]);

  const createdCount = concurrentResults.filter(
    (item) => item.status === 201
  ).length;

  const rejectedCount = concurrentResults.filter(
    (item) => item.status === 409
  ).length;

  console.log("CONCURRENT HTTP STATUSES:", concurrentResults.map(item => item.status));
  console.log("CONCURRENT RESPONSES:", JSON.stringify(concurrentResults.map(item => item.data), null, 2));

  assert(
    createdCount === 1 && rejectedCount === 1,
    "Concurrent booking allows exactly one appointment"
  );

  console.log("\n===== 11. TEST CLINICIAN PATIENT ACCESS =====");

  const clinicianAccess = await request(
    `/api/v1/patients/${patient.id}`,
    doctorToken
  );

  assert(
    clinicianAccess.status === 200,
    "Assigned clinician can access patient with active consent"
  );

  console.log("\n===== 12. TEST REVOKED CONSENT =====");

  await prisma.consent.update({
    where: { id: consent.id },
    data: {
      status: "REVOKED",
      revokedAt: new Date(),
    },
  });

  const revokedAccess = await request(
    `/api/v1/patients/${patient.id}`,
    doctorToken
  );

  assert(
    revokedAccess.status === 403,
    "Clinician access denied after consent revocation"
  );

  await prisma.consent.update({
    where: { id: consent.id },
    data: {
      status: "GRANTED",
      grantedAt: new Date(),
      revokedAt: null,
    },
  });

  console.log("\n===== 13. VERIFY AUDIT RECORDS =====");

  const auditCount = await prisma.auditLog.count({
    where: {
      action: {
        in: [
          "LOGIN",
          "VIEW_PATIENT",
          "CREATE_APPOINTMENT",
        ],
      },
    },
  });

  assert(
    auditCount > 0,
    "Security-related audit records exist"
  );

  console.log("Matching audit records:", auditCount);

  console.log("\n===== ALL SECURITY SMOKE TESTS PASSED =====");
}

main()
  .catch((error) => {
    console.error("\nSECURITY TEST FAILURE:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });



