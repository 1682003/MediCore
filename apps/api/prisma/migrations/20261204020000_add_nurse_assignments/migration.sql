ALTER TYPE "UserRole" ADD VALUE 'NURSE';

CREATE TABLE "NurseAssignment" (
    "id" TEXT NOT NULL,
    "nurseUserId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "assignedByUserId" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NurseAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NurseAssignment_nurseUserId_patientId_key"
ON "NurseAssignment"("nurseUserId", "patientId");

CREATE INDEX "NurseAssignment_patientId_idx"
ON "NurseAssignment"("patientId");

CREATE INDEX "NurseAssignment_nurseUserId_assignedAt_idx"
ON "NurseAssignment"("nurseUserId", "assignedAt");

ALTER TABLE "NurseAssignment"
ADD CONSTRAINT "NurseAssignment_nurseUserId_fkey"
FOREIGN KEY ("nurseUserId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "NurseAssignment"
ADD CONSTRAINT "NurseAssignment_patientId_fkey"
FOREIGN KEY ("patientId") REFERENCES "Patient"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "NurseAssignment"
ADD CONSTRAINT "NurseAssignment_assignedByUserId_fkey"
FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
