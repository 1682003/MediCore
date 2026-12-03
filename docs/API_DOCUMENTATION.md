# MediCore API Documentation

Base URL: `http://localhost:4000`

API prefix: `/api/v1`

## Authentication

### POST `/api/v1/auth/login`

Example request:

    {
      "email": "admin@medicore.local",
      "password": "MediCoreDemo@2026"
    }

The login endpoint returns a JWT token.

For protected endpoints, send:

    Authorization: Bearer YOUR_TOKEN

## Patients

### GET `/api/v1/patients`

Returns patients accessible to the authenticated user.

### GET `/api/v1/patients/:id`

Returns a patient record subject to authorization checks.

### POST `/api/v1/patients`

Creates a patient record. Requires an authorized role.

## Appointments

### GET `/api/v1/appointments`

Returns appointments accessible to the authenticated user.

### POST `/api/v1/appointments`

Creates an appointment. The API checks for existing overlapping
appointments before accepting a booking.

### PATCH `/api/v1/appointments/:id/cancel`

Cancels an appointment subject to authorization checks.

## Health

### GET `/health`

Checks API and database connectivity.

## Analytics service

Base URL: `http://localhost:8000`

### GET `/health`

Checks analytics service health.

### POST `/analytics/appointments`

Accepts synthetic appointment records and returns operational metrics.

### POST `/analytics/laboratory`

Accepts synthetic laboratory order records and calculates turnaround metrics.

## Error responses

Typical HTTP responses:

- 400: Invalid request or business rule violation.
- 401: Authentication required or invalid token.
- 403: Authenticated user lacks permission.
- 404: Requested record not found.
- 409: Booking conflict.
- 422: Request validation failed.
- 500: Unexpected server error.

## Data policy

Use synthetic records for demonstrations and testing.
Do not upload real patient information to this demonstration environment.
