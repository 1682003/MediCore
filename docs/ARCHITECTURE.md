# MediCore Architecture

## High-level request flow

Browser
  |
  v
Next.js Web Application
  |
  v
Express REST API
  |
  +---- PostgreSQL through Prisma
  |
  +---- Redis
  |
  +---- FastAPI Analytics Service

## Main data domains

- User and role
- Patient
- Provider and department
- Appointment
- Encounter
- Diagnosis
- Medication order
- Laboratory order and result
- Invoice and invoice item
- Consent
- Audit log

## Security boundaries

- The browser must not connect directly to PostgreSQL.
- API routes must authenticate protected requests.
- API routes must authorize roles and record ownership.
- Secrets must be provided through environment variables.
- Synthetic data is used for demonstrations.

## Important limitation

Application-level appointment overlap checks alone do not guarantee
protection against simultaneous concurrent booking requests.
A database-level constraint or transaction/locking strategy must
also be implemented and tested before claiming concurrency safety.
