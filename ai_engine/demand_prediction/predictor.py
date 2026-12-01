"""
Explainable Emergency Demand Prediction Engine (Phase 10).
Uses historical hourly averages + peak-hour & weekend multipliers from a synthetic baseline dataset.
Results are strictly marked as illustrative demonstration estimates.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

DATASET_PATH = Path(__file__).resolve().parent.parent / "datasets" / "bengaluru_emergency_history.json"


def load_zones() -> list[dict[str, Any]]:
    with DATASET_PATH.open("r", encoding="utf-8") as fh:
        payload = json.load(fh)
    return list(payload.get("zones", []))


def _hour_multiplier(hour: int, peak_hours: list[int]) -> tuple[float, str]:
    if hour in peak_hours:
        return 1.65, "Peak commute / high-activity hour (+65%)"
    if 0 <= hour <= 5:
        return 0.65, "Overnight low-volume window (-35%)"
    return 1.0, "Standard daytime baseline (1.0x)"


def _demand_level(expected_calls: float) -> str:
    if expected_calls >= 2.2:
        return "SURGE"
    if expected_calls >= 1.5:
        return "HIGH"
    if expected_calls >= 0.9:
        return "MODERATE"
    return "LOW"


def predict_zone_demand(zone: dict[str, Any], hour: int, is_weekend: bool = False) -> dict[str, Any]:
    safe_hour = max(0, min(23, int(hour)))
    hourly_base = float(zone["base_daily_calls"]) / 24.0
    hour_mult, hour_reason = _hour_multiplier(safe_hour, list(zone.get("peak_hours", [])))
    weekend_mult = 1.15 if is_weekend else 1.0
    expected = round(hourly_base * hour_mult * weekend_mult, 2)
    standby = max(1, min(5, int(math.ceil(expected * 1.4))))
    factors = [
        f"Hourly historical baseline: {hourly_base:.2f} req/hr",
        hour_reason,
    ]
    if is_weekend:
        factors.append("Weekend evening/social mobility factor (+15%)")

    return {
        "zone_id": zone["id"],
        "zone_name": zone["name"],
        "latitude": zone["latitude"],
        "longitude": zone["longitude"],
        "hour": safe_hour,
        "is_weekend": bool(is_weekend),
        "expected_requests": expected,
        "demand_level": _demand_level(expected),
        "recommended_standby_ambulances": standby,
        "top_category": zone["top_category"],
        "explainability": factors,
        "is_demo_prediction": True,
        "disclaimer": "Illustrative demand prediction for demonstration only; not trained on clinical dispatch logs.",
    }


def predict_all_zones(hour: int, is_weekend: bool = False, zone_id: str | None = None) -> list[dict[str, Any]]:
    zones = load_zones()
    if zone_id:
        zones = [z for z in zones if z["id"] == zone_id]
    results = [predict_zone_demand(z, hour, is_weekend=is_weekend) for z in zones]
    results.sort(key=lambda item: item["expected_requests"], reverse=True)
    return results
