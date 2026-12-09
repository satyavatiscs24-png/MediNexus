"""
Shared clinical matching, capacity reservation selection, and tiered distance rules
used across Citizen nearby selection, Driver destination lock, and Hospital acceptance.
"""
from __future__ import annotations

from typing import Any

from app.algorithms.dispatch_algo import haversine_km

EMERGENCY_REQUIRED_EQUIPMENT_CATEGORIES: dict[str, tuple[str, ...]] = {
    "heart_breathing": ("oxygen", "cardiac_monitor", "defibrillator", "ventilator"),
    "burns_fire": ("oxygen", "ventilator", "stretcher", "cardiac_monitor"),
    "accident_injury": ("stretcher", "oxygen", "ventilator", "cardiac_monitor"),
    "pregnancy": ("oxygen", "cardiac_monitor", "stretcher"),
    "other_medical": ("stretcher", "oxygen", "cardiac_monitor", "ventilator"),
}


def required_equipment_categories(emergency_type: str) -> tuple[str, ...]:
    return EMERGENCY_REQUIRED_EQUIPMENT_CATEGORIES.get(
        str(emergency_type or "other_medical"),
        EMERGENCY_REQUIRED_EQUIPMENT_CATEGORIES["other_medical"],
    )


def evaluate_hospital_request_fit(
    *,
    emergency_type: str,
    priority: str,
    hospital: dict[str, Any] | None,
    readiness: dict[str, Any] | None,
    capacity: dict[str, Any] | None,
    equipment_rows: list[dict[str, Any]] | None,
    require_accepting_toggle: bool = True,
) -> tuple[bool, int, str | None, str | None, dict[str, Any] | None]:
    """
    Validates hospital eligibility, readiness, staffing, beds, and equipment for a specific emergency.
    Returns (ok, http_status, reason, selected_bed_category, selected_equipment_row).
    Never emits a generic 'not accepting emergencies' error when a specific staffing, bed, or equipment
    prerequisite is missing.
    """
    h = hospital or {}
    r = readiness or {}
    c = capacity or {}
    eq_list = [dict(e) for e in (equipment_rows or []) if isinstance(e, dict)]

    if str(h.get("verification_status") or "").lower() != "verified":
        return False, 403, "Hospital registration is not verified by Admin", None, None

    if not r or not r.get("updated_at"):
        return (
            False,
            409,
            "Clinical readiness is unconfirmed — open the Readiness tab and click Save Readiness first",
            None,
            None,
        )

    if bool(r.get("temporary_overload")):
        return False, 409, "Hospital is currently in Temporary Overload mode", None, None

    if not bool(r.get("ed_available")):
        return False, 409, "Emergency Department (ED) is marked closed — turn on ED Open in Readiness", None, None

    doctors = int(r.get("doctors_available") or 0)
    if doctors < 1:
        return (
            False,
            409,
            "Staffing requirement unmet: Doctors On Duty is 0 (at least 1 doctor is required)",
            None,
            None,
        )

    acc_status = str(r.get("acceptance_status") or "unconfirmed").lower()
    if acc_status not in {"accepting", "limited"}:
        return (
            False,
            409,
            f"Readiness Acceptance Mode is '{acc_status}' — change it to Accepting or Limited in Readiness",
            None,
            None,
        )

    if not c or not c.get("updated_at"):
        return False, 409, "Bed capacity has not been saved yet — update Bed Management first", None, None

    er_avail = int(c.get("emergency_available") or 0)
    icu_avail = int(c.get("icu_available") or 0)
    gen_avail = int(c.get("general_available") or 0)

    is_critical = str(emergency_type) == "heart_breathing" or str(priority) == "critical"
    selected_bed: str | None = None
    if is_critical:
        if str(emergency_type) == "heart_breathing":
            if icu_avail >= 1:
                selected_bed = "icu"
            elif er_avail >= 1:
                selected_bed = "emergency"
        else:
            if er_avail >= 1:
                selected_bed = "emergency"
            elif icu_avail >= 1:
                selected_bed = "icu"
        if not selected_bed:
            return (
                False,
                409,
                f"Unavailable bed: no Emergency ({er_avail}) or ICU ({icu_avail}) beds available for {emergency_type} ({priority} priority)",
                None,
                None,
            )
    else:
        for key, cnt in (("emergency", er_avail), ("general", gen_avail), ("icu", icu_avail)):
            if cnt >= 1:
                selected_bed = key
                break
        if not selected_bed:
            return (
                False,
                409,
                f"Unavailable bed: 0 available beds across Emergency ({er_avail}), General ({gen_avail}), and ICU ({icu_avail})",
                None,
                None,
            )

    req_cats = required_equipment_categories(emergency_type)
    matching_all = [e for e in eq_list if str(e.get("category") or "").lower() in req_cats]
    matching_avail = [
        e for e in matching_all
        if str(e.get("status") or "").lower() == "available" and int(e.get("available_qty") or 0) >= 1
    ]
    # Order candidate equipment items strictly by priority order in req_cats
    cat_rank = {cat: idx for idx, cat in enumerate(req_cats)}
    matching_avail.sort(
        key=lambda e: (
            cat_rank.get(str(e.get("category") or "").lower(), 99),
            -int(e.get("available_qty") or 0),
            str(e.get("name") or ""),
        )
    )

    if is_critical:
        if not bool(r.get("oxygen_ready")) or not bool(r.get("equipment_ready")):
            missing_flags = []
            if not bool(r.get("oxygen_ready")):
                missing_flags.append("Oxygen Supply Ready")
            if not bool(r.get("equipment_ready")):
                missing_flags.append("Critical Equipment Ready")
            return (
                False,
                409,
                f"Missing required critical equipment readiness: {' and '.join(missing_flags)} must be enabled",
                None,
                None,
            )
        if not matching_avail:
            return (
                False,
                409,
                "Missing required equipment for cardiac/critical emergency: no available Ventilator, Oxygen, Defibrillator, or Cardiac Monitor unit",
                None,
                None,
            )
    elif str(emergency_type) in {"burns_fire", "accident_injury", "pregnancy"}:
        if not bool(r.get("equipment_ready")):
            return (
                False,
                409,
                f"Missing required equipment readiness for {emergency_type}: Critical Equipment Ready is OFF",
                None,
                None,
            )
        if matching_all and not matching_avail:
            return (
                False,
                409,
                f"Missing required equipment for {emergency_type}: all tracked life-support equipment units are in use or out of service",
                None,
                None,
            )

    selected_equipment = matching_avail[0] if matching_avail else None

    if require_accepting_toggle and not bool(h.get("is_accepting_emergencies")):
        return (
            False,
            409,
            "Hospital Emergency Acceptance toggle is currently OFF (Diverting) — all readiness, staffing, bed, and equipment checks pass; enable Ready to Receive first",
            None,
            None,
        )

    return True, 200, None, selected_bed, selected_equipment


def tiered_nearby_hospitals(
    hospitals: list[dict[str, Any]],
    user_lat: float,
    user_lon: float,
    *,
    emergency_type: str = "other_medical",
    priority: str = "medium",
) -> dict[str, Any]:
    """
    Searches verified & suitable hospitals in strict tiers:
      Tier 1: <= 500 m
      Tier 2: <= 1000 m (1 km)
      Tier 3: <= 2000 m (2 km)
    Never returns hospitals beyond 2000 m in nearby emergency selection.
    """
    suitable_with_dist: list[tuple[float, dict[str, Any]]] = []
    for hosp in hospitals:
        if str(hosp.get("verification_status") or "verified").lower() != "verified":
            continue
        lat = hosp.get("latitude")
        lon = hosp.get("longitude")
        if lat is None or lon is None:
            continue
        dist_m = round(haversine_km(user_lat, user_lon, float(lat), float(lon)) * 1000.0, 1)
        if dist_m > 2000.0:
            continue

        readiness = {
            "updated_at": hosp.get("readiness_updated_at") or ("confirmed" if hosp.get("is_readiness_confirmed") else None),
            "ed_available": hosp.get("ed_available"),
            "doctors_available": hosp.get("doctors_available"),
            "oxygen_ready": hosp.get("oxygen_ready"),
            "equipment_ready": hosp.get("equipment_ready"),
            "temporary_overload": hosp.get("temporary_overload"),
            "acceptance_status": hosp.get("acceptance_status") or "unconfirmed",
        }
        capacity = {
            "updated_at": hosp.get("capacity_updated_at") or hosp.get("updated_at") or "present",
            "emergency_available": hosp.get("emergency_available", 0),
            "icu_available": hosp.get("icu_available", 0),
            "general_available": hosp.get("general_available", 0),
        }
        eq = hosp.get("available_equipment") if hosp.get("available_equipment") is not None else hosp.get("equipment") or []
        ok, _, _, bed_cat, _ = evaluate_hospital_request_fit(
            emergency_type=emergency_type,
            priority=priority,
            hospital={"verification_status": "verified", "is_accepting_emergencies": hosp.get("is_accepting_emergencies")},
            readiness=readiness,
            capacity=capacity,
            equipment_rows=eq,
            require_accepting_toggle=True,
        )
        if not ok:
            continue
        suitable_with_dist.append((dist_m, {**hosp, "distance_meters": dist_m, "recommended_bed_category": bed_cat}))

    suitable_with_dist.sort(key=lambda item: (item[0], -int(item[1].get("total_available_beds") or 0), str(item[1].get("name") or "")))

    for limit_m, label in ((500, "500 m"), (1000, "1 km"), (2000, "2 km")):
        matched = [item for d, item in suitable_with_dist if d <= limit_m]
        if matched:
            return {
                "radius_meters": limit_m,
                "radius_label": label,
                "expanded": limit_m > 500,
                "hospitals": matched,
                "fallback_required": False,
                "message": f"Found {len(matched)} suitable verified hospital(s) within {label}.",
            }

    return {
        "radius_meters": 2000,
        "radius_label": "2 km",
        "expanded": True,
        "hospitals": [],
        "fallback_required": True,
        "message": "No suitable hospitals with confirmed emergency capacity found within 2 km. Call 112 (India) or use general emergency dispatch.",
    }
