import sys
from pathlib import Path
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
for p in (str(BACKEND_DIR), str(REPO_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.main import app  # noqa: E402

client = TestClient(app)


def test_health() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["simulation_enabled"] is True


def test_nearest_dispatch_prefers_als_and_nearest() -> None:
    res = client.post(
        "/api/dispatch/nearest",
        json={"pickup_latitude": 12.9718, "pickup_longitude": 77.5950, "priority": "critical"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["recommended"] is not None
    assert body["recommended"]["ambulance_type"] == "ALS"
    assert len(body["ranked"]) == 3


def test_ai_demand_prediction_and_explainability() -> None:
    res = client.get("/api/ai/demand?hour=18&weekend=true")
    assert res.status_code == 200
    body = res.json()
    assert body["is_demo"] is True
    assert len(body["zones"]) == 5
    first = body["zones"][0]
    assert first["is_demo_prediction"] is True
    assert first["recommended_standby_ambulances"] >= 1
    assert len(first["explainability"]) >= 2


def test_analytics_summary() -> None:
    res = client.get("/api/analytics/summary")
    assert res.status_code == 200
    body = res.json()
    assert body["model_mae"] >= 0
    assert body["model_rmse"] >= 0
    assert len(body["recent_audit"]) >= 1
