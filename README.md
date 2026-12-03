# MediCore - Hospital and Patient Care Management

MediCore is a demonstration hospital management platform built to
practice healthcare workflows, backend APIs, database design,
role-based access, analytics, testing and container deployment.

## Technology Stack

- Frontend: Next.js, React, TypeScript
- Backend: Express.js, TypeScript
- Database: PostgreSQL
- ORM: Prisma
- Cache: Redis
- Analytics: Python, FastAPI, Pydantic
- Testing: Vitest, pytest, HTTPX
- Infrastructure: Docker Compose
- CI: GitHub Actions

## Project Structure

    apps/
      api/
      web/
    services/
      analytics/
    docs/
      diagrams/
      incidents/
    postman/
    scripts/
    backups/

## Local Services

| Service | Address |
|---|---|
| Web frontend | http://localhost:3000 |
| Backend API | http://localhost:4000 |
| API health | http://localhost:4000/health |
| Analytics API | http://localhost:8000 |
| Analytics health | http://localhost:8000/health |
| PostgreSQL | localhost:5434 |
| Redis | localhost:6379 |

## Start database services

From the project root:

    docker compose up -d postgres redis

## Backend

    cd apps/api
    npm install
    npm run dev

## Analytics

    cd services/analytics
    .\.venv\Scripts\Activate.ps1
    uvicorn app.main:app --reload --port 8000

## Run backend tests

    cd apps/api
    npm test
    npm run build

## Run analytics tests

    cd services/analytics
    .\.venv\Scripts\Activate.ps1
    python -m pytest -v

On Windows installations where `python` is not on PATH, use:

    ..\.venv\Scripts\python.exe -m pytest -v

## Synthetic demo accounts

| Role | Email |
|---|---|
| Admin | admin@medicore.local |
| Clinician | doctor@medicore.local |
| Receptionist | reception@medicore.local |
| Patient | patient@medicore.local |

Demo password: `MediCoreDemo@2026`

These accounts are for local demonstration only. Never use these
credentials in a deployed environment.

## Security notes

- Use synthetic patient records only.
- Keep `.env` out of Git.
- Keep database ports private to the local host.
- Use role checks and record ownership checks for protected resources.
- Do not expose database credentials or JWT secrets.
- This project is an educational demonstration and is not certified
  for handling real patient information or production clinical use.

## Documentation

See `docs/API_DOCUMENTATION.md` for available API routes.
