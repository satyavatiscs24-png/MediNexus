from __future__ import annotations

import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
for p in (str(BACKEND_DIR), str(REPO_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.main import app  # noqa: E402
from app.services.store import CoordinationStore, get_store, reset_store_for_tests  # noqa: E402

H_CIT1 = {"Authorization": "Bearer dev:cit-1:citizen"}
H_DRV1 = {"Authorization": "Bearer dev:drv-1:driver"}
H_HOSP1_COORD = {"Authorization": "Bearer dev:staff-1:hospital_staff:hosp-1:emergency_coordinator"}
H_HOSP1_ADMIN = {"Authorization": "Bearer dev:staff-1a:hospital_staff:hosp-1:hospital_admin"}
H_HOSP1_BED = {"Authorization": "Bearer dev:staff-1b:hospital_staff:hosp-1:bed_manager"}
H_HOSP1_EQ = {"Authorization": "Bearer dev:staff-1e:hospital_staff:hosp-1:equipment_manager"}
H_HOSP2_ADMIN = {"Authorization": "Bearer dev:staff-2:hospital_staff:hosp-2:hospital_admin"}


def setup_function() -> None:
    reset_store_for_tests(":memory:")


def test_hospital_portal_rbac_and_privacy_redaction() -> None:
    client = TestClient(app)

    # Citizen and driver cannot access hospital portal dashboard or mutations
    assert client.get("/api/v1/hospital/dashboard", headers=H_CIT1).status_code == 403
    assert client.get("/api/v1/hospital/dashboard", headers=H_DRV1).status_code == 403

    # Citizen creates critical emergency
    em = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Kavita Rao",
            "patient_age": 61,
            "contact_phone": "+919845012345",
            "pickup_address": "12th Main Indiranagar, Bengaluru",
            "latitude": 12.9718,
            "longitude": 77.6412,
            "notes": "Acute chest discomfort",
        },
    ).json()

    dash = client.get("/api/v1/hospital/dashboard", headers=H_HOSP1_COORD)
    assert dash.status_code == 200
    body = dash.json()
    assert body["hospital"]["id"] == "hosp-1"
    assert body["capabilities"]["staff_roster_scope"] == "self_only_rls"
    assert len(body["redirect_hospitals"]) >= 2
    assert len(body["requests"]) == 1
    req = body["requests"][0]
    assert req["reference"] == em["reference"]
    assert req["pickup_address"] == "Area Redacted (Hospital View)"
    assert "contact_phone" not in req or req.get("contact_phone") is None


def test_hospital_role_enforcement_across_beds_equipment_readiness_availability() -> None:
    client = TestClient(app)
    valid_beds = {
        "general_total": 60, "general_available": 20, "general_occupied": 40,
        "emergency_total": 20, "emergency_available": 8, "emergency_occupied": 12,
        "icu_total": 16, "icu_available": 5, "icu_occupied": 11,
        "isolation_total": 8, "isolation_available": 4, "isolation_occupied": 4,
        "pediatric_total": 12, "pediatric_available": 6, "pediatric_occupied": 6,
        "temporarily_unavailable_beds": 1,
    }

    # bed_manager allowed on beds, forbidden on equipment/readiness/availability
    assert client.put("/api/v1/hospital/hosp-1/beds", headers=H_HOSP1_BED, json=valid_beds).status_code == 200
    assert client.put(
        "/api/v1/hospital/hosp-1/equipment",
        headers=H_HOSP1_BED,
        json={"name": "BiPAP Unit", "category": "ventilator", "total_qty": 4, "available_qty": 4, "in_use_qty": 0, "out_of_service_qty": 0, "status": "available"},
    ).status_code == 403
    assert client.put(
        "/api/v1/hospital/hosp-1/readiness",
        headers=H_HOSP1_BED,
        json={"ed_available": True, "doctors_available": 3, "nurses_available": 8, "icu_ready": True, "oxygen_ready": True, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting"},
    ).status_code == 403
    assert client.put(
        "/api/v1/hospital/hosp-1/availability",
        headers=H_HOSP1_BED,
        json={"is_accepting_emergencies": False, "reason": "Unauthorized"},
    ).status_code == 403

    # equipment_manager allowed on equipment/maintenance, forbidden on beds/readiness
    eq_res = client.put(
        "/api/v1/hospital/hosp-1/equipment",
        headers=H_HOSP1_EQ,
        json={"name": "Syringe Pump", "category": "other", "total_qty": 5, "available_qty": 4, "in_use_qty": 1, "out_of_service_qty": 0, "status": "available"},
    )
    assert eq_res.status_code == 200
    eq_id = eq_res.json()["id"]
    maint_res = client.post(
        f"/api/v1/hospital/hosp-1/equipment/{eq_id}/maintenance",
        headers=H_HOSP1_EQ,
        json={"action": "marked_out_of_service", "notes": "Battery alarm on bench test"},
    )
    assert maint_res.status_code == 200
    assert client.put("/api/v1/hospital/hosp-1/beds", headers=H_HOSP1_EQ, json=valid_beds).status_code == 403

    # Verify maintenance persisted & toggled status cleanly
    dash = client.get("/api/v1/hospital/dashboard", headers=H_HOSP1_COORD).json()
    assert dash["capacity"]["temporarily_unavailable_beds"] == 1
    assert any(m["equipment_id"] == eq_id and m["action"] == "marked_out_of_service" for m in dash["maintenance_records"])
    assert any(e["id"] == eq_id and e["status"] == "under_maintenance" for e in dash["equipment"])

    # coordinator with can_manage_availability=0 cannot toggle master availability; hospital_admin can
    assert client.put(
        "/api/v1/hospital/hosp-1/availability",
        headers=H_HOSP1_COORD,
        json={"is_accepting_emergencies": False, "reason": "Test"},
    ).status_code == 403
    assert client.put(
        "/api/v1/hospital/hosp-1/availability",
        headers=H_HOSP1_ADMIN,
        json={"is_accepting_emergencies": False, "reason": "Scheduled maintenance"},
    ).status_code == 200


def test_hospital_admission_pipeline_decline_redirect_and_notifications() -> None:
    client = TestClient(app)

    em = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "accident_injury",
            "for_self": True,
            "patient_name": "Suresh M",
            "contact_phone": "+919900112233",
            "pickup_address": "Cubbon Park Gate 2, Bengaluru",
            "latitude": 12.9760,
            "longitude": 77.5920,
        },
    ).json()
    eid = em["id"]

    # Unread notification generated for hosp-1 staff-1; mark it read cleanly
    notifs = client.get("/api/v1/hospital/notifications", headers=H_HOSP1_COORD).json()["notifications"]
    assert len(notifs) >= 1
    nid = notifs[0]["id"]
    assert notifs[0]["read_at"] is None
    read_res = client.patch(f"/api/v1/hospital/notifications/{nid}/read", headers=H_HOSP1_COORD)
    assert read_res.status_code == 200
    assert read_res.json()["read_at"] is not None

    # hosp-2 declines and suggests hosp-1
    dec = client.post(
        f"/api/v1/hospital/emergencies/{eid}/respond",
        headers=H_HOSP2_ADMIN,
        json={"accept": False, "reason": "Trauma bay full", "suggested_hospital_id": "hosp-1"},
    )
    assert dec.status_code == 200

    # hosp-1 accepts; drv-1 claims and advances to hospital arrival
    assert client.post(f"/api/v1/hospital/emergencies/{eid}/respond", headers=H_HOSP1_COORD, json={"accept": True}).status_code == 200
    assert client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True}).status_code == 200

    # Hospital acknowledges incoming request -> admission_status = acknowledged
    ack = client.post(f"/api/v1/hospital/emergencies/{eid}/acknowledge", headers=H_HOSP1_COORD)
    assert ack.status_code == 200
    assert ack.json()["admission_status"] == "acknowledged"

    for nxt in ("EN_ROUTE_TO_PATIENT", "ARRIVED_AT_PICKUP", "PATIENT_ONBOARD", "EN_ROUTE_TO_HOSPITAL", "ARRIVED_AT_HOSPITAL"):
        assert client.post(f"/api/v1/driver/emergencies/{eid}/status", headers=H_DRV1, json={"next_status": nxt}).status_code == 200

    # Stepwise admission: ambulance_arrived -> admitted -> completed
    admit = client.post(f"/api/v1/hospital/emergencies/{eid}/admission", headers=H_HOSP1_COORD, json={"action": "admit"})
    assert admit.status_code == 200
    assert admit.json()["admission_status"] == "admitted"

    comp = client.post(f"/api/v1/hospital/emergencies/{eid}/admission", headers=H_HOSP1_COORD, json={"action": "complete"})
    assert comp.status_code == 200
    assert comp.json()["admission_status"] == "completed"
    assert comp.json()["request_status"] == "completed"


def _valid_registration_payload(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "hospital_name": "St. Theresa Emergency Hospital",
        "hospital_type": "multi_specialty",
        "address": "42 Richmond Road, Shanthala Nagar",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pin_code": "560025",
        "latitude": 12.9688,
        "longitude": 77.6012,
        "official_phone": "+918044441122",
        "official_email": "intake@sttheresa.org",
        "website": "https://sttheresa.org",
        "registration_number": "KA-KPME-2026-4410",
        "issuing_authority": "Karnataka KPME Authority",
        "registration_valid_until": "2030-12-31",
        "certificate_doc_ref": "docs/kpme-certificate-2026.pdf",
        "authority_letter_doc_ref": "docs/board-auth-letter.pdf",
        "admin_full_name": "Dr. Rajeshwari Nair",
        "admin_email": "rajeshwari@sttheresa.org",
        "admin_mobile": "+919845098450",
        "password": "StrongPassword!123",
        "confirm_password": "StrongPassword!123",
        "confirmed_accurate": True,
    }
    base.update(overrides)
    return base


def test_hospital_registration_duplicates_pending_denial_and_admin_approval() -> None:
    client = TestClient(app)
    H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}

    # 1. Submit new hospital application (must stay pending & NOT accepting emergencies & no hospital_staff yet)
    reg = client.post("/api/v1/hospitals/register", json=_valid_registration_payload())
    assert reg.status_code == 201
    data = reg.json()
    uid = data["user_id"]
    hid = data["hospital_id"]
    vid = data["verification_record_id"]
    assert data["application_status"] == "pending"
    assert data["hospital_verification_status"] == "pending"
    assert data["verification_outcome"] == "needs_review"
    assert data["is_accepting_emergencies"] is False
    assert data["application_reference"].startswith("HOSP-")

    # 2. Duplicate hospital name, duplicate registration number, and duplicate email blocked (409)
    assert client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            registration_number="KA-OTHER-9999",
            admin_email="other@sttheresa.org",
        ),
    ).status_code == 409
    assert client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            hospital_name="Different Clinic",
            admin_email="other2@sttheresa.org",
        ),
    ).status_code == 409
    assert client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            hospital_name="Different Clinic 2",
            registration_number="KA-OTHER-8888",
        ),
    ).status_code == 409

    # 3. Pending applicant can view their own onboarding status, CANNOT open hospital dashboard or self-approve
    h_pending = {"Authorization": f"Bearer dev:{uid}:citizen"}
    assert client.get("/api/v1/hospital/dashboard", headers=h_pending).status_code == 403
    status_res = client.get("/api/v1/hospital/registration-status", headers=h_pending)
    assert status_res.status_code == 200
    assert status_res.json()["can_access_dashboard"] is False
    assert status_res.json()["hospital_verification_status"] == "pending"

    assert client.post(
        f"/api/v1/admin/verification/{vid}/decide",
        headers=h_pending,
        json={"decision": "approved", "note": "Self approve attempt"},
    ).status_code == 403

    # 4. Admin lists queue and sees complete hospital registration + document metadata
    queue = client.get("/api/v1/admin/verifications?outcome=needs_review", headers=H_ADMIN).json()["items"]
    hosp_item = next(i for i in queue if i["record_id"] == vid)
    assert hosp_item["subject_type"] == "hospital"
    assert hosp_item["hospital_name"] == "St. Theresa Emergency Hospital"
    assert hosp_item["registration_number"] == "KA-KPME-2026-4410"
    assert hosp_item["operating_hours"] == "24x7"
    assert hosp_item["extracted_data"]["certificate_doc_ref"] == "docs/kpme-certificate-2026.pdf"

    # 5. Admin approves hospital -> verifies hospital, activates founding admin, keeps acceptance OFF
    dec = client.post(
        f"/api/v1/admin/verification/{vid}/decide",
        headers=H_ADMIN,
        json={"decision": "approved", "note": "Verified against KPME certificate"},
    )
    assert dec.status_code == 200
    assert dec.json()["outcome"] == "verified"

    # 6. Approved hospital admin registration-status reports approved & unlocked; can open dashboard
    h_approved = {"Authorization": f"Bearer dev:{uid}:hospital_staff:{hid}:hospital_admin"}
    approved_status = client.get("/api/v1/hospital/registration-status", headers=h_approved)
    assert approved_status.status_code == 200
    assert approved_status.json()["application_status"] == "approved"
    assert approved_status.json()["hospital_verification_status"] == "verified"
    assert approved_status.json()["can_access_dashboard"] is True
    assert approved_status.json()["is_accepting_emergencies"] is False

    dash = client.get("/api/v1/hospital/dashboard", headers=h_approved)
    assert dash.status_code == 200
    dash_body = dash.json()
    assert dash_body["hospital"]["verification_status"] == "verified"
    assert dash_body["hospital"]["is_accepting_emergencies"] is False
    assert dash_body["staff"]["staff_role"] == "hospital_admin"
    assert dash_body["staff"]["can_manage_availability"] is True

    # Cross-hospital isolation check
    assert client.put(
        "/api/v1/hospital/hosp-1/availability",
        headers=h_approved,
        json={"is_accepting_emergencies": False, "reason": "Unauthorized"},
    ).status_code == 403


def test_hospital_registration_admin_rejection_denies_access_with_reason() -> None:
    client = TestClient(app)
    H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}

    reg = client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            hospital_name="Unverified Medical Annex",
            registration_number="KA-BAD-0001",
            admin_email="rejectme@annex.org",
        ),
    ).json()
    uid = reg["user_id"]
    hid = reg["hospital_id"]
    vid = reg["verification_record_id"]

    # Reject without reason blocked (422 / 400)
    assert client.post(
        f"/api/v1/admin/verification/{vid}/decide",
        headers=H_ADMIN,
        json={"decision": "rejected", "note": ""},
    ).status_code in {400, 422}

    # Reject with reason records failure and keeps hospital unapproved & dashboard locked
    rej = client.post(
        f"/api/v1/admin/verification/{vid}/decide",
        headers=H_ADMIN,
        json={"decision": "rejected", "note": "Registration certificate expired"},
    )
    assert rej.status_code == 200
    assert rej.json()["outcome"] == "failed"

    h_applicant = {"Authorization": f"Bearer dev:{uid}:citizen"}
    assert client.get("/api/v1/hospital/dashboard", headers=h_applicant).status_code == 403
    # Even with forged hospital_staff dev header, unverified hospital cannot access dashboard
    h_forged = {"Authorization": f"Bearer dev:{uid}:hospital_staff:{hid}:hospital_admin"}
    assert client.get("/api/v1/hospital/dashboard", headers=h_forged).status_code == 403

    st = client.get("/api/v1/hospital/registration-status", headers=h_applicant).json()
    assert st["application_status"] == "rejected"
    assert st["hospital_verification_status"] == "failed"
    assert st["reviewer_note"] == "Registration certificate expired"
    assert st["can_access_dashboard"] is False


def test_four_app_beds_equipment_specialists_driver_citizen_and_tracking() -> None:
    client = TestClient(app)
    H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}
    H_DRV1 = {"Authorization": "Bearer dev:drv-1:driver"}

    # Register & approve hospital plus leave a second pending hospital to assert unverified exclusion
    reg_ok = client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            hospital_name="St Joseph Care Center",
            registration_number="KA-STJ-2026-01",
            admin_email="admin@stjosephcare.org",
            latitude=12.9400,
            longitude=77.5738,
        ),
    ).json()
    client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            hospital_name="Pending Unapproved Clinic",
            registration_number="KA-PEND-2026-02",
            admin_email="pending@clinic.org",
        ),
    )
    hid = reg_ok["hospital_id"]
    uid = reg_ok["user_id"]
    vid = reg_ok["verification_record_id"]
    client.post(f"/api/v1/admin/verification/{vid}/decide", headers=H_ADMIN, json={"decision": "approved", "note": "Verified"})
    h_staff = {"Authorization": f"Bearer dev:{uid}:hospital_staff:{hid}:hospital_admin"}

    # Scenario 1 & 2: Add 5 available beds then decrease -> reflected in Citizen /public/hospitals
    assert client.put(
        f"/api/v1/hospital/{hid}/beds",
        headers=h_staff,
        json={
            "general_total": 10, "general_available": 5, "general_occupied": 5,
            "emergency_total": 4, "emergency_available": 2, "emergency_occupied": 2,
            "icu_total": 4, "icu_available": 3, "icu_occupied": 1,
        },
    ).status_code == 200
    pub_list = client.get("/api/v1/public/hospitals").json()["hospitals"]
    assert all(h["name"] != "Pending Unapproved Clinic" for h in pub_list)
    pub = next(h for h in pub_list if h["id"] == hid)
    assert pub["total_available_beds"] == 10
    assert pub["general_available"] == 5

    assert client.put(
        f"/api/v1/hospital/{hid}/beds",
        headers=h_staff,
        json={
            "general_total": 10, "general_available": 3, "general_occupied": 7,
            "emergency_total": 4, "emergency_available": 1, "emergency_occupied": 3,
            "icu_total": 4, "icu_available": 2, "icu_occupied": 2,
        },
    ).status_code == 200
    pub_after_dec = client.get(f"/api/v1/public/hospitals/{hid}").json()["hospital"]
    assert pub_after_dec["total_available_beds"] == 6
    assert pub_after_dec["general_available"] == 3

    # Scenario 3 & 4: Add equipment -> update qty -> visible in Citizen App; delete removes it
    eq_add = client.put(
        f"/api/v1/hospital/{hid}/equipment",
        headers=h_staff,
        json={
            "name": "Transport Ventilator",
            "category": "ventilator",
            "total_qty": 4,
            "available_qty": 3,
            "in_use_qty": 1,
            "out_of_service_qty": 0,
            "status": "available",
        },
    )
    assert eq_add.status_code == 200
    eq_id = eq_add.json()["id"]
    pub_eq = client.get(f"/api/v1/public/hospitals/{hid}").json()["hospital"]["equipment"]
    assert any(e["name"] == "Transport Ventilator" and e["available_qty"] == 3 for e in pub_eq)

    assert client.put(
        f"/api/v1/hospital/{hid}/equipment",
        headers=h_staff,
        json={
            "id": eq_id,
            "name": "Transport Ventilator",
            "category": "ventilator",
            "total_qty": 5,
            "available_qty": 5,
            "in_use_qty": 0,
            "out_of_service_qty": 0,
            "status": "available",
        },
    ).status_code == 200
    pub_eq2 = client.get(f"/api/v1/public/hospitals/{hid}").json()["hospital"]["equipment"]
    assert any(e["id"] == eq_id and e["available_qty"] == 5 for e in pub_eq2)

    # Scenario 5 & 6: Mark specialist Present -> Citizen sees Present; Mark Absent -> Citizen sees Absent
    sp_res = client.put(
        f"/api/v1/hospital/{hid}/specialists",
        headers=h_staff,
        json={
            "doctor_name": "Dr. Kavya Rao",
            "specialization": "Cardiologist",
            "is_present": True,
            "availability_date": "2026-12-04",
            "attendance_source": "manual",
        },
    )
    assert sp_res.status_code == 200
    sp_id = sp_res.json()["id"]
    pub_specs = client.get(f"/api/v1/public/hospitals/{hid}").json()["hospital"]["specialists"]
    assert any(s["doctor_name"] == "Dr. Kavya Rao" and s["is_present"] is True for s in pub_specs)

    assert client.put(
        f"/api/v1/hospital/{hid}/specialists",
        headers=h_staff,
        json={
            "id": sp_id,
            "doctor_name": "Dr. Kavya Rao",
            "specialization": "Cardiologist",
            "is_present": False,
            "availability_date": "2026-12-04",
            "attendance_source": "manual",
        },
    ).status_code == 200
    pub_specs2 = client.get(f"/api/v1/public/hospitals/{hid}").json()["hospital"]["specialists"]
    assert any(s["id"] == sp_id and s["is_present"] is False for s in pub_specs2)

    # Incomplete readiness cannot enable Ready to Receive and returns exact missing requirements
    client.put(
        f"/api/v1/hospital/{hid}/readiness",
        headers=h_staff,
        json={
            "ed_available": False, "doctors_available": 0, "nurses_available": 2,
            "icu_ready": False, "oxygen_ready": True, "equipment_ready": True,
            "temporary_overload": False, "acceptance_status": "accepting",
        },
    )
    not_ready_resp = client.put(
        f"/api/v1/hospital/{hid}/availability",
        headers=h_staff,
        json={"is_accepting_emergencies": True},
    )
    assert not_ready_resp.status_code == 409
    assert "Emergency Department (ED) Open" in not_ready_resp.json()["detail"]
    assert "Doctors On Duty" in not_ready_resp.json()["detail"]

    # Confirm readiness & enable accepting emergencies
    assert client.put(
        f"/api/v1/hospital/{hid}/readiness",
        headers=h_staff,
        json={
            "ed_available": True, "doctors_available": 4, "nurses_available": 10,
            "icu_ready": True, "oxygen_ready": True, "equipment_ready": True,
            "temporary_overload": False, "acceptance_status": "accepting",
        },
    ).status_code == 200
    assert client.put(
        f"/api/v1/hospital/{hid}/availability",
        headers=h_staff,
        json={"is_accepting_emergencies": True},
    ).status_code == 200
    assert client.get(f"/api/v1/public/hospitals/{hid}").json()["hospital"]["is_accepting_emergencies"] is True

    # Scenario 7, 8 & 9: Driver sees verified hospital choices with beds/equipment, selects it, pushes GPS -> synced to Citizen & Hospital
    choices = client.get("/api/v1/hospitals/choices", headers=H_DRV1).json()["hospitals"]
    assert all(c["name"] != "Pending Unapproved Clinic" for c in choices)
    choice = next(c for c in choices if c["hospital_id"] == hid)
    assert choice["total_available_beds"] == 6
    assert choice["is_accepting_emergencies"] is True
    assert any(e["name"] == "Transport Ventilator" for e in choice["available_equipment"])

    em_id = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Anil Kumar",
            "patient_age": 48,
            "contact_phone": "+919845099887",
            "pickup_address": "Jayanagar 4th Block, Bengaluru",
            "latitude": 12.9300,
            "longitude": 77.5800,
        },
    ).json()["id"]
    client.put("/api/v1/driver/availability", headers=H_DRV1, json={"is_online": True, "latitude": 12.931, "longitude": 77.581, "source": "gps"})
    client.post(f"/api/v1/driver/emergencies/{em_id}/respond", headers=H_DRV1, json={"accept": True})
    for nxt in ("EN_ROUTE_TO_PATIENT", "ARRIVED_AT_PICKUP", "PATIENT_ONBOARD"):
        client.post(f"/api/v1/driver/emergencies/{em_id}/status", headers=H_DRV1, json={"next_status": nxt})
    client.post(
        f"/api/v1/driver/emergencies/{em_id}/status",
        headers=H_DRV1,
        json={"next_status": "EN_ROUTE_TO_HOSPITAL", "hospital_id": hid, "eta_minutes": 6},
    )
    client.post(
        "/api/v1/driver/location",
        headers=H_DRV1,
        json={"emergency_id": em_id, "latitude": 12.9355, "longitude": 77.5777, "source": "gps"},
    )

    cit_snap = client.get(f"/api/v1/emergencies/{em_id}", headers=H_CIT1).json()
    assert cit_snap["hospital_id"] == hid
    assert cit_snap["hospital_name"] == "St Joseph Care Center"
    assert cit_snap["last_known_location"]["latitude"] == 12.9355
    assert cit_snap["last_known_location"]["source"] == "gps"

    hosp_dash = client.get("/api/v1/hospital/dashboard", headers=h_staff).json()
    trip = next(t for t in hosp_dash["incoming_trips"] if t["emergency_id"] == em_id)
    assert trip["last_known_location"]["latitude"] == 12.9355
    assert trip["last_known_location"]["source"] == "gps"


def test_admin_operations_overview_and_driver_suspension() -> None:
    client = TestClient(app)
    H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}
    H_DRV1 = {"Authorization": "Bearer dev:drv-1:driver"}

    # Citizen/driver forbidden from Admin overview & suspension
    assert client.get("/api/v1/admin/overview", headers=H_DRV1).status_code == 403
    assert client.post(
        "/api/v1/admin/drivers/drv-1/suspension",
        headers=H_DRV1,
        json={"is_suspended": True, "reason": "Unauthorized attempt"},
    ).status_code == 403

    ov = client.get("/api/v1/admin/overview", headers=H_ADMIN)
    assert ov.status_code == 200
    body = ov.json()
    assert body["summary"]["verified_hospitals"] >= 1
    assert any(d["user_id"] == "drv-1" for d in body["drivers"])

    # Suspend & reactivate driver cleanly
    susp = client.post(
        "/api/v1/admin/drivers/drv-1/suspension",
        headers=H_ADMIN,
        json={"is_suspended": True, "reason": "Compliance review"},
    )
    assert susp.status_code == 200
    assert susp.json()["is_suspended"] is True
    assert client.put("/api/v1/driver/availability", headers=H_DRV1, json={"is_online": True}).status_code == 403

    react = client.post(
        "/api/v1/admin/drivers/drv-1/suspension",
        headers=H_ADMIN,
        json={"is_suspended": False, "reason": "Cleared"},
    )
    assert react.status_code == 200
    assert react.json()["is_suspended"] is False


def test_phase1_hospital_accept_specific_reasons_capacity_reservation_and_destination_lock() -> None:
    store = get_store()
    client = TestClient(app)
    H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}
    H_DRV1 = {"Authorization": "Bearer dev:drv-1:driver"}

    # 1. Register & approve a fresh hospital ("St Mother Theresa Demo") with ONLY 1 ICU bed, 1 Ventilator, doctors=0 initially
    reg = client.post(
        "/api/v1/hospitals/register",
        json=_valid_registration_payload(
            hospital_name="St Mother Theresa Clinical Center",
            registration_number="KA-KPME-2026-881",
            admin_email="sanika@stmother.org",
            latitude=12.9610,
            longitude=77.6001,
        ),
    )
    assert reg.status_code == 201
    hid = reg.json()["hospital_id"]
    uid = reg.json()["user_id"]
    vid = reg.json()["verification_record_id"]
    h_staff = {"Authorization": f"Bearer dev:{uid}:hospital_staff:{hid}:hospital_admin"}

    # Approve application
    assert client.post(f"/api/v1/admin/verification/{vid}/decide", headers=H_ADMIN, json={"decision": "approved", "note": "Verified"}).status_code == 200

    # Configure beds (1 ICU, 0 ER, 0 General) + 1 Ventilator, readiness with doctors=0 and accepting toggle OFF
    assert client.put(
        f"/api/v1/hospital/{hid}/beds",
        headers=h_staff,
        json={
            "general_total": 1, "general_available": 0, "general_occupied": 1,
            "emergency_total": 1, "emergency_available": 0, "emergency_occupied": 1,
            "icu_total": 1, "icu_available": 1, "icu_occupied": 0,
            "isolation_total": 0, "isolation_available": 0, "isolation_occupied": 0,
            "pediatric_total": 0, "pediatric_available": 0, "pediatric_occupied": 0,
        },
    ).status_code == 200
    assert client.put(
        f"/api/v1/hospital/{hid}/equipment",
        headers=h_staff,
        json={"name": "Portable Ventilator", "category": "ventilator", "total_qty": 1, "available_qty": 1, "in_use_qty": 0, "out_of_service_qty": 0, "status": "available"},
    ).status_code == 200
    assert client.put(
        f"/api/v1/hospital/{hid}/readiness",
        headers=h_staff,
        json={"ed_available": True, "doctors_available": 0, "nurses_available": 8, "icu_ready": True, "oxygen_ready": True, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting"},
    ).status_code == 200

    # Citizen 1 creates cardiac emergency targeting this receiving hospital
    H_CIT1 = {"Authorization": "Bearer dev:cit-1:citizen"}
    em1 = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Asha Rao",
            "contact_phone": "+919845098451",
            "pickup_address": "Langford Road Cross, Bengaluru",
            "latitude": 12.9615,
            "longitude": 77.6002,
            "receiving_hospital_id": hid,
        },
    )
    assert em1.status_code == 201
    eid1 = em1.json()["id"]
    assert em1.json()["receiving_hospital_id"] == hid

    # Doctors On Duty = 0 -> specific doctor reason instead of generic "not accepting emergencies"!
    err_doc = client.post(f"/api/v1/hospital/emergencies/{eid1}/respond", headers=h_staff, json={"accept": True})
    assert err_doc.status_code == 409
    assert "Doctors On Duty is 0" in err_doc.json()["detail"]

    # Fix Doctors = 2 & enable Ready to Receive, but turn OFF oxygen_ready -> specific equipment readiness error
    assert client.put(
        f"/api/v1/hospital/{hid}/readiness",
        headers=h_staff,
        json={"ed_available": True, "doctors_available": 2, "nurses_available": 8, "icu_ready": True, "oxygen_ready": False, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting"},
    ).status_code == 200
    assert client.put(f"/api/v1/hospital/{hid}/availability", headers=h_staff, json={"is_accepting_emergencies": True}).status_code == 200
    err_eq_flag = client.post(f"/api/v1/hospital/emergencies/{eid1}/respond", headers=h_staff, json={"accept": True})
    assert err_eq_flag.status_code == 409
    assert "Oxygen Supply Ready" in err_eq_flag.json()["detail"]

    # Enable oxygen_ready -> Accept & Prepare SUCCEEDS and atomically reserves 1 ICU bed + 1 Ventilator!
    assert client.put(
        f"/api/v1/hospital/{hid}/readiness",
        headers=h_staff,
        json={"ed_available": True, "doctors_available": 2, "nurses_available": 8, "icu_ready": True, "oxygen_ready": True, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting"},
    ).status_code == 200
    ok1 = client.post(f"/api/v1/hospital/emergencies/{eid1}/respond", headers=h_staff, json={"accept": True})
    assert ok1.status_code == 200
    assert ok1.json()["hospital_id"] == hid
    assert ok1.json()["reserved_bed_category"] == "icu"
    assert ok1.json()["reserved_equipment_id"] is not None

    # Verify capacity decremented 1 -> 0 atomically
    dash_after = client.get("/api/v1/hospital/dashboard", headers=h_staff).json()
    assert dash_after["capacity"]["icu_available"] == 0
    assert dash_after["capacity"]["icu_occupied"] == 1
    assert dash_after["equipment"][0]["available_qty"] == 0
    assert dash_after["equipment"][0]["in_use_qty"] == 1

    # Second citizen request targeting the same hospital cannot double-claim exhausted ICU bed
    H_CIT2 = {"Authorization": "Bearer dev:cit-2:citizen"}
    em2 = client.post(
        "/api/v1/emergencies",
        headers=H_CIT2,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Kiran Verma",
            "contact_phone": "+919845098452",
            "pickup_address": "Richmond Road, Bengaluru",
            "latitude": 12.9620,
            "longitude": 77.6005,
            "receiving_hospital_id": hid,
        },
    )
    assert em2.status_code == 201
    eid2 = em2.json()["id"]
    err_no_bed = client.post(f"/api/v1/hospital/emergencies/{eid2}/respond", headers=h_staff, json={"accept": True})
    assert err_no_bed.status_code == 409
    assert "Unavailable bed" in err_no_bed.json()["detail"]

    # Restore 1 ICU bed (still 0 ventilators available!) -> gets specific missing equipment error!
    assert client.put(
        f"/api/v1/hospital/{hid}/beds",
        headers=h_staff,
        json={
            "general_total": 1, "general_available": 0, "general_occupied": 1,
            "emergency_total": 1, "emergency_available": 0, "emergency_occupied": 1,
            "icu_total": 2, "icu_available": 1, "icu_occupied": 1,
            "isolation_total": 0, "isolation_available": 0, "isolation_occupied": 0,
            "pediatric_total": 0, "pediatric_available": 0, "pediatric_occupied": 0,
        },
    ).status_code == 200
    err_no_eq = client.post(f"/api/v1/hospital/emergencies/{eid2}/respond", headers=h_staff, json={"accept": True})
    assert err_no_eq.status_code == 409
    assert "Missing required equipment" in err_no_eq.json()["detail"]

    # Driver claiming em2 preserves receiving_hospital_id and blocks silent destination changes!
    assert client.put("/api/v1/driver/availability", headers=H_DRV1, json={"is_online": True, "latitude": 12.961, "longitude": 77.600, "source": "gps"}).status_code == 200
    claim = client.post(f"/api/v1/driver/emergencies/{eid2}/respond", headers=H_DRV1, json={"accept": True})
    assert claim.status_code == 200
    assert claim.json()["hospital_id"] == hid
    assert claim.json()["receiving_hospital_id"] == hid
    for nxt in ("EN_ROUTE_TO_PATIENT", "ARRIVED_AT_PICKUP", "PATIENT_ONBOARD"):
        assert client.post(f"/api/v1/driver/emergencies/{eid2}/status", headers=H_DRV1, json={"next_status": nxt}).status_code == 200
    bad_redirect = client.post(
        f"/api/v1/driver/emergencies/{eid2}/status",
        headers=H_DRV1,
        json={"next_status": "EN_ROUTE_TO_HOSPITAL", "hospital_id": "hosp-1"},
    )
    assert bad_redirect.status_code == 409

    # Concurrent simultaneous accept test: restore ventilator (still only 1 ICU bed & 1 ventilator),
    # then fire TWO accept calls simultaneously!
    assert client.put(
        f"/api/v1/hospital/{hid}/equipment",
        headers=h_staff,
        json={"name": "Portable Ventilator", "category": "ventilator", "total_qty": 1, "available_qty": 1, "in_use_qty": 0, "out_of_service_qty": 0, "status": "available"},
    ).status_code == 200
    H_CIT3 = {"Authorization": "Bearer dev:cit-3:citizen"}
    em3 = client.post(
        "/api/v1/emergencies",
        headers=H_CIT3,
        json={
            "emergency_type": "heart_breathing",
            "for_self": True,
            "patient_name": "Meena Iyer",
            "contact_phone": "+919845098453",
            "pickup_address": "Shanti Nagar, Bengaluru",
            "latitude": 12.9612,
            "longitude": 77.6001,
            "receiving_hospital_id": hid,
        },
    )
    assert em3.status_code == 201
    eid3 = em3.json()["id"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(client.post, f"/api/v1/hospital/emergencies/{eid2}/respond", headers=h_staff, json={"accept": True})
        f2 = pool.submit(client.post, f"/api/v1/hospital/emergencies/{eid3}/respond", headers=h_staff, json={"accept": True})
        codes = sorted([f1.result().status_code, f2.result().status_code])
    assert codes == [200, 409]


def test_phase2_nearby_hospitals_respects_500m_1km_2km_limits() -> None:
    store = get_store()
    client = TestClient(app)
    H_ADMIN = {"Authorization": "Bearer dev:adm-1:admin"}

    def mk_hosp(name: str, reg: str, email: str, lat: float, lon: float) -> str:
        r = client.post(
            "/api/v1/hospitals/register",
            json=_valid_registration_payload(
                hospital_name=name,
                registration_number=reg,
                admin_email=email,
                latitude=lat,
                longitude=lon,
            ),
        ).json()
        client.post(f"/api/v1/admin/verification/{r['verification_record_id']}/decide", headers=H_ADMIN, json={"decision": "approved", "note": "OK"})
        hs = {"Authorization": f"Bearer dev:{r['user_id']}:hospital_staff:{r['hospital_id']}:hospital_admin"}
        client.put(
            f"/api/v1/hospital/{r['hospital_id']}/beds",
            headers=hs,
            json={"general_total": 4, "general_available": 4, "general_occupied": 0, "emergency_total": 2, "emergency_available": 2, "emergency_occupied": 0, "icu_total": 2, "icu_available": 2, "icu_occupied": 0, "isolation_total": 0, "isolation_available": 0, "isolation_occupied": 0, "pediatric_total": 0, "pediatric_available": 0, "pediatric_occupied": 0},
        )
        client.put(
            f"/api/v1/hospital/{r['hospital_id']}/equipment",
            headers=hs,
            json={"name": "Oxygen Supply", "category": "oxygen", "total_qty": 2, "available_qty": 2, "in_use_qty": 0, "out_of_service_qty": 0, "status": "available"},
        )
        client.put(
            f"/api/v1/hospital/{r['hospital_id']}/readiness",
            headers=hs,
            json={"ed_available": True, "doctors_available": 2, "nurses_available": 5, "icu_ready": True, "oxygen_ready": True, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting"},
        )
        client.put(f"/api/v1/hospital/{r['hospital_id']}/availability", headers=hs, json={"is_accepting_emergencies": True})
        return r["hospital_id"]

    # Place citizen far from Bengaluru demo hospitals (e.g. Mysore area: 12.3000, 76.6500)
    lat0, lon0 = 12.3000, 76.6500
    h_300m = mk_hosp("Clinic 300m", "REG-300M", "c300@hosp.org", lat0 + 0.0027, lon0)
    h_800m = mk_hosp("Clinic 800m", "REG-800M", "c800@hosp.org", lat0 + 0.0072, lon0)
    h_1600m = mk_hosp("Clinic 1600m", "REG-1600M", "c1600@hosp.org", lat0 + 0.0144, lon0)
    h_2500m = mk_hosp("Clinic 2500m", "REG-2500M", "c2500@hosp.org", lat0 + 0.0225, lon0)

    # Tier 1: <= 500 m
    r1 = client.get(f"/api/v1/hospitals/nearby?latitude={lat0}&longitude={lon0}&emergency_type=heart_breathing")
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["radius_meters"] == 500
    assert [h["id"] for h in b1["hospitals"]] == [h_300m]

    # Make 300m unavailable -> expands strictly to 1 km (excludes 1600m and 2500m)
    store._conn.execute("update hospitals set is_accepting_emergencies = 0 where id = ?", (h_300m,))
    store._conn.commit()
    r2 = client.get(f"/api/v1/hospitals/nearby?latitude={lat0}&longitude={lon0}&emergency_type=heart_breathing")
    b2 = r2.json()
    assert b2["radius_meters"] == 1000
    assert [h["id"] for h in b2["hospitals"]] == [h_800m]

    # Make 800m have 0 doctors -> expands strictly to 2 km (never returns 2500m)
    store._conn.execute("update hospital_readiness set doctors_available = 0 where hospital_id = ?", (h_800m,))
    store._conn.commit()
    r3 = client.get(f"/api/v1/hospitals/nearby?latitude={lat0}&longitude={lon0}&emergency_type=heart_breathing")
    b3 = r3.json()
    assert b3["radius_meters"] == 2000
    assert [h["id"] for h in b3["hospitals"]] == [h_1600m]

    # Make 1600m unavailable -> 2500m is NEVER returned; fallback_required=True!
    store._conn.execute("update hospitals set is_accepting_emergencies = 0 where id = ?", (h_1600m,))
    store._conn.commit()
    r4 = client.get(f"/api/v1/hospitals/nearby?latitude={lat0}&longitude={lon0}&emergency_type=heart_breathing")
    b4 = r4.json()
    assert b4["radius_meters"] == 2000
    assert b4["hospitals"] == []
    assert b4["fallback_required"] is True
    assert h_2500m not in [h["id"] for h in b4["hospitals"]]


def test_phase3_and_4_citizen_profile_prioritized_contacts_and_authorized_hospital_view() -> None:
    client = TestClient(app)
    H_CIT1 = {"Authorization": "Bearer dev:cit-1:citizen"}
    H_CIT2 = {"Authorization": "Bearer dev:cit-2:citizen"}
    H_DRV1 = {"Authorization": "Bearer dev:drv-1:driver"}
    H_HOSP1_ADMIN = {"Authorization": "Bearer dev:staff-1a:hospital_staff:hosp-1:hospital_admin"}
    H_HOSP2_ADMIN = {"Authorization": "Bearer dev:staff-2:hospital_staff:hosp-2:hospital_admin"}

    # Citizen saves and edits personal profile with address
    up = client.put(
        "/api/v1/citizen/profile",
        headers=H_CIT1,
        json={
            "full_name": "Maya Patel",
            "phone": "+919876543210",
            "home_address": "14 Residency Cross, Ashok Nagar",
            "city": "Bengaluru",
            "state": "Karnataka",
            "pin_code": "560025",
        },
    )
    assert up.status_code == 200
    assert up.json()["home_address"] == "14 Residency Cross, Ashok Nagar"
    assert up.json()["pin_code"] == "560025"

    prof = client.get("/api/v1/citizen/profile", headers=H_CIT1)
    assert prof.status_code == 200
    assert prof.json()["city"] == "Bengaluru"

    # Citizen adds out-of-order emergency contacts (Priority 3, Priority 1, Priority 2), edits one, deletes one
    c3 = client.post(
        "/api/v1/citizen/emergency-contacts",
        headers=H_CIT1,
        json={"name": "Rohan Neighbor", "relationship": "Friend", "phone": "+919845000003", "priority_order": 3},
    )
    c1 = client.post(
        "/api/v1/citizen/emergency-contacts",
        headers=H_CIT1,
        json={"name": "Suresh Patel", "relationship": "Father", "phone": "+919845000001", "priority_order": 1},
    )
    c2 = client.post(
        "/api/v1/citizen/emergency-contacts",
        headers=H_CIT1,
        json={"name": "Meera Patel", "relationship": "Mother", "phone": "+919845000002", "priority_order": 2},
    )
    assert c3.status_code == 201 and c1.status_code == 201 and c2.status_code == 201

    edited = client.put(
        f"/api/v1/citizen/emergency-contacts/{c2.json()['id']}",
        headers=H_CIT1,
        json={"name": "Meera Patel", "relationship": "Spouse", "phone": "+919845000099", "priority_order": 2},
    )
    assert edited.status_code == 200
    assert edited.json()["relationship"] == "Spouse"

    # Another citizen cannot edit/delete cit-1's contact
    assert client.delete(f"/api/v1/citizen/emergency-contacts/{c3.json()['id']}", headers=H_CIT2).status_code == 404

    listed = client.get("/api/v1/citizen/emergency-contacts", headers=H_CIT1).json()["contacts"]
    assert [c["priority_order"] for c in listed] == [1, 2, 3]

    # Create emergency strictly selecting hosp-1
    em = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "accident_injury",
            "for_self": True,
            "patient_name": "Maya Patel",
            "contact_phone": "+919876543210",
            "pickup_address": "14 Residency Cross, Bengaluru",
            "latitude": 12.9718,
            "longitude": 77.5948,
            "receiving_hospital_id": "hosp-1",
        },
    )
    assert em.status_code == 201
    eid = em.json()["id"]

    # Selected hospital (hosp-1) sees contacts strictly in priority order
    dash1 = client.get("/api/v1/hospital/dashboard", headers=H_HOSP1_ADMIN).json()
    req1 = next(r for r in dash1["requests"] if r["emergency_id"] == eid)
    assert [c["priority_order"] for c in req1["patient_emergency_contacts"]] == [1, 2, 3]
    assert req1["patient_emergency_contacts"][0]["name"] == "Suresh Patel"
    assert req1["patient_emergency_contacts"][1]["phone"] == "+919845000099"

    # Unrelated hospital (hosp-2) NEVER sees citizen contacts (403 on emergency & absent from dashboard)
    assert client.get(f"/api/v1/emergencies/{eid}", headers=H_HOSP2_ADMIN).status_code == 403
    dash2 = client.get("/api/v1/hospital/dashboard", headers=H_HOSP2_ADMIN).json()
    assert all(r["emergency_id"] != eid for r in dash2["requests"])

    # Driver offers & public hospitals never leak contacts
    assert client.put("/api/v1/driver/availability", headers=H_DRV1, json={"is_online": True, "latitude": 12.9718, "longitude": 77.5948, "source": "gps"}).status_code == 200
    offers = client.get("/api/v1/driver/offers", headers=H_DRV1).json()["offers"]
    assert all("patient_emergency_contacts" not in o for o in offers)
    pub_h = client.get("/api/v1/public/hospitals").json()["hospitals"]
    assert all("patient_emergency_contacts" not in h for h in pub_h)

    # Remove c3 and verify deletion
    assert client.delete(f"/api/v1/citizen/emergency-contacts/{c3.json()['id']}", headers=H_CIT1).status_code == 200
    assert [c["priority_order"] for c in client.get("/api/v1/citizen/emergency-contacts", headers=H_CIT1).json()["contacts"]] == [1, 2]

    # Phase 5: Optional Medical Profile kept separate from dispatch, marks heart_rate_source='manual'
    med_up = client.put(
        "/api/v1/citizen/medical-profile",
        headers=H_CIT1,
        json={
            "blood_group": "O+",
            "height_cm": 168.5,
            "weight_kg": 62.0,
            "resting_heart_rate": 72,
            "allergies": "Penicillin",
            "chronic_conditions": "Mild Asthma",
            "medical_notes": "Carries inhaler",
        },
    )
    assert med_up.status_code == 200
    assert med_up.json()["blood_group"] == "O+"
    assert med_up.json()["resting_heart_rate"] == 72
    assert med_up.json()["heart_rate_source"] == "manual"
    assert med_up.json()["medical_profile_updated_at"] is not None
    assert client.get("/api/v1/citizen/medical-profile", headers=H_CIT1).json()["weight_kg"] == 62.0


def test_patient_intake_post_acceptance_preregistration_privacy_and_default_guard() -> None:
    from app.services.store import normalize_medical_for_hospital_intake

    # 1. Verify Migration 006 column defaults are NEVER surfaced as verified patient medical info
    default_only = normalize_medical_for_hospital_intake(
        {"blood_group": "O+", "allergies": "None recorded", "chronic_conditions": "None", "medical_profile_updated_at": None},
        for_self=True,
    )
    assert default_only["available"] is False
    assert default_only["verified_by_citizen"] is False
    assert default_only["blood_group"] is None

    # Unverified default blood_group='O+' stays suppressed even when citizen added free-text notes without medical timestamp
    notes_only_unverified = normalize_medical_for_hospital_intake(
        {
            "blood_group": "O+",
            "allergies": "None recorded",
            "chronic_conditions": "None",
            "medical_notes": "Carries inhaler",
            "medical_profile_updated_at": None,
        },
        for_self=True,
    )
    assert notes_only_unverified["available"] is True
    assert notes_only_unverified["verified_by_citizen"] is False
    assert notes_only_unverified["blood_group"] is None
    assert notes_only_unverified["allergies"] is None
    assert notes_only_unverified["chronic_conditions"] is None
    assert notes_only_unverified["medical_notes"] == "Carries inhaler"

    # 2. Citizen completes profile, prioritized emergency contacts, and verified medical save
    client = TestClient(app)
    prof = client.put(
        "/api/v1/citizen/profile",
        headers=H_CIT1,
        json={
            "full_name": "Sneha Reddy",
            "phone": "+919876543210",
            "home_address": "#123, 5th Main, Koramangala",
            "city": "Bengaluru",
            "state": "Karnataka",
            "pin_code": "560034",
            "date_of_birth": "1998-04-12",
            "gender": "female",
        },
    )
    assert prof.status_code == 200

    c1 = client.post(
        "/api/v1/citizen/emergency-contacts",
        headers=H_CIT1,
        json={"name": "Ramesh Reddy", "relationship": "Father", "phone": "+919876543211", "priority_order": 1},
    )
    assert c1.status_code == 201

    med = client.put(
        "/api/v1/citizen/medical-profile",
        headers=H_CIT1,
        json={
            "blood_group": "O+",
            "allergies": "Penicillin",
            "chronic_conditions": "Diabetes",
            "current_medications": "Metformin 500mg",
            "medical_notes": "Carries glucose tablets",
        },
    )
    assert med.status_code == 200
    assert med.json()["medical_profile_updated_at"] is not None

    # 3. Citizen creates emergency selecting hosp-1
    em = client.post(
        "/api/v1/emergencies",
        headers=H_CIT1,
        json={
            "emergency_type": "accident_injury",
            "for_self": True,
            "patient_name": "Sneha Reddy",
            "patient_age": 28,
            "contact_phone": "+919876543210",
            "pickup_address": "100 Feet Road, Koramangala, Bengaluru",
            "latitude": 12.9352,
            "longitude": 77.6245,
            "notes": "Two-wheeler collision",
            "receiving_hospital_id": "hosp-1",
        },
    )
    assert em.status_code == 201
    eid = em.json()["id"]

    # 4. Pre-acceptance: Hospital CANNOT open patient intake details (403)
    pre_intake = client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_HOSP1_COORD)
    assert pre_intake.status_code == 403

    # 5. Hospital clicks Accept & Prepare -> Intake unlocks immediately (even before ambulance arrives!)
    acc = client.post(f"/api/v1/hospital/emergencies/{eid}/respond", headers=H_HOSP1_COORD, json={"accept": True})
    assert acc.status_code == 200

    # Driver accepts & sends live location ping -> synced into hospital intake
    assert client.put(
        "/api/v1/driver/availability",
        headers=H_DRV1,
        json={"is_online": True, "latitude": 12.9400, "longitude": 77.6200, "source": "gps"},
    ).status_code == 200
    assert client.post(f"/api/v1/driver/emergencies/{eid}/respond", headers=H_DRV1, json={"accept": True}).status_code == 200
    assert client.post(
        "/api/v1/driver/location",
        headers=H_DRV1,
        json={"emergency_id": eid, "latitude": 12.9410, "longitude": 77.6210, "source": "gps"},
    ).status_code == 200

    intake_res = client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_HOSP1_COORD)
    assert intake_res.status_code == 200
    intake = intake_res.json()
    assert intake["patient"]["full_name"] == "Sneha Reddy"
    assert intake["patient"]["mobile"] == "+919876543210"
    assert intake["patient"]["date_of_birth"] == "1998-04-12"
    assert intake["patient"]["gender"] == "female"
    assert "Koramangala" in intake["patient"]["address"]
    assert intake["medical"]["available"] is True
    assert intake["medical"]["verified_by_citizen"] is True
    assert intake["medical"]["blood_group"] == "O+"
    assert intake["medical"]["allergies"] == "Penicillin"
    assert intake["medical"]["current_medications"] == "Metformin 500mg"
    assert len(intake["emergency_contacts"]) == 1
    assert intake["emergency_contacts"][0]["name"] == "Ramesh Reddy"
    assert intake["last_known_location"]["latitude"] == 12.9410

    # 6. Unrelated hospital (hosp-2), citizen, driver, and bed_manager NEVER access hosp-1's intake or preparation
    assert client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_HOSP2_ADMIN).status_code == 403
    assert client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_HOSP1_BED).status_code == 403
    assert client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_DRV1).status_code == 403
    assert client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_CIT1).status_code == 403

    # 7. Hospital saves Prepare Patient Registration draft -> persists on emergency case without touching citizen profile
    prep_save = client.put(
        f"/api/v1/hospital/emergencies/{eid}/preparation",
        headers=H_HOSP1_COORD,
        json={
            "preparation_status": "ready_for_arrival",
            "patient_full_name": "Sneha Reddy",
            "patient_mobile": "+919876543210",
            "patient_dob": "1998-04-12",
            "patient_age": 28,
            "patient_gender": "female",
            "patient_address": "#123, 5th Main, Koramangala, Bengaluru",
            "blood_group": "O+",
            "allergies": "Penicillin",
            "chronic_conditions": "Diabetes",
            "current_medications": "Metformin 500mg",
            "hospital_case_ref": "ER-2026-88",
            "intake_notes": "Ortho trauma bay 2 ready",
            "missing_fields": [],
        },
    )
    assert prep_save.status_code == 200
    assert prep_save.json()["persisted"] is True
    assert prep_save.json()["preparation"]["preparation_status"] == "ready_for_arrival"
    assert prep_save.json()["preparation"]["hospital_case_ref"] == "ER-2026-88"

    # Re-reading intake returns saved preparation; dashboard reflects preparation_status
    intake2 = client.get(f"/api/v1/hospital/emergencies/{eid}/intake", headers=H_HOSP1_ADMIN).json()
    assert intake2["preparation"]["hospital_case_ref"] == "ER-2026-88"
    dash = client.get("/api/v1/hospital/dashboard", headers=H_HOSP1_COORD).json()
    req_card = next(r for r in dash["requests"] if r["emergency_id"] == eid)
    assert req_card["preparation_status"] == "ready_for_arrival"

    # Audit trail recorded intake reads and preparation write
    store = get_store()
    actions = [
        row["action"]
        for row in store._conn.execute("select action from audit_logs order by id asc").fetchall()
    ]
    assert "hospital_viewed_patient_intake" in actions
    assert "hospital_saved_patient_preparation" in actions

    # 8. Third-party request (for_self=False) suppresses account-holder medical record cleanly
    H_CIT2 = {"Authorization": "Bearer dev:cit-2:citizen"}
    client.put(
        "/api/v1/citizen/medical-profile",
        headers=H_CIT2,
        json={"blood_group": "AB-", "allergies": "Sulfa"},
    )
    em_other = client.post(
        "/api/v1/emergencies",
        headers=H_CIT2,
        json={
            "emergency_type": "other_medical",
            "for_self": False,
            "patient_name": "Bystander Patient",
            "contact_phone": "+919800001111",
            "pickup_address": "MG Road Metro Station",
            "latitude": 12.9756,
            "longitude": 77.6066,
            "receiving_hospital_id": "hosp-1",
        },
    ).json()
    client.post(f"/api/v1/hospital/emergencies/{em_other['id']}/respond", headers=H_HOSP1_COORD, json={"accept": True})
    other_intake = client.get(f"/api/v1/hospital/emergencies/{em_other['id']}/intake", headers=H_HOSP1_COORD).json()
    assert other_intake["for_self"] is False
    assert other_intake["patient"]["full_name"] == "Bystander Patient"
    assert other_intake["medical"]["available"] is False
    assert other_intake["medical"]["blood_group"] is None

    # 9. When for_self=False and emergency request patient_name is blank/missing, NEVER leak account holder's name
    client.put("/api/v1/citizen/profile", headers=H_CIT2, json={"full_name": "Account Holder Secret Name"})
    with store._lock:
        store._conn.execute("update emergency_requests set patient_name = '' where id = ?", (em_other["id"],))
        store._conn.commit()
    anon_other = client.get(f"/api/v1/hospital/emergencies/{em_other['id']}/intake", headers=H_HOSP1_COORD).json()
    assert anon_other["patient"]["full_name"] == "Patient name not provided"

    # 10. If another hospital subsequently becomes selected for the emergency, previous hospital loses access
    with store._lock:
        store._conn.execute("update hospital_responses set is_selected = 0 where request_id = ? and hospital_id = ?", (em_other["id"], "hosp-1"))
        store._conn.execute(
            "insert or replace into hospital_responses (id, request_id, hospital_id, status, is_selected, responded_at) values (?,?,?,?,?,?)",
            ("hr-takeover", em_other["id"], "hosp-2", "accepted", 1, "2026-12-08T12:00:00Z"),
        )
        store._conn.commit()
    assert client.get(f"/api/v1/hospital/emergencies/{em_other['id']}/intake", headers=H_HOSP1_COORD).status_code == 403
    assert client.put(
        f"/api/v1/hospital/emergencies/{em_other['id']}/preparation",
        headers=H_HOSP1_COORD,
        json={"preparation_status": "draft", "patient_full_name": "Updated"},
    ).status_code == 403




