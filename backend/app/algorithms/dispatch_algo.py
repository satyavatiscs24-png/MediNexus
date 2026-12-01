"""Smart nearest-available ambulance ranking algorithm (Phase 13)."""
from __future__ import annotations

import math
from app.schemas.domain import AmbulanceCandidate, RankedAmbulance

EARTH_RADIUS_KM = 6371.0


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_lat1, r_lon1, r_lat2, r_lon2 = map(math.radians, (lat1, lon1, lat2, lon2))
    dlat = r_lat2 - r_lat1
    dlon = r_lon2 - r_lon1
    a = math.sin(dlat / 2) ** 2 + math.cos(r_lat1) * math.cos(r_lat2) * math.sin(dlon / 2) ** 2
    return 2.0 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def rank_nearest_ambulances(
    pickup_lat: float,
    pickup_lon: float,
    priority: str,
    candidates: list[AmbulanceCandidate],
) -> list[RankedAmbulance]:
    eligible = [c for c in candidates if c.is_online and not c.has_active_trip]
    ranked: list[RankedAmbulance] = []
    for c in eligible:
        dist_km = round(haversine_km(pickup_lat, pickup_lon, c.latitude, c.longitude), 2)
        eta_min = max(2, int(round((dist_km / 35.0) * 60)))
        als_bonus = -0.8 if (priority == "critical" and c.ambulance_type == "ALS") else 0.0
        score = round(dist_km + als_bonus, 3)
        reason = f"{dist_km:.2f} km away · {c.ambulance_type} unit · ~{eta_min} min ETA"
        if als_bonus < 0:
            reason += " (ALS preferred for critical priority)"
        ranked.append(
            RankedAmbulance(
                driver_id=c.driver_id,
                driver_name=c.driver_name,
                ambulance_registration=c.ambulance_registration,
                ambulance_type=c.ambulance_type,
                distance_km=dist_km,
                eta_minutes=eta_min,
                score=score,
                reason=reason,
            )
        )
    ranked.sort(key=lambda r: (r.score, r.distance_km))
    return ranked
