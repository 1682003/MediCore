from datetime import datetime
from typing import Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(
    title="MediCore Clinical Analytics API",
    description="Analytics using synthetic hospital operational data.",
    version="1.0.0",
)


class AppointmentRecord(BaseModel):
    appointment_id: str
    scheduled_minutes: int = Field(gt=0)
    waiting_minutes: int = Field(ge=0)
    status: str
    department: str = "General"


class LabRecord(BaseModel):
    order_id: str
    ordered_at: datetime
    completed_at: Optional[datetime] = None
    status: str


class AppointmentDataset(BaseModel):
    records: list[AppointmentRecord] = Field(default_factory=list)


class LabDataset(BaseModel):
    records: list[LabRecord] = Field(default_factory=list)


@app.get("/")
def root():
    return {
        "service": "MediCore Analytics",
        "version": "1.0.0",
        "data_policy": "Synthetic data only",
    }


@app.get("/health")
def health():
    return {"status": "healthy", "service": "analytics"}


@app.post("/analytics/appointments")
def appointment_analytics(dataset: AppointmentDataset):
    records = dataset.records

    if not records:
        return {
            "total_appointments": 0,
            "completed": 0,
            "cancelled": 0,
            "average_wait_minutes": 0,
            "utilization_percent": 0,
        }

    total = len(records)
    completed = sum(r.status.upper() == "COMPLETED" for r in records)
    cancelled = sum(r.status.upper() == "CANCELLED" for r in records)
    total_wait = sum(r.waiting_minutes for r in records)
    total_scheduled = sum(r.scheduled_minutes for r in records)

    return {
        "total_appointments": total,
        "completed": completed,
        "cancelled": cancelled,
        "average_wait_minutes": round(total_wait / total, 2),
        "utilization_percent": round(
            (completed / total) * 100, 2
        ),
        "scheduled_minutes": total_scheduled,
    }


@app.post("/analytics/laboratory")
def laboratory_analytics(dataset: LabDataset):
    records = dataset.records

    completed = []
    pending = 0
    invalid = 0

    for record in records:
        if record.status.upper() != "COMPLETED":
            pending += 1
            continue

        if record.completed_at is None:
            invalid += 1
            continue

        duration = (
            record.completed_at - record.ordered_at
        ).total_seconds() / 60

        if duration < 0:
            invalid += 1
            continue

        completed.append(duration)

    average = (
        round(sum(completed) / len(completed), 2)
        if completed else 0
    )

    return {
        "total_orders": len(records),
        "completed_orders": len(completed),
        "pending_orders": pending,
        "invalid_records": invalid,
        "average_turnaround_minutes": average,
    }
