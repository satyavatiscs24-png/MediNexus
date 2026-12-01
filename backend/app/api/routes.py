from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Query
import httpx

from ai_engine.demand_prediction.predictor import predict_all_zones
from ai_engine.evaluation.evaluate_model import evaluate_baseline
from app.algorithms.dispatch_algo import haversine_km, rank_nearest_ambulances
from app.schemas.domain import (
    AmbulanceCandidate,
    AnalyticsSummary,
    AuditEntry,
    NearestDispatchRequest,
    NearestDispatchResponse,
)

router = APIRouter(prefix="/api", tags=["lifesaver"])

DEFAULT_DEMO_FLEET = [
    AmbulanceCandidate(
        driver_id="demo-drv-1",
        driver_name="Arjun K.",
        ambulance_registration="KA-01-LS-108",
        ambulance_type="ALS",
        latitude=12.9716,
        longitude=77.5946,
        is_online=True,
    ),
    AmbulanceCandidate(
        driver_id="demo-drv-2",
        driver_name="Meera R.",
        ambulance_registration="KA-01-LS-204",
        ambulance_type="BLS",
        latitude=12.9810,
        longitude=77.6120,
        is_online=True,
    ),
    AmbulanceCandidate(
        driver_id="demo-drv-3",
        driver_name="Vikram S.",
        ambulance_registration="KA-01-LS-309",
        ambulance_type="ALS",
        latitude=12.9565,
        longitude=77.6010,
        is_online=True,
    ),
]


@router.post("/dispatch/nearest", response_model=NearestDispatchResponse)
def nearest_dispatch(req: NearestDispatchRequest) -> NearestDispatchResponse:
    fleet = req.candidates if req.candidates else DEFAULT_DEMO_FLEET
    ranked = rank_nearest_ambulances(req.pickup_latitude, req.pickup_longitude, req.priority, fleet)
    return NearestDispatchResponse(recommended=ranked[0] if ranked else None, ranked=ranked, is_demo=True)


@router.get("/ai/demand")
def ai_demand(
    hour: int = Query(default=18, ge=0, le=23),
    weekend: bool = Query(default=False),
    zone_id: str | None = Query(default=None),
) -> dict:
    forecasts = predict_all_zones(hour=hour, is_weekend=weekend, zone_id=zone_id)
    return {"hour": hour, "weekend": weekend, "zones": forecasts, "is_demo": True}


@router.get("/analytics/summary", response_model=AnalyticsSummary)
def analytics_summary() -> AnalyticsSummary:
    metrics = evaluate_baseline()
    now_iso = datetime.now(timezone.utc).isoformat()
    return AnalyticsSummary(
        total_demo_requests=108,
        active_trips=3,
        avg_simulated_eta_minutes=6.8,
        signal_preemptions_logged=14,
        model_mae=metrics["mae"],
        model_rmse=metrics["rmse"],
        recent_audit=[
            AuditEntry(id="aud-1", actor_role="dispatcher", action="nearest_rank_evaluated", target="LS-DEMO-108", timestamp=now_iso),
            AuditEntry(id="aud-2", actor_role="driver", action="gps_corridor_simulated", target="MG Road Crossing", timestamp=now_iso),
            AuditEntry(id="aud-3", actor_role="hospital_staff", action="capacity_updated_manual_demo", target="Demo City General", timestamp=now_iso),
        ],
        is_demo=True,
    )


@router.get("/routing/corridor")
def routing_corridor(
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
) -> dict:
    url = f"https://router.project-osrm.org/route/v1/driving/{origin_lon},{origin_lat};{dest_lon},{dest_lat}?overview=full&geometries=geojson"
    try:
        with httpx.Client(timeout=4.0) as client:
            r = client.get(url)
            r.raise_for_status()
            payload = r.json()
            route = payload["routes"][0]
            points = [{"latitude": lat, "longitude": lon} for lon, lat in route["geometry"]["coordinates"]]
            return {
                "source": "osrm",
                "distance_meters": round(route["distance"]),
                "duration_seconds": round(route["duration"]),
                "points": points,
            }
    except Exception:
        dist_m = round(haversine_km(origin_lat, origin_lon, dest_lat, dest_lon) * 1000)
        return {
            "source": "fallback",
            "distance_meters": dist_m,
            "duration_seconds": max(60, round(dist_m / 10)),
            "points": [
                {"latitude": origin_lat, "longitude": origin_lon},
                {"latitude": (origin_lat + dest_lat) / 2, "longitude": (origin_lon + dest_lon) / 2},
                {"latitude": dest_lat, "longitude": dest_lon},
            ],
        }
