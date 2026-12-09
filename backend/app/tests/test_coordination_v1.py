from __future__ import annotations

import sys
from pathlib import Path
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
for p in (str(BACKEND_DIR), str(REPO_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.main import app  # noqa: E402
from app.services.store import reset_store_for_tests  # noqa: E402

H_CIT1 = {"Authorization": "Bearer dev:cit-1:citizen"}
H_CIT2 = {"Authorization": "Bearer dev:cit-2:citizen"}
H_DRV1 = {"Authorization": "Bearer dev:drv-1:driver"}
H_DRV2 = {"Authorization": "Bearer dev:drv-2:driver"}
H_HOSP1 = {"Authorization": "Bearer dev:staff-1:hospital_staff:hosp-1:emergency_coordinator"}
H_HOSP2 = {"Authorization": "Bearer dev:staff-2:hospital_staff:hosp-2:hospital_admin"}
H_DISP = {"Authorization": "Bearer dev:disp-1:dispatcher"}
H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}


def setup_function() -> None:
    reset_store_for_tests(":memory:")


def test_full_end_to_end_four_role_coordination_and_atomic_locks() -> None:
    client = TestClient(app)

    # 1. Citizen creates SOS emergency
    sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Ramesh Kumar",
            "patient_age": 54,
            "contact_phone": "+919876543210",
            "pickup_address": "MG Road Metro Pillar 14, Bengaluru",
            "latitude": 12.9722,
            "longitude": 77.5951,
            "notes": "Severe chest pain",
        },
    )
    assert sos.status_code == 201
    em = sos.json()
    eid = em["id"]
    assert em["reference"].startswith("LS-")
    assert em["priority"] == "critical"
    assert em["request_status"] == "submitted"

    # Double SOS blocked cleanly
    dup_sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "other_medical",
            "patient_name": "Ramesh Kumar",
            "contact_phone": "+919876543210",
            "pickup_address": "MG Road Metro Pillar 14, Bengaluru",
            "latitude": 12.9722,
            "longitude": 77.5951,
        },
    )
    assert dup_sos.status_code == 409

    # 2. Nearby drivers see offer WITHOUT private citizen name/phone
    offers1 = client.get("/api/v1/driver/offers", headers=H_DRV1).json()["offers"]
    assert len(offers1) == 1
    assert "patient_name" not in offers1[0]
    assert "contact_phone" not in offers1[0]

    # 3. Atomic driver claim: drv-1 succeeds, drv-2 gets 409 Conflict
    claim1 = client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True})
    assert claim1.status_code == 200
    assert claim1.json()["claimed"] is True
    assert claim1.json()["driver_status"] == "ACCEPTED"

    claim2 = client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV2, json={"accept": True})
    assert claim2.status_code == 409

    # drv-2 sees zero pending offers once claimed
    assert client.get("/api/v1/driver/offers", headers=H_DRV2).json()["offers"] == []

    # 4. Hospital single-selection lock: hosp-1 confirms, hosp-2 blocked with 409
    hosp1 = client.post(f"/api/v1/hospital/emergencies/{eid}/respond", headers=H_HOSP1, json={"accept": True})
    assert hosp1.status_code == 200
    assert hosp1.json()["hospital_id"] == "hosp-1"
    # Privacy check: hospital sees patient name/notes, redacted address, no citizen phone
    assert hosp1.json()["contact_phone"] is None
    assert hosp1.json()["pickup_address"] == "Area Redacted (Hospital View)"

    hosp2 = client.post(f"/api/v1/hospital/emergencies/{eid}/respond", headers=H_HOSP2, json={"accept": True})
    assert hosp2.status_code == 409

    # 5. Live WebSocket tracking + driver status progression
    with client.websocket_connect(f"/ws/tracking/{eid}?token=dev:cit-1:citizen") as ws:
        loc_res = client.post(
            "/api/v1/driver/location",
            headers=H_DRV1,
            json={"emergency_id": eid, "latitude": 12.9720, "longitude": 77.5950, "heading": 90.0, "speed_kmh": 42.0, "source": "demo"},
        )
        assert loc_res.status_code == 200
        ws_msg = ws.receive_json()
        assert ws_msg["event"] == "location_update"
        assert ws_msg["latitude"] == 12.9720

    # Invalid jump fails cleanly
    bad_jump = client.post(f"/api/v1/driver/emergencies/{eid}/status", headers=H_DRV1, json={"next_status": "COMPLETED"})
    assert bad_jump.status_code == 409

    for nxt in ("EN_ROUTE_TO_PATIENT", "ARRIVED_AT_PICKUP", "PATIENT_ONBOARD", "EN_ROUTE_TO_HOSPITAL", "ARRIVED_AT_HOSPITAL"):
        step = client.post(f"/api/v1/driver/emergencies/{eid}/status", headers=H_DRV1, json={"next_status": nxt})
        assert step.status_code == 200
        assert step.json()["driver_status"] == nxt

    # 6. Hospital arrival handoff completes shared emergency record
    done = client.post(f"/api/v1/hospital/emergencies/{eid}/handoff", headers=H_HOSP1)
    assert done.status_code == 200
    assert done.json()["request_status"] == "completed"
    assert done.json()["admission_status"] == "completed"

    # Citizen & Driver views reflect COMPLETED; driver no longer sees active contact_phone
    drv_snap = client.get(f"/api/v1/emergencies/{eid}", headers=H_DRV1).json()
    assert drv_snap["request_status"] == "completed"
    assert drv_snap["contact_phone"] is None


def test_strict_least_privilege_rbac_and_hospital_isolation() -> None:
    client = TestClient(app)

    # Dispatcher MUST NEVER access Admin endpoints (403 Forbidden)
    assert client.get("/api/v1/admin/audit-logs", headers=H_DISP).status_code == 403
    assert client.post(
        "/api/v1/admin/verification/evaluate",
        headers=H_DISP,
        json={"subject_type": "driver", "submitted_fields": {"full_name": "Test"}},
    ).status_code == 403

    # Hospital 1 staff cannot modify Hospital 2 beds/equipment/readiness
    bad_beds = client.put(
        "/api/v1/hospital/hosp-2/beds",
        headers=H_HOSP1,
        json={
            "general_total": 10, "general_available": 5, "general_occupied": 5,
            "emergency_total": 5, "emergency_available": 2, "emergency_occupied": 3,
            "icu_total": 4, "icu_available": 1, "icu_occupied": 3,
        },
    )
    assert bad_beds.status_code == 403

    # Validation guard: available + occupied > total rejected (422)
    invalid_bounds = client.put(
        "/api/v1/hospital/hosp-1/beds",
        headers=H_HOSP1,
        json={
            "general_total": 10, "general_available": 8, "general_occupied": 5,
            "emergency_total": 5, "emergency_available": 2, "emergency_occupied": 3,
            "icu_total": 4, "icu_available": 1, "icu_occupied": 3,
        },
    )
    assert invalid_bounds.status_code == 422

    # Another citizen cannot read cit-1 emergency
    sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "accident_injury",
            "patient_name": "Priya S",
            "contact_phone": "+919800001122",
            "pickup_address": "Indiranagar 100ft Road",
            "latitude": 12.9784,
            "longitude": 77.6408,
        },
    ).json()
    assert client.get(f"/api/v1/emergencies/{sos['id']}", headers=H_CIT2).status_code == 403
    assert client.get(f"/api/v1/dispatch/emergencies/{sos['id']}", headers=H_DISP).status_code == 200


def test_ai_verification_never_blindly_approves_and_detects_duplicates() -> None:
    client = TestClient(app)

    # Complete driver docs without external official verification -> needs_review (never blind approve)
    ev1 = client.post(
        "/api/v1/admin/verification/evaluate",
        headers=H_ADMIN,
        json={
            "subject_type": "driver",
            "submitted_fields": {
                "full_name": "Ravi N",
                "licence_number": "KA05202499881",
                "licence_expiry": "2031-01-01",
                "ambulance_registration": "KA-05-LS-999",
                "insurance_expiry": "2028-01-01",
                "fitness_expiry": "2028-01-01",
                "documents_uploaded": True,
                "official_rto_verified": False,
            },
        },
    )
    assert ev1.status_code == 200
    body1 = ev1.json()
    assert body1["outcome"] == "needs_review"

    # Duplicate seeded ambulance registration KA-01-LS-108 -> failed
    ev_dup = client.post(
        "/api/v1/admin/verification/evaluate",
        headers=H_ADMIN,
        json={
            "subject_type": "driver",
            "submitted_fields": {
                "full_name": "Clone Driver",
                "licence_number": "KA05202499882",
                "licence_expiry": "2031-01-01",
                "ambulance_registration": "KA-01-LS-108",
                "insurance_expiry": "2028-01-01",
                "fitness_expiry": "2028-01-01",
                "documents_uploaded": True,
            },
        },
    )
    assert ev_dup.status_code == 200
    assert ev_dup.json()["outcome"] == "failed"

    # Admin decision & audit log recorded
    dec = client.post(
        f"/api/v1/admin/verification/{body1['id']}/decide",
        headers=H_ADMIN,
        json={"decision": "approved", "note": "Verified manually via RTO portal"},
    )
    assert dec.status_code == 200
    assert dec.json()["outcome"] == "verified"

    logs = client.get("/api/v1/admin/audit-logs", headers=H_ADMIN).json()["logs"]
    assert any(l["action"] == "admin_verification_decision" for l in logs)


def test_applicant_verification_submit_appeal_and_sanitized_hospital_availability() -> None:
    from app.services.store import get_store

    client = TestClient(app)
    store = get_store()

    # Create a real role_application linked to cit-1 for driver role
    store._conn.execute(
        "insert into role_applications (id, user_id, requested_role, status, hospital_id, created_at) values (?,?,?,?,?,?)",
        ("ra-cit1-drv", "cit-1", "driver", "pending", None, "2026-12-01T10:00:00Z"),
    )
    store._conn.commit()

    # Submitting without valid application_id fails (422) and submitting against mismatched/unowned application fails (403)
    assert client.post(
        "/api/v1/verification/submit",
        headers=H_CIT1,
        json={"subject_type": "driver", "application_id": "missing-app", "extracted_data": {"licence_number": "KA012026001122"}},
    ).status_code == 403
    assert client.post(
        "/api/v1/verification/submit",
        headers=H_CIT1,
        json={"subject_type": "hospital", "subject_id": "hosp-1", "application_id": "ra-cit1-drv", "extracted_data": {}},
    ).status_code == 403

    # Applicant submits verification record against linked role_application -> starts safely as needs_review
    sub = client.post(
        "/api/v1/verification/submit",
        headers=H_CIT1,
        json={"subject_type": "driver", "application_id": "ra-cit1-drv", "extracted_data": {"licence_number": "KA012026001122"}},
    )
    assert sub.status_code == 201
    rec = sub.json()
    assert rec["outcome"] == "needs_review"
    assert rec["reviewer_decision"] is None

    # Applicant cannot self-decide (403 Forbidden)
    assert client.post(
        f"/api/v1/admin/verification/{rec['id']}/decide",
        headers=H_CIT1,
        json={"decision": "approved"},
    ).status_code == 403

    # Admin rejects -> original applicant appeals -> moves back to needs_review; other citizen cannot appeal (404)
    rej = client.post(
        f"/api/v1/admin/verification/{rec['id']}/decide",
        headers=H_ADMIN,
        json={"decision": "rejected", "note": "Expiry blurred"},
    )
    assert rej.status_code == 200 and rej.json()["outcome"] == "failed"

    assert client.post(
        f"/api/v1/verification/{rec['id']}/appeal",
        headers=H_CIT2,
        json={"appeal_note": "Trying to appeal someone else's record"},
    ).status_code == 404

    app_res = client.post(
        f"/api/v1/verification/{rec['id']}/appeal",
        headers=H_CIT1,
        json={"appeal_note": "Uploaded high-resolution licence scan"},
    )
    assert app_res.status_code == 200
    assert app_res.json()["outcome"] == "needs_review"
    assert app_res.json()["reviewer_decision"] == "appeal_requested"

    # Public availability hides doctors_available, out_of_service_qty, in_use_qty, updated_by_name
    avail = client.get("/api/v1/hospitals/public-availability", headers=H_CIT1)
    assert avail.status_code == 200
    items = avail.json()["hospitals"]
    assert len(items) == 3
    first = items[0]
    assert first["is_readiness_confirmed"] is True
    assert "ventilator" in first["available_equipment_categories"]
    for forbidden_key in ("doctors_available", "nurses_available", "in_use_qty", "out_of_service_qty", "updated_by_name"):
        assert forbidden_key not in first


def test_pre_trip_hospital_confirmation_readiness_guards_and_admin_hospital_sync() -> None:
    from app.services.store import get_store

    client = TestClient(app)
    store = get_store()

    # 1. Insert new pending hospital with unconfirmed readiness + hospital_staff verification application
    store._conn.execute(
        "insert into hospitals (id, name, address, city, phone, latitude, longitude, registration_number, verification_status, is_accepting_emergencies, is_demo) values (?,?,?,?,?,?,?,?,'pending',1,0)",
        ("hosp-new", "New Hope Clinic", "10 Indiranagar", "Bengaluru", "+918011112222", 12.97, 77.64, "KA-BLR-HOSP-999"),
    )
    store._conn.execute(
        "insert into hospital_capacity (hospital_id, general_total, general_available, emergency_total, emergency_available, icu_total, icu_available, updated_at) values ('hosp-new', 10, 5, 4, 2, 2, 1, '2026-12-01T10:00:00Z')"
    )
    store._conn.execute(
        "insert into hospital_readiness (hospital_id, ed_available, doctors_available, icu_ready, oxygen_ready, equipment_ready, acceptance_status, updated_at) values ('hosp-new', 0, 0, 0, 0, 0, 'unconfirmed', null)"
    )
    store._conn.execute(
        "insert into role_applications (id, user_id, requested_role, status, hospital_id, created_at) values ('ra-hosp-new', 'staff-new', 'hospital_staff', 'pending', 'hosp-new', '2026-12-01T10:00:00Z')"
    )
    store._conn.commit()

    h_staff_new_coord = {"Authorization": "Bearer dev:staff-new:hospital_staff:hosp-new:emergency_coordinator"}
    h_staff_bed_mgr = {"Authorization": "Bearer dev:bed-1:hospital_staff:hosp-1:bed_manager"}

    # Citizen submits SOS (no driver claimed yet)
    sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "other_medical",
            "for_self": True,
            "patient_name": "Asha Nair",
            "contact_phone": "+919800001122",
            "pickup_address": "100 Feet Road, Indiranagar",
            "latitude": 12.975,
            "longitude": 77.638,
        },
    )
    assert sos.status_code == 201
    eid = sos.json()["id"]

    # bed_manager cannot accept/decline emergencies (403)
    assert client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=h_staff_bed_mgr,
        json={"accept": True},
    ).status_code == 403

    # Unnotified hosp-new cannot accept or decline an emergency never sent to it (403)
    assert client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=h_staff_new_coord,
        json={"accept": True},
    ).status_code == 403
    assert client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=h_staff_new_coord,
        json={"accept": False, "reason": "Unauthorized decline test"},
    ).status_code == 403

    # Simulate dispatch notification row for hosp-new to verify registration & readiness guards
    store._conn.execute(
        "insert into hospital_responses (id, request_id, hospital_id, status) values ('hr-new-1', ?, 'hosp-new', 'notified')",
        (eid,),
    )
    store._conn.commit()

    # Unverified hospital cannot accept emergencies (403)
    assert client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=h_staff_new_coord,
        json={"accept": True},
    ).status_code == 403

    # Staff submits linked verification -> Admin approves hospital -> verification_status becomes 'verified'
    # WITHOUT auto-confirming hospital_readiness!
    h_sub = client.post(
        "/api/v1/verification/submit",
        headers=h_staff_new_coord,
        json={"subject_type": "hospital", "subject_id": "hosp-new", "application_id": "ra-hosp-new", "extracted_data": {"registration_number": "KA-BLR-HOSP-999"}},
    )
    assert h_sub.status_code == 201
    h_dec = client.post(
        f"/api/v1/admin/verification/{h_sub.json()['id']}/decide",
        headers=H_ADMIN,
        json={"decision": "approved", "note": "Verified clinical registration"},
    )
    assert h_dec.status_code == 200
    hosp_row = store._conn.execute("select verification_status from hospitals where id='hosp-new'").fetchone()
    hr_row = store._conn.execute("select acceptance_status, updated_at from hospital_readiness where hospital_id='hosp-new'").fetchone()
    assert hosp_row["verification_status"] == "verified"
    assert hr_row["acceptance_status"] == "unconfirmed"
    assert hr_row["updated_at"] is None

    # Verified hospital with unconfirmed readiness still blocked from accepting (409)
    assert client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=h_staff_new_coord,
        json={"accept": True},
    ).status_code == 409

    # Verified & confirmed hosp-1 (notified at SOS creation) confirms BEFORE any driver accepts
    pre_hosp = client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=H_HOSP1,
        json={"accept": True},
    )
    assert pre_hosp.status_code == 200
    assert pre_hosp.json()["hospital_id"] == "hosp-1"

    # Re-responding to an already accepted response fails with 409 Conflict
    assert client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=H_HOSP1,
        json={"accept": False, "reason": "Late decline"},
    ).status_code == 409

    # Driver later claims emergency -> pre-selected hosp-1 stays attached automatically!
    claim = client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True})
    assert claim.status_code == 200
    assert claim.json()["hospital_id"] == "hosp-1"
    assert claim.json()["admission_status"] == "acknowledged"


def test_secure_hospital_availability_and_per_item_equipment_verification() -> None:
    from app.services.store import get_store

    client = TestClient(app)
    store = get_store()

    # Seed new unverified hospital with unconfirmed readiness + hospital_admin + coordinator (unauthorized then authorized)
    store._conn.execute(
        "insert into hospitals (id, name, address, city, phone, latitude, longitude, registration_number, verification_status, is_accepting_emergencies, is_demo) values (?,?,?,?,?,?,?,?,'pending',0,0)",
        ("hosp-eq", "Apex Care", "22 Whitefield", "Bengaluru", "+918022223333", 12.97, 77.74, "KA-BLR-HOSP-777"),
    )
    store._conn.execute(
        "insert into hospital_readiness (hospital_id, ed_available, doctors_available, icu_ready, oxygen_ready, equipment_ready, acceptance_status, updated_at) values ('hosp-eq', 0, 0, 0, 0, 0, 'unconfirmed', null)"
    )
    store._conn.execute(
        "insert into hospital_staff (user_id, hospital_id, staff_role, is_active, can_manage_availability) values ('adm-eq', 'hosp-eq', 'hospital_admin', 1, 1)"
    )
    store._conn.execute(
        "insert into hospital_staff (user_id, hospital_id, staff_role, is_active, can_manage_availability) values ('coord-eq', 'hosp-eq', 'emergency_coordinator', 1, 0)"
    )
    store._conn.execute(
        "insert into role_applications (id, user_id, requested_role, status, hospital_id, created_at) values ('ra-hosp-eq', 'adm-eq', 'hospital_staff', 'approved', 'hosp-eq', '2026-12-01T10:00:00Z')"
    )
    store._conn.commit()

    h_admin_eq = {"Authorization": "Bearer dev:adm-eq:hospital_staff:hosp-eq:hospital_admin"}
    h_coord_eq = {"Authorization": "Bearer dev:coord-eq:hospital_staff:hosp-eq:emergency_coordinator"}
    h_bed_mgr = {"Authorization": "Bearer dev:bed-eq:hospital_staff:hosp-eq:bed_manager"}

    # 1. Unauthorized staff (bed_manager & non-authorized coordinator) cannot toggle availability (403)
    assert client.put(
        "/api/v1/hospital/hosp-eq/availability",
        headers=h_bed_mgr,
        json={"is_accepting_emergencies": False, "reason": "Try"},
    ).status_code == 403
    assert client.put(
        "/api/v1/hospital/hosp-eq/availability",
        headers=h_coord_eq,
        json={"is_accepting_emergencies": False, "reason": "Not explicitly authorized yet"},
    ).status_code == 403

    # 2. Disabling availability is always possible for hospital_admin even when pending/unconfirmed
    dis_res = client.put(
        "/api/v1/hospital/hosp-eq/availability",
        headers=h_admin_eq,
        json={"is_accepting_emergencies": False, "reason": "Offline during onboarding"},
    )
    assert dis_res.status_code == 200
    assert dis_res.json()["is_accepting_emergencies"] is False
    assert dis_res.json()["availability_updated_by"] == "adm-eq"

    # 3. Enabling availability blocked while unverified (403), and after verifying blocked until readiness confirmed (409)
    assert client.put(
        "/api/v1/hospital/hosp-eq/availability",
        headers=h_admin_eq,
        json={"is_accepting_emergencies": True},
    ).status_code == 403

    # Add two equipment items for hosp-eq -> BOTH start 'pending'
    eq1 = client.put(
        "/api/v1/hospital/hosp-eq/equipment",
        headers=h_admin_eq,
        json={"name": "ICU Ventilator A1", "category": "ventilator", "total_qty": 4, "available_qty": 4, "in_use_qty": 0, "out_of_service_qty": 0, "status": "available"},
    ).json()
    eq2 = client.put(
        "/api/v1/hospital/hosp-eq/equipment",
        headers=h_admin_eq,
        json={"name": "Defib X2", "category": "defibrillator", "total_qty": 2, "available_qty": 2, "in_use_qty": 0, "out_of_service_qty": 0, "status": "available"},
    ).json()
    assert eq1["verification_status"] == "pending"
    assert eq2["verification_status"] == "pending"

    # Approve hospital registration -> MUST NOT verify equipment items!
    h_ver = client.post(
        "/api/v1/verification/submit",
        headers=h_admin_eq,
        json={"subject_type": "hospital", "subject_id": "hosp-eq", "application_id": "ra-hosp-eq", "extracted_data": {"registration_number": "KA-BLR-HOSP-777"}},
    )
    assert h_ver.status_code == 201
    assert client.post(f"/api/v1/admin/verification/{h_ver.json()['id']}/decide", headers=H_ADMIN, json={"decision": "approved"}).status_code == 200
    eq_rows = store._conn.execute("select id, verification_status from hospital_equipment where hospital_id='hosp-eq'").fetchall()
    assert all(r["verification_status"] == "pending" for r in eq_rows)

    # Verified hospital with unconfirmed readiness still blocked from enabling availability (409)
    assert client.put(
        "/api/v1/hospital/hosp-eq/availability",
        headers=h_admin_eq,
        json={"is_accepting_emergencies": True},
    ).status_code == 409

    # Confirm readiness -> authorize coordinator -> coordinator enables availability -> audit logged!
    assert client.put(
        "/api/v1/hospital/hosp-eq/readiness",
        headers=h_admin_eq,
        json={"ed_available": True, "doctors_available": 2, "nurses_available": 3, "icu_ready": True, "oxygen_ready": True, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting"},
    ).status_code == 200
    store._conn.execute("update hospital_staff set can_manage_availability = 1 where user_id = 'coord-eq'")
    store._conn.commit()
    en_res = client.put(
        "/api/v1/hospital/hosp-eq/availability",
        headers=h_coord_eq,
        json={"is_accepting_emergencies": True, "reason": "ED staffed and ready"},
    )
    assert en_res.status_code == 200
    assert en_res.json()["is_accepting_emergencies"] is True
    assert en_res.json()["availability_updated_by"] == "coord-eq"

    # 4. Per-item equipment verification: cannot pass hospital_id or another hospital's equipment ID
    assert client.post(
        "/api/v1/verification/submit",
        headers=h_admin_eq,
        json={"subject_type": "equipment", "subject_id": "hosp-eq", "application_id": "ra-hosp-eq", "extracted_data": {}},
    ).status_code == 403
    assert client.post(
        "/api/v1/verification/submit",
        headers=h_admin_eq,
        json={"subject_type": "equipment", "application_id": "ra-hosp-eq", "extracted_data": {}},
    ).status_code == 400

    # Verify eq1 (ventilator) ONLY; reject eq2 (defibrillator)
    eq1_sub = client.post(
        "/api/v1/verification/submit",
        headers=h_admin_eq,
        json={"subject_type": "equipment", "subject_id": eq1["id"], "application_id": "ra-hosp-eq", "extracted_data": {"serial": "VENT-101"}},
    )
    assert eq1_sub.status_code == 201 and eq1_sub.json()["subject_id"] == eq1["id"]
    assert client.post(f"/api/v1/admin/verification/{eq1_sub.json()['id']}/decide", headers=H_ADMIN, json={"decision": "approved", "note": "Serial verified"}).status_code == 200

    eq2_sub = client.post(
        "/api/v1/verification/submit",
        headers=h_admin_eq,
        json={"subject_type": "equipment", "subject_id": eq2["id"], "application_id": "ra-hosp-eq", "extracted_data": {"serial": "BAD-0"}},
    )
    assert eq2_sub.status_code == 201
    assert client.post(f"/api/v1/admin/verification/{eq2_sub.json()['id']}/decide", headers=H_ADMIN, json={"decision": "rejected", "note": "Calibration expired"}).status_code == 200

    # Public availability reveals ONLY verified equipment ('ventilator'), never failed ('defibrillator')
    pub = client.get("/api/v1/hospitals/public-availability?hospital_id=hosp-eq", headers=H_CIT1)
    assert pub.status_code == 200
    assert pub.json()["hospitals"][0]["available_equipment_categories"] == ["ventilator"]

    logs = client.get("/api/v1/admin/audit-logs", headers=H_ADMIN).json()["logs"]
    assert any(l["action"] == "hospital_availability_changed" for l in logs)


def test_driver_eligibility_guards_across_roles_and_verification_states() -> None:
    client = TestClient(app)
    store = reset_store_for_tests(":memory:")

    # Citizen cannot use driver endpoints even if payload pretends driver intent
    assert client.put("/api/v1/driver/availability", headers=H_CIT1, json={"is_online": True}).status_code == 403
    assert client.get("/api/v1/driver/offers", headers=H_CIT1).status_code == 403
    assert client.post("/api/v1/driver/emergencies/em-x/respond", headers=H_CIT1, json={"accept": True}).status_code == 403

    # Create a real emergency first from H_CIT1 while drv-1 & drv-2 are online
    sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Kiran Rao",
            "patient_age": 38,
            "contact_phone": "+919800001234",
            "pickup_address": "Indiranagar 100ft Rd",
            "latitude": 12.9718,
            "longitude": 77.5950,
        },
    )
    assert sos.status_code == 201
    eid = sos.json()["id"]

    # Insert drivers in pending / failed / suspended / missing-ambulance / missing-role states
    cases = [
        ("drv-pending", True, "pending", 0, "verified"),
        ("drv-rejected", True, "failed", 0, "verified"),
        ("drv-suspended", True, "verified", 1, "verified"),
        ("drv-unver-amb", True, "verified", 0, "pending"),
        ("drv-no-role", False, "verified", 0, "verified"),
    ]
    for uid, give_role, drv_status, is_susp, amb_status in cases:
        store._conn.execute(
            """insert into drivers
               (user_id, full_name, mobile, licence_number, licence_expiry, ambulance_registration, ambulance_type, verification_status, is_online, is_suspended, latitude, longitude)
               values (?,?, '+919900000001', ?, '2030-01-01', ?, 'BLS', ?, 0, ?, 12.97, 77.59)""",
            (uid, uid, f"LIC-{uid}", f"REG-{uid}", drv_status, is_susp),
        )
        store._conn.execute(
            "insert into ambulances (id, driver_id, registration, verification_status, is_demo, created_at) values (?,?,?,?,0,'2026-12-01T00:00:00Z')",
            (f"amb-{uid}", uid, f"REG-{uid}", amb_status),
        )
        if give_role:
            store._conn.execute("insert into user_roles (user_id, role, created_at) values (?,'driver','2026-12-01T00:00:00Z')", (uid,))
        store._conn.commit()

        hdr = {"Authorization": f"Bearer dev:{uid}:driver"}
        assert client.put("/api/v1/driver/availability", headers=hdr, json={"is_online": True}).status_code == 403
        assert client.get("/api/v1/driver/offers", headers=hdr).status_code == 403
        assert client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=hdr, json={"accept": True}).status_code == 403
        # Requirement D: ineligible drivers can still safely decline offers (accept=False)
        decl = client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=hdr, json={"accept": False, "reason": "Not eligible"})
        assert decl.status_code == 200
        assert decl.json()["status"] == "rejected"

    # Approved active driver with verified ambulance & driver role goes online and accepts
    assert client.put("/api/v1/driver/availability", headers=H_DRV1, json={"is_online": True, "latitude": 12.972, "longitude": 77.595}).status_code == 200
    assert client.get("/api/v1/driver/offers", headers=H_DRV1).status_code == 200
    accept_res = client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True})
    assert accept_res.status_code == 200
    assert accept_res.json()["claimed"] is True

    # Verify citizen, hospital staff, dispatcher, and admin routes still operate as expected
    assert client.get(f"/api/v1/emergencies/{eid}", headers=H_CIT1).status_code == 200
    assert client.post(f"/api/v1/hospital/emergencies/{eid}/respond", headers=H_HOSP2, json={"accept": True}).status_code == 200
    assert client.get(f"/api/v1/dispatch/emergencies/{eid}", headers=H_DISP).status_code == 200
    assert client.get("/api/v1/admin/audit-logs", headers=H_ADMIN).status_code == 200

    # Active-trip mid-route suspension & dispatcher-controlled handoff (no broad bypass!)
    assert client.post(
        f"/api/v1/driver/emergencies/{eid}/status",
        headers=H_DRV1,
        json={"next_status": "EN_ROUTE_TO_PATIENT"},
    ).status_code == 200
    assert client.post(
        f"/api/v1/driver/emergencies/{eid}/status",
        headers=H_DRV1,
        json={"next_status": "ARRIVED_AT_PICKUP"},
    ).status_code == 200
    assert client.post(
        f"/api/v1/driver/emergencies/{eid}/status",
        headers=H_DRV1,
        json={"next_status": "PATIENT_ONBOARD"},
    ).status_code == 200

    # Suspend drv-1 while patient is onboard
    store._conn.execute("update drivers set is_suspended = 1 where user_id = 'drv-1'")
    store._conn.commit()
    assert client.post(
        f"/api/v1/driver/emergencies/{eid}/status",
        headers=H_DRV1,
        json={"next_status": "EN_ROUTE_TO_HOSPITAL", "hospital_id": "hosp-2"},
    ).status_code == 403

    # Non-dispatchers (admin/citizen/driver) forbidden from calling dispatcher handoff
    for non_disp in (H_ADMIN, H_CIT1, H_DRV2):
        assert client.post(
            f"/api/v1/dispatch/emergencies/{eid}/reassign",
            headers=non_disp,
            json={"reason": "Suspension handoff", "new_driver_id": "drv-2"},
        ).status_code == 403

    # Post-pickup trip cannot be dropped to pool without a replacement eligible driver (400)
    assert client.post(
        f"/api/v1/dispatch/emergencies/{eid}/reassign",
        headers=H_DISP,
        json={"reason": "Drop attempt"},
    ).status_code == 400

    # Ineligible replacement driver is rejected (403)
    assert client.post(
        f"/api/v1/dispatch/emergencies/{eid}/reassign",
        headers=H_DISP,
        json={"reason": "Bad unit", "new_driver_id": "drv-pending"},
    ).status_code == 403

    # Dispatcher initiates explicit post-pickup physical handoff to drv-2 -> custody MUST NOT switch yet!
    handoff = client.post(
        f"/api/v1/dispatch/emergencies/{eid}/reassign",
        headers=H_DISP,
        json={"reason": "Primary driver suspended mid-trip", "new_driver_id": "drv-2"},
    )
    assert handoff.status_code == 200
    assert handoff.json()["handoff_mode"] == "pending_physical_handoff"
    assert handoff.json()["handoff_status"] == "pending_pickup_handoff"
    hid = handoff.json()["handoff_id"]
    assert hid is not None
    # Custody, ambulance_id, and registration stay on original unit drv-1 until physical confirmation!
    assert handoff.json()["driver_id"] == "drv-1"
    assert handoff.json()["ambulance_id"] == "amb-drv-1"

    # Record GPS as drv-1 before handoff confirmation, verify citizen/hospital still see drv-1 + original GPS
    assert client.post(
        "/api/v1/driver/location",
        headers=H_DRV1,
        json={"emergency_id": eid, "latitude": 12.9711, "longitude": 77.5944, "source": "gps"},
    ).status_code == 200
    # Replacement driver drv-2 CANNOT post trip GPS or claim another unrelated emergency while handoff is pending!
    assert client.post(
        "/api/v1/driver/location",
        headers=H_DRV2,
        json={"emergency_id": eid, "latitude": 12.9899, "longitude": 77.6199, "source": "gps"},
    ).status_code == 403
    snap_pending = client.get(f"/api/v1/emergencies/{eid}", headers=H_CIT1).json()
    assert snap_pending["driver_id"] == "drv-1"
    assert snap_pending["ambulance_id"] == "amb-drv-1"
    assert snap_pending["ambulance_registration"] == "KA-01-LS-108"
    assert snap_pending["last_known_location"]["latitude"] == 12.9711
    assert snap_pending["pending_handoff"]["id"] == hid

    # Duplicate pending handoff on the same trip is blocked (409)
    assert client.post(
        f"/api/v1/dispatch/emergencies/{eid}/reassign",
        headers=H_DISP,
        json={"reason": "Duplicate handoff", "new_driver_id": "drv-2"},
    ).status_code == 409

    # Citizen, admin, hospital staff, and outgoing driver drv-1 are forbidden from confirming handoff (403)
    for bad_confirmer in (H_CIT1, H_ADMIN, H_HOSP2, H_DRV1):
        assert client.post(f"/api/v1/handoffs/{hid}/confirm", headers=bad_confirmer).status_code == 403

    # Dispatcher cancels unconfirmed handoff -> original custody (drv-1) stays intact
    assert client.post(f"/api/v1/dispatch/handoffs/{hid}/cancel", headers=H_CIT1, json={"reason": "Unauthorized"}).status_code == 403
    cancel_res = client.post(f"/api/v1/dispatch/handoffs/{hid}/cancel", headers=H_DISP, json={"reason": "Switching backup unit"})
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"
    assert client.get(f"/api/v1/emergencies/{eid}", headers=H_CIT1).json()["driver_id"] == "drv-1"

    # Re-initiate handoff to drv-2, then suspend drv-2 -> confirm MUST fail closed (403) and preserve drv-1 custody
    hid2 = client.post(
        f"/api/v1/dispatch/emergencies/{eid}/reassign",
        headers=H_DISP,
        json={"reason": "Backup rendezvous", "new_driver_id": "drv-2"},
    ).json()["handoff_id"]
    store._conn.execute("update drivers set is_suspended = 1 where user_id = 'drv-2'")
    store._conn.commit()
    assert client.post(f"/api/v1/handoffs/{hid2}/confirm", headers=H_DISP).status_code == 403
    assert client.get(f"/api/v1/emergencies/{eid}", headers=H_CIT1).json()["driver_id"] == "drv-1"

    # Restore drv-2 eligibility; incoming driver drv-2 confirms physical handoff -> custody, ambulance & GPS switch atomically!
    store._conn.execute("update drivers set is_suspended = 0 where user_id = 'drv-2'")
    store._conn.commit()
    conf_res = client.post(f"/api/v1/handoffs/{hid2}/confirm", headers=H_DRV2)
    assert conf_res.status_code == 200
    assert conf_res.json()["status"] == "confirmed"
    assert conf_res.json()["confirmed_by"] == "drv-2"

    assert client.post(
        "/api/v1/driver/location",
        headers=H_DRV2,
        json={"emergency_id": eid, "latitude": 12.9805, "longitude": 77.6105, "source": "gps"},
    ).status_code == 200
    snap_after = client.get(f"/api/v1/emergencies/{eid}", headers=H_CIT1).json()
    assert snap_after["driver_id"] == "drv-2"
    assert snap_after["ambulance_id"] == "amb-drv-2"
    assert snap_after["ambulance_registration"] == "KA-01-LS-204"
    assert snap_after["last_known_location"]["latitude"] == 12.9805

    logs = client.get("/api/v1/admin/audit-logs", headers=H_ADMIN).json()["logs"]
    assert any(l["action"] == "dispatcher_handoff_initiated" for l in logs)
    assert any(l["action"] == "dispatcher_handoff_cancelled" for l in logs)
    assert any(l["action"] == "patient_handoff_confirmed" and l["details"]["to_ambulance_id"] == "amb-drv-2" for l in logs)

    # Replacement driver drv-2 advances to EN_ROUTE_TO_HOSPITAL and ARRIVED_AT_HOSPITAL -> hospital notified!
    assert client.post(
        f"/api/v1/driver/emergencies/{eid}/status",
        headers=H_DRV2,
        json={"next_status": "EN_ROUTE_TO_HOSPITAL", "hospital_id": "hosp-2", "eta_minutes": 4},
    ).status_code == 200
    assert client.post(
        f"/api/v1/driver/emergencies/{eid}/status",
        headers=H_DRV2,
        json={"next_status": "ARRIVED_AT_HOSPITAL"},
    ).status_code == 200

    hosp_notifs = [
        r["kind"]
        for r in store._conn.execute(
            "select kind from notifications where emergency_id = ? and user_id = 'staff-2'",
            (eid,),
        ).fetchall()
    ]
    for expected_kind in ("handoff_initiated", "handoff_cancelled", "trip_reassigned", "incoming_patient", "ambulance_arrived"):
        assert expected_kind in hosp_notifs, f"Missing expected hospital notification kind: {expected_kind}"

    # Verify concurrent/duplicate emergency claim guard alongside pre-pickup hospital notification
    sos2 = client.post(
        "/api/v1/emergencies",
        headers=H_CIT2,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Sita Nair",
            "patient_age": 42,
            "contact_phone": "+919800009999",
            "pickup_address": "Koramangala 4th Block",
            "latitude": 12.9718,
            "longitude": 77.5950,
        },
    )
    assert sos2.status_code == 201
    eid2 = sos2.json()["id"]
    store._conn.execute("update drivers set is_suspended = 0, is_online = 1 where user_id = 'drv-1'")
    store._conn.execute("update drivers set is_online = 1 where user_id = 'drv-2'")
    store._conn.commit()
    assert client.post(f"/api/v1/driver/emergencies/{eid2}/respond", headers=H_DRV1, json={"accept": True}).status_code == 200
    # Second driver attempting simultaneous/duplicate claim is blocked (409)
    assert client.post(f"/api/v1/driver/emergencies/{eid2}/respond", headers=H_DRV2, json={"accept": True}).status_code == 409
    # Pre-pickup reassignment notifies attached hospital and prevents duplicate active assignment
    assert client.post(f"/api/v1/hospital/emergencies/{eid2}/respond", headers=H_HOSP2, json={"accept": True}).status_code == 200
    pre_re = client.post(
        f"/api/v1/dispatch/emergencies/{eid2}/reassign",
        headers=H_DISP,
        json={"reason": "Pre-pickup flat tire"},
    )
    assert pre_re.status_code == 200
    assert pre_re.json()["reassigned_pool"] is True
    assert any(
        r["kind"] == "trip_cancelled"
        for r in store._conn.execute("select kind from notifications where emergency_id = ? and user_id = 'staff-2'", (eid2,)).fetchall()
    )

    # Concurrent simultaneous driver claim + dispatcher reassignment race: at most 1 claim wins (`200`), rest hit `409`
    from concurrent.futures import ThreadPoolExecutor

    def _claim(hdr: dict[str, str]) -> int:
        return client.post(f"/api/v1/driver/emergencies/{eid2}/respond", headers=hdr, json={"accept": True}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(_claim, [H_DRV1, H_DRV2]))
    assert sorted(codes) == [200, 409]


def test_driver_trips_hospital_choices_and_full_citizen_sync_progression() -> None:
    client = TestClient(app)
    reset_store_for_tests(":memory:")

    sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Arun Sharma",
            "patient_age": 60,
            "contact_phone": "+919800001111",
            "pickup_address": "MG Road Station",
            "latitude": 12.9756,
            "longitude": 77.6066,
        },
    )
    assert sos.status_code == 201
    eid = sos.json()["id"]

    # Verified driver lists offers & accepts
    offers = client.get("/api/v1/driver/offers", headers=H_DRV1).json()["offers"]
    assert any(o["emergency_id"] == eid for o in offers)
    claim = client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True})
    assert claim.status_code == 200
    assert claim.json()["claimed"] is True

    # Driver trips list & hospital choices work cleanly
    trips = client.get("/api/v1/driver/trips", headers=H_DRV1).json()["trips"]
    assert len(trips) == 1
    assert trips[0]["emergency_type"] == "heart_breathing"
    choices = client.get("/api/v1/hospitals/choices", headers=H_DRV1).json()["hospitals"]
    assert len(choices) >= 1
    target_hosp = choices[0]["hospital_id"]

    # Labelled demo telemetry syncs to Citizen snapshot cleanly
    assert client.post(
        "/api/v1/driver/location",
        headers=H_DRV1,
        json={"emergency_id": eid, "latitude": 12.9733, "longitude": 77.5999, "source": "demo"},
    ).status_code == 200

    # Progress full Milestone 3 journey: EN_ROUTE -> ARRIVED_AT_PICKUP -> PATIENT_ONBOARD -> EN_ROUTE_TO_HOSPITAL -> ARRIVED -> COMPLETED
    for nxt, extra in (
        ("EN_ROUTE_TO_PATIENT", {}),
        ("ARRIVED_AT_PICKUP", {}),
        ("PATIENT_ONBOARD", {}),
        ("EN_ROUTE_TO_HOSPITAL", {"hospital_id": target_hosp, "eta_minutes": 6}),
        ("ARRIVED_AT_HOSPITAL", {}),
        ("COMPLETED", {}),
    ):
        res = client.post(
            f"/api/v1/driver/emergencies/{eid}/status",
            headers=H_DRV1,
            json={"next_status": nxt, **extra},
        )
        assert res.status_code == 200

    cit_snap = client.get(f"/api/v1/emergencies/{eid}", headers=H_CIT1).json()
    assert cit_snap["request_status"] == "completed"
    assert cit_snap["driver_status"] == "COMPLETED"
    assert cit_snap["hospital_id"] == target_hosp
    assert cit_snap["last_known_location"]["source"] == "demo"


def test_admin_verification_queue_inspection_and_driver_approval_flow() -> None:
    from app.services.store import get_store

    client = TestClient(app)
    store = get_store()

    # Citizen 'vikas-uid' submits a role application and verification documents
    store._conn.execute(
        "insert into role_applications (id, user_id, requested_role, status, hospital_id, created_at) values (?,?,?,?,?,?)",
        ("ra-vikas-1", "vikas-uid", "driver", "pending", None, "2026-12-03T08:00:00Z"),
    )
    store._conn.commit()
    h_vikas = {"Authorization": "Bearer dev:vikas-uid:citizen"}

    sub = client.post(
        "/api/v1/verification/submit",
        headers=h_vikas,
        json={
            "subject_type": "driver",
            "subject_id": "vikas-uid",
            "application_id": "ra-vikas-1",
            "extracted_data": {
                "full_name": "Vikas",
                "mobile": "+919876543210",
                "licence_number": "KA0120260001",
                "licence_expiry": "2029-12-31",
                "ambulance_registration": "KA01AB9999",
                "ambulance_type": "BLS",
                "vehicle_model": "Force Traveller",
                "fitness_expiry": "2028-12-31",
                "insurance_expiry": "2028-12-31",
                "licence_doc_ref": "docs/vikas_dl.jpg",
                "rc_fitness_doc_ref": "docs/vikas_rc.jpg",
                "insurance_doc_ref": "docs/vikas_ins.jpg",
                "documents_uploaded": True,
            },
        },
    )
    assert sub.status_code == 201
    rec_id = sub.json()["id"]

    # Non-admins (citizen, driver, dispatcher) CANNOT access admin queue or approve/reject
    assert client.get("/api/v1/admin/verifications", headers=h_vikas).status_code == 403
    assert client.get("/api/v1/admin/verifications", headers=H_DRV1).status_code == 403
    assert client.get("/api/v1/admin/verifications", headers=H_DISP).status_code == 403
    assert (
        client.post(
            f"/api/v1/admin/verification/{rec_id}/decide",
            headers=h_vikas,
            json={"decision": "approved", "note": "self-approve attempt"},
        ).status_code
        == 403
    )

    # Admin inspects queue; external official RTO check must stay unverified/advisory
    queue = client.get("/api/v1/admin/verifications?outcome=needs_review", headers=H_ADMIN)
    assert queue.status_code == 200
    items = queue.json()["items"]
    vikas_item = next(i for i in items if i["record_id"] == rec_id)
    assert vikas_item["applicant_name"] == "Vikas"
    assert vikas_item["extracted_data"]["licence_doc_ref"] == "docs/vikas_dl.jpg"
    assert vikas_item["outcome"] == "needs_review"
    assert any(c["key"] == "official_source" and c["passed"] is False for c in vikas_item["advisory_checks"])

    # Rejecting without a reason must fail validation (422)
    bad_rej = client.post(
        f"/api/v1/admin/verification/{rec_id}/decide",
        headers=H_ADMIN,
        json={"decision": "rejected", "note": "  "},
    )
    assert bad_rej.status_code == 422

    # Admin approves -> grants driver role, sets drivers.verification_status='verified', updates verification_records
    ok_dec = client.post(
        f"/api/v1/admin/verification/{rec_id}/decide",
        headers=H_ADMIN,
        json={"decision": "approved", "note": "DL, RC & insurance verified manually"},
    )
    assert ok_dec.status_code == 200
    assert ok_dec.json()["outcome"] == "verified"

    drv_row = store._conn.execute("select * from drivers where user_id = ?", ("vikas-uid",)).fetchone()
    ra_row = store._conn.execute("select * from role_applications where id = ?", ("ra-vikas-1",)).fetchone()
    role_row = store._conn.execute(
        "select 1 from user_roles where user_id = ? and role = 'driver'",
        ("vikas-uid",),
    ).fetchone()
    assert drv_row is not None
    assert drv_row["verification_status"] == "verified"
    assert ra_row["status"] == "approved"
    assert role_row is not None

    logs = client.get("/api/v1/admin/audit-logs", headers=H_ADMIN).json()["logs"]
    assert any(l["action"] == "admin_verification_decision" and l["resource_id"] == rec_id for l in logs)


def test_driver_source_fidelity_hospital_coords_and_vehicle_endpoints() -> None:
    client = TestClient(app)

    # Demo availability source must be stored as 'demo', never coerced to 'gps'
    demo_avail = client.put(
        "/api/v1/driver/availability",
        headers=H_DRV1,
        json={"is_online": True, "latitude": 12.972, "longitude": 77.596, "source": "demo"},
    )
    assert demo_avail.status_code == 200
    assert demo_avail.json()["location_source"] == "demo"

    gps_avail = client.put(
        "/api/v1/driver/availability",
        headers=H_DRV1,
        json={"is_online": True, "latitude": 12.975, "longitude": 77.601, "source": "gps"},
    )
    assert gps_avail.status_code == 200
    assert gps_avail.json()["location_source"] == "gps"

    # Citizen SOS -> claim -> select hospital -> trips endpoint preserves hospital coordinates
    sos = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "accident_injury",
            "for_self": True,
            "patient_name": "Kiran Rao",
            "patient_age": 31,
            "contact_phone": "+919800002222",
            "pickup_address": "Indiranagar",
            "latitude": 12.978,
            "longitude": 77.641,
        },
    ).json()
    eid = sos["id"]
    assert client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True}).status_code == 200
    choices = client.get("/api/v1/hospitals/choices", headers=H_DRV1).json()["hospitals"]
    hosp = choices[0]
    for nxt, extra in (
        ("EN_ROUTE_TO_PATIENT", {}),
        ("ARRIVED_AT_PICKUP", {}),
        ("PATIENT_ONBOARD", {}),
        ("EN_ROUTE_TO_HOSPITAL", {"hospital_id": hosp["hospital_id"], "eta_minutes": 7}),
    ):
        assert client.post(f"/api/v1/driver/emergencies/{eid}/status", headers=H_DRV1, json={"next_status": nxt, **extra}).status_code == 200

    trips = client.get("/api/v1/driver/trips", headers=H_DRV1).json()["trips"]
    active = next(t for t in trips if t["request_id"] == eid)
    assert active["hospital_latitude"] == hosp["latitude"]
    assert active["hospital_longitude"] == hosp["longitude"]
    assert active["hospital_address"] == hosp["address"]

    # Vehicle equipment checklist & issue reporting APIs enforce role & validation
    assert (
        client.post(
            "/api/v1/driver/equipment-check",
            headers=H_CIT1,
            json={"oxygen_ready": True},
        ).status_code
        == 403
    )
    chk = client.post(
        "/api/v1/driver/equipment-check",
        headers=H_DRV1,
        json={
            "oxygen_ready": True,
            "defibrillator_ready": True,
            "stretcher_ready": True,
            "first_aid_ready": True,
            "suction_ready": False,
            "monitor_ready": True,
            "notes": "All checks recorded",
        },
    )
    assert chk.status_code == 200
    assert chk.json()["suction_ready"] is False

    bad_iss = client.post(
        "/api/v1/driver/vehicle-issues",
        headers=H_DRV1,
        json={"category": "tires", "severity": "high", "description": "no"},
    )
    assert bad_iss.status_code == 422
    iss = client.post(
        "/api/v1/driver/vehicle-issues",
        headers=H_DRV1,
        json={"category": "oxygen_system", "severity": "high", "description": "Primary valve pressure gauge leaking"},
    )
    assert iss.status_code == 200
    assert iss.json()["status"] == "open"
