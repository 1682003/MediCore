from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"


def test_empty_appointments():
    response = client.post(
        "/analytics/appointments",
        json={"records": []},
    )
    assert response.status_code == 200
    assert response.json()["total_appointments"] == 0


def test_appointment_metrics():
    response = client.post(
        "/analytics/appointments",
        json={
            "records": [
                {
                    "appointment_id": "A-001",
                    "scheduled_minutes": 30,
                    "waiting_minutes": 10,
                    "status": "COMPLETED",
                    "department": "General",
                },
                {
                    "appointment_id": "A-002",
                    "scheduled_minutes": 30,
                    "waiting_minutes": 20,
                    "status": "CANCELLED",
                    "department": "General",
                },
            ]
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["total_appointments"] == 2
    assert data["completed"] == 1
    assert data["cancelled"] == 1
    assert data["average_wait_minutes"] == 15


def test_negative_wait_rejected():
    response = client.post(
        "/analytics/appointments",
        json={
            "records": [
                {
                    "appointment_id": "A-003",
                    "scheduled_minutes": 30,
                    "waiting_minutes": -5,
                    "status": "COMPLETED",
                }
            ]
        },
    )
    assert response.status_code == 422


def test_empty_laboratory():
    response = client.post(
        "/analytics/laboratory",
        json={"records": []},
    )
    assert response.status_code == 200
    assert response.json()["total_orders"] == 0


def test_lab_turnaround():
    response = client.post(
        "/analytics/laboratory",
        json={
            "records": [
                {
                    "order_id": "L-001",
                    "ordered_at": "2026-12-03T10:00:00",
                    "completed_at": "2026-12-03T11:30:00",
                    "status": "COMPLETED",
                },
                {
                    "order_id": "L-002",
                    "ordered_at": "2026-12-03T10:00:00",
                    "completed_at": None,
                    "status": "PENDING",
                },
            ]
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["completed_orders"] == 1
    assert data["pending_orders"] == 1
    assert data["average_turnaround_minutes"] == 90
