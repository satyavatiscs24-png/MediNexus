from __future__ import annotations

import base64
import hashlib
import hmac
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
for p in (str(BACKEND_DIR), str(REPO_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.core.auth import Actor, set_auth_transport_for_tests  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402
from app.schemas.domain import EquipmentMaintenanceCreatePayload, HospitalAvailabilityUpdatePayload, HospitalResponsePayload  # noqa: E402
from app.services.store import get_store, set_store_for_tests  # noqa: E402
from app.services.supabase_repo import SupabasePostgresRepository  # noqa: E402


def _make_hs256_jwt(payload: dict[str, Any], secret: str) -> str:
    def _b64(obj: dict[str, Any]) -> str:
        raw = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

    header_seg = _b64({"alg": "HS256", "typ": "JWT"})
    payload_seg = _b64(payload)
    signing_input = f"{header_seg}.{payload_seg}".encode("utf-8")
    sig = base64.urlsafe_b64encode(hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()).decode("ascii").rstrip("=")
    return f"{header_seg}.{payload_seg}.{sig}"


def test_production_refuses_sqlite_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LIFESAVER_ENV", "production")
    monkeypatch.setenv("LIFESAVER_STORAGE", "sqlite_test")
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)

    with pytest.raises(RuntimeError, match="SQLite is forbidden in production"):
        get_settings()


def test_production_requires_supabase_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LIFESAVER_ENV", "production")
    monkeypatch.setenv("LIFESAVER_STORAGE", "supabase")
    monkeypatch.delenv("SUPABASE_URL", raising=False)

    with pytest.raises(RuntimeError, match="SUPABASE_URL"):
        get_settings()


def test_supabase_repo_forwards_user_jwt_and_maps_pg_errors() -> None:
    seen_calls: list[tuple[str, str, dict[str, str], Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_calls.append((
            request.method,
            request.url.path,
            dict(request.headers),
            json.loads(request.content.decode("utf-8")) if request.content else None,
        ))
        if request.url.path == "/rest/v1/user_roles":
            return httpx.Response(200, json=[{"role": "driver"}])
        if request.url.path == "/rest/v1/drivers":
            return httpx.Response(200, json=[{"user_id": "drv-1", "verification_status": "verified", "is_suspended": False, "is_online": True}])
        if request.url.path == "/rest/v1/ambulances":
            return httpx.Response(200, json=[{"id": "amb-1", "verification_status": "verified"}])
        if request.url.path.endswith("/rpc/driver_claim_request"):
            # Simulate second simultaneous driver hitting Postgres unique_violation / ls_taken
            if request.headers.get("authorization") == "Bearer user-jwt-driver-2":
                return httpx.Response(409, json={"code": "P0001", "message": "ls_taken"})
            return httpx.Response(200, json={"id": "trip-101"})
        if request.url.path.endswith("/rpc/admin_decide_verification"):
            if request.headers.get("authorization") == "Bearer user-jwt-dispatcher":
                return httpx.Response(400, json={"code": "P0001", "message": "ls_forbidden"})
            return httpx.Response(200, json={"id": "ver-1", "outcome": "verified"})
        if request.url.path.endswith("/rpc/hospital_respond_emergency"):
            if request.headers.get("authorization") == "Bearer user-jwt-unnotified":
                return httpx.Response(400, json={"code": "P0001", "message": "ls_hospital_not_notified"})
            return httpx.Response(400, json={"code": "P0001", "message": "ls_hospital_not_ready"})
        if request.url.path.endswith("/rpc/hospital_set_emergency_acceptance"):
            return httpx.Response(200, json={"id": "hosp-1", "is_accepting_emergencies": False})
        if request.url.path.endswith("/rpc/hospital_get_emergency"):
            return httpx.Response(200, json=[{
                "id": "em-1", "reference": "LS-1001", "emergency_type": "heart_breathing",
                "priority": "critical", "request_status": "assigned", "patient_name": "Ramesh",
                "pickup_area": "Area Redacted (Hospital View)", "latitude": 12.97, "longitude": 77.59,
                "notes": "Chest pain", "created_at": "2026-12-01T10:00:00Z", "updated_at": "2026-12-01T10:01:00Z",
            }])
        if request.url.path.endswith("/rpc/submit_verification_application"):
            return httpx.Response(200, json={"id": "ver-2", "outcome": "needs_review", "submitted_by": "cit-1"})
        if request.url.path.endswith("/rpc/list_hospital_public_availability"):
            return httpx.Response(200, json=[{"hospital_id": "hosp-1", "is_readiness_confirmed": True, "available_equipment_categories": ["ventilator"]}])
        if request.url.path.startswith("/rest/v1/hospital_responses"):
            return httpx.Response(200, json=[{"hospital_id": "hosp-1"}])
        if request.url.path.startswith("/rest/v1/emergency_requests"):
            return httpx.Response(200, json=[{
                "id": "em-1", "reference": "LS-1001", "user_id": "cit-1",
                "emergency_type": "heart_breathing", "priority": "critical",
                "status": "assigned", "pickup_address": "MG Road",
                "latitude": 12.97, "longitude": 77.59,
                "patient_name": "Ramesh", "contact_phone": "+919876543210",
                "notes": "Chest pain", "created_at": "2026-12-01T10:00:00Z",
                "updated_at": "2026-12-01T10:01:00Z",
            }])
        if request.url.path.startswith("/rest/v1/trips"):
            return httpx.Response(200, json=[{
                "id": "trip-101", "driver_id": "drv-1", "hospital_id": None,
                "status": "accepted", "admission_status": None, "eta_minutes": 6,
            }])
        return httpx.Response(404, json={"message": "unexpected"})

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )

    drv1 = Actor(user_id="drv-1", role="driver", roles=["driver"], raw_token="user-jwt-driver-1")
    drv2 = Actor(user_id="drv-2", role="driver", roles=["driver"], raw_token="user-jwt-driver-2")
    disp = Actor(user_id="disp-1", role="dispatcher", roles=["dispatcher"], raw_token="user-jwt-dispatcher")

    # 1. Atomic claim forwards caller's JWT (not service role!) so auth.uid() & FOR UPDATE run in Postgres
    res1 = repo.driver_respond(drv1, "em-1", True, None)
    assert res1["claimed"] is True
    assert res1["driver_status"] == "ACCEPTED"
    rpc_call = next(c for c in seen_calls if c[1].endswith("/rpc/driver_claim_request"))
    assert rpc_call[2]["authorization"] == "Bearer user-jwt-driver-1"
    assert rpc_call[2]["apikey"] == "anon-key-demo"

    # 2. Second driver hits Postgres `ls_taken` -> translated to HTTP 409 Conflict
    with pytest.raises(HTTPException) as exc_taken:
        repo.driver_respond(drv2, "em-1", True, None)
    assert exc_taken.value.status_code == 409

    # 3. Dispatcher calling admin_decide_verification hits Postgres `ls_forbidden` -> HTTP 403 Forbidden
    with pytest.raises(HTTPException) as exc_forb:
        repo.admin_decide_verification(disp, "ver-1", "approved", "try bypass")
    assert exc_forb.value.status_code == 403

    # 4. Applicant submission & sanitized public availability call exact Postgres RPCs with caller JWT
    cit = Actor(user_id="cit-1", role="citizen", roles=["citizen"], raw_token="user-jwt-cit-1")
    sub = repo.submit_verification_application(cit, "driver", "cit-1", "ra-1", {"licence_number": "KA012026"})
    assert sub["outcome"] == "needs_review"
    pub = repo.list_public_hospital_availability(cit)
    assert pub[0]["available_equipment_categories"] == ["ventilator"]

    # 5. Unconfirmed hospital readiness hits `ls_hospital_not_ready` -> HTTP 409; un-notified hospital hits `ls_hospital_not_notified` -> 403
    hosp_staff = Actor(user_id="staff-new", role="hospital_staff", roles=["hospital_staff"], hospital_id="hosp-new", raw_token="user-jwt-staff")
    with pytest.raises(HTTPException) as exc_not_ready:
        repo.hospital_respond(hosp_staff, "em-1", HospitalResponsePayload(accept=True))
    assert exc_not_ready.value.status_code == 409

    unnotified = Actor(user_id="staff-unnotified", role="hospital_staff", roles=["hospital_staff"], hospital_id="hosp-99", raw_token="user-jwt-unnotified")
    with pytest.raises(HTTPException) as exc_unnotified:
        repo.hospital_respond(unnotified, "em-1", HospitalResponsePayload(accept=True))
    assert exc_unnotified.value.status_code == 403

    # 6. Secure availability RPC + redacted hospital emergency RPC
    avail_res = repo.hospital_set_availability(
        Actor(user_id="staff-2", role="hospital_staff", roles=["hospital_staff"], hospital_id="hosp-1", staff_role="hospital_admin", raw_token="user-jwt-admin2"),
        "hosp-1",
        HospitalAvailabilityUpdatePayload(is_accepting_emergencies=False, reason="Maintenance"),
    )
    assert avail_res["is_accepting_emergencies"] is False
    hosp_snap = repo.get_emergency_snapshot(hosp_staff, "em-1")
    assert hosp_snap["contact_phone"] is None
    assert hosp_snap["pickup_address"] == "Area Redacted (Hospital View)"


def test_store_factory_selects_supabase_when_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LIFESAVER_ENV", "production")
    monkeypatch.setenv("LIFESAVER_STORAGE", "supabase")
    monkeypatch.setenv("SUPABASE_URL", "https://demo-project.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-key")
    set_store_for_tests(None)

    store = get_store()
    assert isinstance(store, SupabasePostgresRepository)
    set_store_for_tests(None)


def test_jwt_role_resolution_uses_db_not_stale_jwt_claims_and_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    secret = "test-super-secret-hs256-key"
    monkeypatch.setenv("LIFESAVER_ENV", "production")
    monkeypatch.setenv("LIFESAVER_STORAGE", "supabase")
    monkeypatch.setenv("LIFESAVER_ALLOW_DEV_TOKENS", "false")
    monkeypatch.setenv("SUPABASE_URL", "https://demo-project.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key-demo")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", secret)

    seen_auth_headers: list[tuple[str, str, str]] = []
    db_state: dict[str, Any] = {
        "roles_by_uid": {
            "cit-spoof": [{"role": "citizen"}],
            "drv-stale": [{"role": "citizen"}, {"role": "driver"}],
            "staff-db": [{"role": "hospital_staff"}],
        },
        "drivers_by_uid": {
            "drv-stale": [{"user_id": "drv-stale", "verification_status": "verified", "is_suspended": False, "is_online": True}],
        },
        "ambulances_by_uid": {
            "drv-stale": [{"id": "amb-stale", "verification_status": "verified"}],
        },
        "staff_by_uid": {
            "staff-db": [{"hospital_id": "hosp-live", "staff_role": "hospital_admin"}],
        },
        "fail_roles": False,
    }

    def transport_handler(request: httpx.Request) -> httpx.Response:
        seen_auth_headers.append((request.url.path, request.headers.get("apikey", ""), request.headers.get("authorization", "")))
        uid = ""
        for part in (request.url.query or b"").decode("utf-8").split("&"):
            if part.startswith("user_id=eq.") or part.startswith("driver_id=eq."):
                uid = part.split("=eq.", 1)[1]
                break

        if request.url.path == "/rest/v1/user_roles":
            if db_state["fail_roles"]:
                return httpx.Response(500, json={"message": "db unreachable"})
            return httpx.Response(200, json=db_state["roles_by_uid"].get(uid, []))
        if request.url.path == "/rest/v1/hospital_staff":
            return httpx.Response(200, json=db_state["staff_by_uid"].get(uid, []))
        if request.url.path == "/rest/v1/drivers":
            return httpx.Response(200, json=db_state["drivers_by_uid"].get(uid, []))
        if request.url.path == "/rest/v1/ambulances":
            return httpx.Response(200, json=db_state["ambulances_by_uid"].get(uid, []))
        if request.url.path == "/rest/v1/rpc/driver_set_online":
            return httpx.Response(200, json={"user_id": "drv-stale", "is_online": True})
        if request.url.path == "/rest/v1/rpc/hospital_set_emergency_acceptance":
            return httpx.Response(200, json={"id": "hosp-live", "is_accepting_emergencies": True})
        return httpx.Response(404, json={"message": f"unexpected {request.url.path}"})

    transport = httpx.MockTransport(transport_handler)
    set_auth_transport_for_tests(transport)
    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=transport,
    )
    set_store_for_tests(repo)

    try:
        client = TestClient(app)

        # 1. Production refuses dev tokens
        assert client.get("/api/v1/driver/offers", headers={"Authorization": "Bearer dev:drv-1:driver"}).status_code == 401

        # 2. Citizen whose JWT claims forged/stale app_metadata.roles=['driver','admin'] MUST be rejected (DB says citizen only)
        spoofed_jwt = _make_hs256_jwt(
            {
                "sub": "cit-spoof",
                "exp": int(time.time()) + 3600,
                "app_metadata": {"roles": ["driver", "admin"]},
                "ls_roles": ["driver"],
            },
            secret,
        )
        assert client.put("/api/v1/driver/availability", headers={"Authorization": f"Bearer {spoofed_jwt}"}, json={"is_online": True}).status_code == 403
        assert client.get("/api/v1/driver/offers", headers={"Authorization": f"Bearer {spoofed_jwt}"}).status_code == 403

        # 3. Newly approved driver whose stale JWT still says ['citizen'] resolves live DB 'driver' role via caller JWT (never service-role)
        stale_driver_jwt = _make_hs256_jwt(
            {"sub": "drv-stale", "exp": int(time.time()) + 3600, "app_metadata": {"roles": ["citizen"]}},
            secret,
        )
        online_res = client.put(
            "/api/v1/driver/availability",
            headers={"Authorization": f"Bearer {stale_driver_jwt}"},
            json={"is_online": True},
        )
        assert online_res.status_code == 200
        assert all(apikey == "anon-key-demo" for _, apikey, _ in seen_auth_headers)
        assert all("service-role-secret" not in auth for _, _, auth in seen_auth_headers)

        # 4. Revoking driver role in DB blocks the already-issued JWT immediately on next request
        db_state["roles_by_uid"]["drv-stale"] = [{"role": "citizen"}]
        revoked_res = client.put(
            "/api/v1/driver/availability",
            headers={"Authorization": f"Bearer {stale_driver_jwt}"},
            json={"is_online": True},
        )
        assert revoked_res.status_code == 403

        # 5. hospital_staff hospital_id & staff_role come from live public.hospital_staff, ignoring spoofed JWT hospital_id
        staff_jwt = _make_hs256_jwt(
            {
                "sub": "staff-db",
                "exp": int(time.time()) + 3600,
                "app_metadata": {"roles": ["hospital_staff"], "hospital_id": "hosp-forged"},
            },
            secret,
        )
        assert (
            client.put(
                "/api/v1/hospital/hosp-forged/availability",
                headers={"Authorization": f"Bearer {staff_jwt}"},
                json={"is_accepting_emergencies": False},
            ).status_code
            == 403
        )
        assert (
            client.put(
                "/api/v1/hospital/hosp-live/availability",
                headers={"Authorization": f"Bearer {staff_jwt}"},
                json={"is_accepting_emergencies": True},
            ).status_code
            == 200
        )

        # 6. Fail closed (503) if role lookup errors - never fall back to JWT claims
        db_state["fail_roles"] = True
        assert (
            client.put(
                "/api/v1/driver/availability",
                headers={"Authorization": f"Bearer {stale_driver_jwt}"},
                json={"is_online": True},
            ).status_code
            == 503
        )
    finally:
        set_auth_transport_for_tests(None)
        set_store_for_tests(None)


def test_supabase_driver_eligibility_rejections_and_pg_error_mapping() -> None:
    def make_repo(roles: list[dict[str, Any]], drv: list[dict[str, Any]], amb: list[dict[str, Any]], rpc_code: str | None = None) -> SupabasePostgresRepository:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/rest/v1/user_roles":
                return httpx.Response(200, json=roles)
            if request.url.path == "/rest/v1/drivers":
                return httpx.Response(200, json=drv)
            if request.url.path == "/rest/v1/ambulances":
                return httpx.Response(200, json=amb)
            if rpc_code:
                return httpx.Response(400, json={"code": "P0001", "message": rpc_code})
            return httpx.Response(200, json={"ok": True})

        return SupabasePostgresRepository(
            supabase_url="https://demo-project.supabase.co",
            anon_key="anon-key-demo",
            service_role_key="",
            transport=httpx.MockTransport(handler),
        )

    drv_actor = Actor(user_id="drv-test", role="driver", roles=["driver"], raw_token="jwt-drv")

    # Missing DB 'driver' role even if driver row exists
    repo_no_role = make_repo([], [{"user_id": "drv-test", "verification_status": "verified", "is_suspended": False}], [{"id": "a1", "verification_status": "verified"}])
    with pytest.raises(HTTPException) as exc1:
        repo_no_role.driver_set_online(drv_actor, True, None, None)
    assert exc1.value.status_code == 403

    # Pending / failed / suspended driver / pending ambulance all rejected 403
    for bad_drv, bad_amb in (
        ([{"user_id": "drv-test", "verification_status": "pending", "is_suspended": False}], [{"id": "a1", "verification_status": "verified"}]),
        ([{"user_id": "drv-test", "verification_status": "failed", "is_suspended": False}], [{"id": "a1", "verification_status": "verified"}]),
        ([{"user_id": "drv-test", "verification_status": "verified", "is_suspended": True}], [{"id": "a1", "verification_status": "verified"}]),
        ([{"user_id": "drv-test", "verification_status": "verified", "is_suspended": False}], [{"id": "a1", "verification_status": "pending"}]),
    ):
        repo_bad = make_repo([{"role": "driver"}], bad_drv, bad_amb)
        with pytest.raises(HTTPException) as exc_online:
            repo_bad.driver_set_online(drv_actor, True, None, None)
        assert exc_online.value.status_code == 403
        with pytest.raises(HTTPException) as exc_offers:
            repo_bad.driver_list_offers(drv_actor)
        assert exc_offers.value.status_code == 403
        with pytest.raises(HTTPException) as exc_resp:
            repo_bad.driver_respond(drv_actor, "em-1", True, None)
        assert exc_resp.value.status_code == 403
        decl = repo_bad.driver_respond(drv_actor, "em-1", False, "Cannot accept while ineligible")
        assert decl["claimed"] is False
        assert decl["status"] == "rejected"

    # Postgres 008 RPC error codes map cleanly to HTTP 403
    for pg_code in ("ls_driver_not_verified", "ls_driver_suspended", "ls_ambulance_not_verified"):
        repo_pg = make_repo(
            [{"role": "driver"}],
            [{"user_id": "drv-test", "verification_status": "verified", "is_suspended": False}],
            [{"id": "a1", "verification_status": "verified"}],
            rpc_code=pg_code,
        )
        with pytest.raises(HTTPException) as exc_pg:
            repo_pg.driver_set_online(drv_actor, True, None, None)
        assert exc_pg.value.status_code == 403


def test_supabase_dispatcher_reassign_and_handoff_lifecycle_forwards_caller_jwt() -> None:
    calls: list[tuple[str, str, str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        calls.append((request.method, request.url.path, request.headers.get("authorization", ""), body))
        if request.url.path.startswith("/rest/v1/trips"):
            return httpx.Response(200, json=[{"id": "trip-900", "driver_id": "drv-1", "status": "patient_onboard"}])
        if request.url.path.endswith("/rpc/dispatcher_reassign_active_trip"):
            if request.headers.get("authorization") != "Bearer jwt-dispatcher":
                return httpx.Response(400, json={"code": "P0001", "message": "ls_forbidden"})
            if body.get("p_new_driver") == "drv-bad":
                return httpx.Response(400, json={"code": "P0001", "message": "ls_driver_suspended"})
            return httpx.Response(
                200,
                json={
                    "emergency_id": "em-900",
                    "trip_id": "trip-900",
                    "driver_id": "drv-1",
                    "ambulance_id": "amb-1",
                    "status": "patient_onboard",
                    "handoff_mode": "pending_physical_handoff",
                    "handoff_id": "hoff-900",
                    "handoff_status": "pending_pickup_handoff",
                    "reassigned_pool": False,
                    "reason": body.get("p_reason"),
                },
            )
        if request.url.path.endswith("/rpc/confirm_patient_handoff"):
            if request.headers.get("authorization") not in {"Bearer jwt-dispatcher", "Bearer jwt-drv2"}:
                return httpx.Response(400, json={"code": "P0001", "message": "ls_forbidden"})
            if body.get("p_handoff") == "hoff-susp":
                return httpx.Response(400, json={"code": "P0001", "message": "ls_driver_suspended"})
            return httpx.Response(200, json={"id": body.get("p_handoff"), "status": "confirmed", "to_driver_id": "drv-2", "to_ambulance_id": "amb-2"})
        if request.url.path.endswith("/rpc/dispatcher_cancel_patient_handoff"):
            if request.headers.get("authorization") != "Bearer jwt-dispatcher":
                return httpx.Response(400, json={"code": "P0001", "message": "ls_forbidden"})
            return httpx.Response(200, json={"id": body.get("p_handoff"), "status": "cancelled"})
        return httpx.Response(404, json={"message": "unexpected"})

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )

    disp = Actor(user_id="disp-1", role="dispatcher", roles=["dispatcher"], raw_token="jwt-dispatcher")
    res = repo.dispatcher_reassign_trip(disp, "em-900", "Driver suspended mid-route", "drv-2")
    assert res["trip_id"] == "trip-900"
    assert res["driver_id"] == "drv-1"
    assert res["handoff_mode"] == "pending_physical_handoff"
    assert res["handoff_id"] == "hoff-900"

    # Incoming driver confirms -> caller JWT forwarded cleanly
    drv2 = Actor(user_id="drv-2", role="driver", roles=["driver"], raw_token="jwt-drv2")
    conf = repo.confirm_patient_handoff(drv2, "hoff-900")
    assert conf["status"] == "confirmed"
    assert conf["to_ambulance_id"] == "amb-2"

    # Unauthorized confirm / suspended replacement fail cleanly with 403
    cit = Actor(user_id="cit-1", role="citizen", roles=["citizen"], raw_token="jwt-cit")
    with pytest.raises(HTTPException) as exc_conf_forb:
        repo.confirm_patient_handoff(cit, "hoff-900")
    assert exc_conf_forb.value.status_code == 403
    with pytest.raises(HTTPException) as exc_conf_susp:
        repo.confirm_patient_handoff(disp, "hoff-susp")
    assert exc_conf_susp.value.status_code == 403

    # Dispatcher cancel & non-dispatcher rejection
    cancel_ok = repo.cancel_patient_handoff(disp, "hoff-900", "Backup unit delayed")
    assert cancel_ok["status"] == "cancelled"
    adm = Actor(user_id="adm-1", role="admin", roles=["admin"], raw_token="jwt-admin")
    with pytest.raises(HTTPException) as exc_forb:
        repo.dispatcher_reassign_trip(adm, "em-900", "Unauthorized", "drv-2")
    assert exc_forb.value.status_code == 403
    with pytest.raises(HTTPException) as exc_cancel_forb:
        repo.cancel_patient_handoff(adm, "hoff-900", "Unauthorized cancel")
    assert exc_cancel_forb.value.status_code == 403


def test_supabase_milestone3_pre008_offer_sync_and_location_fallback() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path == "/rest/v1/user_roles":
            return httpx.Response(200, json=[{"role": "driver"}])
        if request.url.path == "/rest/v1/drivers":
            return httpx.Response(
                200,
                json=[{
                    "user_id": "drv-pre008",
                    "verification_status": "verified",
                    "is_suspended": False,
                    "is_online": True,
                    "latitude": 12.9716,
                    "longitude": 77.5946,
                }],
            )
        if request.url.path == "/rest/v1/ambulances":
            # Simulate deployed 001-007 Supabase BEFORE Migration 008 trigger/backfill exists
            return httpx.Response(200, json=[])
        if request.url.path == "/rest/v1/rpc/driver_list_open_requests":
            return httpx.Response(
                200,
                json=[{
                    "id": "em-open-1",
                    "reference": "LS-3001",
                    "emergency_type": "accident_injury",
                    "priority": "high",
                    "pickup_address": "MG Road",
                    "latitude": 12.975,
                    "longitude": 77.601,
                    "created_at": "2026-12-03T05:00:00Z",
                }],
            )
        if request.url.path == "/rest/v1/rpc/driver_trips":
            return httpx.Response(
                200,
                json=[{
                    "trip_id": "trip-disp-1",
                    "request_id": "em-disp-1",
                    "reference": "LS-3002",
                    "emergency_type": "heart_breathing",
                    "priority": "critical",
                    "pickup_address": "Domlur",
                    "latitude": 12.961,
                    "longitude": 77.638,
                    "request_status": "submitted",
                    "status": "assigned",
                    "assignment_source": "dispatcher",
                    "hospital_name": "Demo City General Hospital",
                    "eta_minutes": 6,
                    "assigned_at": "2026-12-03T05:05:00Z",
                }],
            )
        if request.url.path == "/rest/v1/trips":
            if "request_id=eq.em-disp-1" in (request.url.query or b"").decode("utf-8"):
                return httpx.Response(200, json=[{"id": "trip-disp-1", "driver_id": "drv-pre008", "hospital_id": None, "status": "assigned"}])
            return httpx.Response(200, json=[{"id": "trip-disp-1", "driver_id": "drv-pre008", "hospital_id": None, "status": "accepted"}])
        if request.url.path == "/rest/v1/rpc/driver_respond":
            return httpx.Response(200, json={"id": "trip-disp-1", "status": "accepted"})
        if request.url.path == "/rest/v1/emergency_requests":
            return httpx.Response(
                200,
                json=[{
                    "id": "em-disp-1",
                    "reference": "LS-3002",
                    "user_id": "cit-1",
                    "emergency_type": "heart_breathing",
                    "priority": "critical",
                    "status": "assigned",
                    "pickup_address": "Domlur",
                    "latitude": 12.961,
                    "longitude": 77.638,
                    "patient_name": "Meena",
                    "contact_phone": "+919876543210",
                    "created_at": "2026-12-03T05:00:00Z",
                    "updated_at": "2026-12-03T05:06:00Z",
                }],
            )
        if request.url.path == "/rest/v1/rpc/record_trip_location":
            return httpx.Response(404, json={"code": "PGRST202", "message": "Function not found"})
        if request.url.path == "/rest/v1/rpc/driver_update_location":
            return httpx.Response(204)
        return httpx.Response(404, json={"message": f"unexpected {request.url.path}"})

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )

    drv = Actor(user_id="drv-pre008", role="driver", roles=["driver"], raw_token="jwt-pre008")
    offers = repo.driver_list_offers(drv)
    assert len(offers) == 2
    assert offers[0]["assignment_source"] == "dispatcher"
    assert offers[0]["trip_id"] == "trip-disp-1"
    assert offers[1]["assignment_source"] == "driver_claim"
    assert offers[1]["emergency_id"] == "em-open-1"

    # Dispatcher-assigned offer invokes `driver_respond` instead of `driver_claim_request`
    accepted = repo.driver_respond(drv, "em-disp-1", True, None)
    assert accepted["claimed"] is True
    assert "/rest/v1/rpc/driver_respond" in calls

    # Location falls back to 003 `driver_update_location` if 004 `record_trip_location` is absent
    from app.schemas.domain import DriverLocationPayload

    loc_res = repo.record_location(
        drv,
        DriverLocationPayload(emergency_id="em-disp-1", latitude=12.97, longitude=77.60, source="demo"),
    )
    assert loc_res["ok"] is True
    assert loc_res["source"] == "demo"
    assert "/rest/v1/rpc/driver_update_location" in calls


def test_es256_supabase_jwt_verifies_via_auth_api_and_enforces_user_roles(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.auth import decode_bearer_token

    monkeypatch.setenv("LIFESAVER_ENV", "development")
    monkeypatch.setenv("LIFESAVER_STORAGE", "supabase")
    monkeypatch.setenv("LIFESAVER_ALLOW_DEV_TOKENS", "false")
    monkeypatch.setenv("SUPABASE_URL", "https://demo-project.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "sb_publishable_demo_key")
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)

    def _b64(obj: dict[str, Any]) -> str:
        raw = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

    es256_token = f"{_b64({'alg': 'ES256', 'typ': 'JWT'})}.{_b64({'sub': 'drv-es256', 'exp': int(time.time()) + 300, 'app_metadata': {'roles': ['admin']}})}.fakesig"

    def auth_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/user":
            if request.headers.get("authorization") == f"Bearer {es256_token}":
                return httpx.Response(200, json={"id": "drv-es256", "user_metadata": {"full_name": "ES256 Driver"}})
            return httpx.Response(401, json={"message": "invalid token"})
        if request.url.path == "/rest/v1/user_roles":
            return httpx.Response(200, json=[{"role": "driver"}])
        return httpx.Response(404)

    set_auth_transport_for_tests(httpx.MockTransport(auth_handler))
    try:
        actor = decode_bearer_token(es256_token)
        assert actor.user_id == "drv-es256"
        assert actor.roles == ["driver"]
        assert "admin" not in actor.roles

        bad_token = f"{_b64({'alg': 'ES256', 'typ': 'JWT'})}.{_b64({'sub': 'drv-es256', 'exp': int(time.time()) + 300})}.tampered"
        with pytest.raises(HTTPException) as exc:
            decode_bearer_token(bad_token)
        assert exc.value.status_code == 401
    finally:
        set_auth_transport_for_tests(None)


def test_parse_dotenv_into_env_preserves_existing_process_vars(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import _parse_dotenv_into_env

    env_file = tmp_path / ".env"
    env_file.write_text(
        '# comment\nSUPABASE_URL="https://dotenv.example.supabase.co"\nSUPABASE_ANON_KEY=from_dotenv\n',
        encoding="utf-8",
    )
    monkeypatch.setenv("SUPABASE_URL", "https://process.example.supabase.co")
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)

    _parse_dotenv_into_env(env_file)
    import os

    assert os.environ["SUPABASE_URL"] == "https://process.example.supabase.co"
    assert os.environ["SUPABASE_ANON_KEY"] == "from_dotenv"
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)


def test_supabase_admin_queue_and_ordered_review_plus_verification_decision() -> None:
    call_log: list[tuple[str, str, str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        auth = request.headers.get("authorization", "")
        call_log.append((request.method, request.url.path, auth, body))

        if request.url.path == "/rest/v1/verification_records":
            return httpx.Response(
                200,
                json=[{
                    "id": "rec-vikas",
                    "subject_type": "driver",
                    "subject_id": "uid-vikas",
                    "application_id": "app-vikas",
                    "submitted_by": "uid-vikas",
                    "extracted_data": {
                        "full_name": "Vikas",
                        "licence_number": "KA0120260001",
                        "licence_doc_ref": "docs/vikas_dl.jpg",
                        "documents_uploaded": True,
                    },
                    "checks": [],
                    "ai_confidence": None,
                    "outcome": "needs_review",
                    "reviewer_decision": None,
                    "reviewer_note": None,
                    "appeal_note": None,
                    "created_at": "2026-12-03T08:00:00Z",
                }],
            )
        if request.url.path == "/rest/v1/role_applications":
            return httpx.Response(
                200,
                json=[{
                    "id": "app-vikas",
                    "user_id": "uid-vikas",
                    "requested_role": "driver",
                    "status": "pending",
                    "full_name": "Vikas",
                    "mobile": "+919876543210",
                    "licence_number": "KA0120260001",
                    "ambulance_registration": "KA01AB9999",
                    "ambulance_type": "BLS",
                    "created_at": "2026-12-03T08:00:00Z",
                }],
            )
        if request.url.path == "/rest/v1/drivers":
            return httpx.Response(200, json=[])
        if request.url.path == "/rest/v1/rpc/review_role_application":
            return httpx.Response(200, json={"id": "app-vikas", "status": "approved"})
        if request.url.path == "/rest/v1/rpc/admin_decide_verification":
            return httpx.Response(200, json={"id": "rec-vikas", "outcome": "verified", "reviewer_decision": "approved"})
        return httpx.Response(404, json={"message": f"unexpected {request.url.path}"})

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="",  # Explicitly empty to verify admin workflow never relies on service_role!
        transport=httpx.MockTransport(handler),
    )
    admin = Actor(user_id="adm-1", role="admin", roles=["admin"], raw_token="jwt-admin-1")

    queue = repo.admin_list_verifications(admin, "needs_review")
    assert len(queue) == 1
    assert queue[0]["applicant_name"] == "Vikas"
    assert queue[0]["extracted_data"]["licence_doc_ref"] == "docs/vikas_dl.jpg"

    decided = repo.admin_decide_verification(admin, "rec-vikas", "approved", "Manual DL check passed")
    assert decided["outcome"] == "verified"

    rpc_paths = [c[1] for c in call_log if "/rpc/" in c[1]]
    assert rpc_paths == ["/rest/v1/rpc/review_role_application", "/rest/v1/rpc/admin_decide_verification"]
    assert all(c[2] == "Bearer jwt-admin-1" for c in call_log)

    with pytest.raises(HTTPException) as blank_rej:
        repo.admin_decide_verification(admin, "rec-vikas", "rejected", " ")
    assert blank_rej.value.status_code == 400


def test_supabase_driver_set_online_forwards_demo_source_and_hydrates_hospital_coords() -> None:
    seen_rpc_bodies: list[tuple[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        if "/rpc/" in request.url.path:
            seen_rpc_bodies.append((request.url.path, body))
        if request.url.path == "/rest/v1/user_roles":
            return httpx.Response(200, json=[{"role": "driver"}])
        if request.url.path == "/rest/v1/drivers":
            return httpx.Response(200, json=[{"user_id": "drv-1", "verification_status": "verified", "is_suspended": False}])
        if request.url.path == "/rest/v1/ambulances":
            return httpx.Response(200, json=[])
        if request.url.path == "/rest/v1/rpc/driver_update_location":
            return httpx.Response(204)
        if request.url.path == "/rest/v1/rpc/driver_set_online":
            return httpx.Response(200, json={"user_id": "drv-1", "is_online": True, "location_source": "demo"})
        if request.url.path == "/rest/v1/rpc/driver_trips":
            return httpx.Response(
                200,
                json=[{
                    "trip_id": "t-hosp-1",
                    "request_id": "req-1",
                    "status": "en_route_hospital",
                    "hospital_id": "hosp-77",
                    "hospital_name": "St Martha Trauma",
                }],
            )
        if request.url.path == "/rest/v1/hospitals":
            return httpx.Response(
                200,
                json=[{
                    "id": "hosp-77",
                    "address": "Nrupathunga Rd, Bengaluru",
                    "latitude": 12.9718,
                    "longitude": 77.5869,
                }],
            )
        return httpx.Response(404)

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="",
        transport=httpx.MockTransport(handler),
    )
    drv = Actor(user_id="drv-1", role="driver", roles=["driver"], raw_token="jwt-drv-1")

    res = repo.driver_set_online(drv, True, 12.972, 77.595, source="demo")
    assert res["location_source"] == "demo"
    assert ("/rest/v1/rpc/driver_update_location", {"p_lat": 12.972, "p_lon": 77.595, "p_source": "demo"}) in seen_rpc_bodies

    trips = repo.driver_list_trips(drv)
    assert trips[0]["hospital_latitude"] == 12.9718
    assert trips[0]["hospital_longitude"] == 77.5869
    assert trips[0]["hospital_address"] == "Nrupathunga Rd, Bengaluru"


def test_supabase_hospital_dashboard_uses_caller_jwt_and_redacts_citizen_pii() -> None:
    calls: list[tuple[str, str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path, request.headers.get("Authorization")))
        if request.url.path == "/rest/v1/hospital_staff":
            return httpx.Response(
                200,
                json=[{
                    "user_id": "staff-sb-1",
                    "hospital_id": "hosp-sb-1",
                    "full_name": "Dr. Anjali Sharma",
                    "designation": "Emergency Coordinator",
                    "department": "ER",
                    "staff_role": "emergency_coordinator",
                    "is_active": True,
                    "can_manage_availability": True,
                }],
            )
        if request.url.path == "/rest/v1/hospitals":
            if "id=neq." in str(request.url.query):
                return httpx.Response(200, json=[{"id": "hosp-sb-2", "name": "Demo Riverside", "city": "Bengaluru", "is_accepting_emergencies": True, "is_demo": True}])
            return httpx.Response(200, json=[{"id": "hosp-sb-1", "name": "Demo City General", "address": "MG Rd", "city": "Bengaluru", "verification_status": "verified", "is_accepting_emergencies": True, "is_demo": True}])
        if request.url.path == "/rest/v1/hospital_capacity":
            return httpx.Response(200, json=[{"hospital_id": "hosp-sb-1", "general_total": 40, "general_available": 12, "general_occupied": 28, "emergency_total": 10, "emergency_available": 4, "emergency_occupied": 6, "icu_total": 8, "icu_available": 2, "icu_occupied": 6, "isolation_total": 4, "isolation_available": 2, "isolation_occupied": 2, "pediatric_total": 6, "pediatric_available": 4, "pediatric_occupied": 2, "temporarily_unavailable_beds": 1}])
        if request.url.path == "/rest/v1/hospital_readiness":
            return httpx.Response(200, json=[{"hospital_id": "hosp-sb-1", "ed_available": True, "doctors_available": 4, "nurses_available": 8, "icu_ready": True, "oxygen_ready": True, "equipment_ready": True, "temporary_overload": False, "acceptance_status": "accepting", "updated_at": "2026-12-03T10:00:00Z"}])
        if request.url.path == "/rest/v1/hospital_equipment":
            return httpx.Response(200, json=[{"id": "eq-1", "hospital_id": "hosp-sb-1", "name": "Ventilator A", "category": "ventilator", "total_qty": 6, "available_qty": 4, "in_use_qty": 2, "out_of_service_qty": 0, "status": "available", "verification_status": "verified"}])
        if request.url.path == "/rest/v1/equipment_maintenance_records":
            if request.method == "POST":
                return httpx.Response(201, json=[{"id": "maint-1", "equipment_id": "eq-1", "hospital_id": "hosp-sb-1", "action": "inspection", "notes": "Passed", "performed_at": "2026-12-03T10:05:00Z"}])
            return httpx.Response(200, json=[])
        if request.url.path == "/rest/v1/notifications":
            if request.method == "PATCH":
                return httpx.Response(200, json=[{"id": "notif-1", "user_id": "staff-sb-1", "read_at": "2026-12-03T10:06:00Z"}])
            return httpx.Response(200, json=[{"id": "notif-1", "user_id": "staff-sb-1", "kind": "incoming_request", "title": "SOS", "body": "LS-1010", "read_at": None, "created_at": "2026-12-03T10:00:00Z"}])
        if request.url.path == "/rest/v1/hospital_responses":
            assert "notified_at" not in str(request.url.query)
            assert "order=created_at.desc" in str(request.url.query)
            return httpx.Response(200, json=[{"id": "resp-1", "request_id": "req-1", "hospital_id": "hosp-sb-1", "status": "accepted", "is_selected": True, "created_at": "2026-12-03T10:00:00Z"}])
        if request.url.path == "/rest/v1/rpc/hospital_trips":
            return httpx.Response(200, json=[{"trip_id": "trip-1", "request_id": "req-1", "reference": "LS-1010", "emergency_type": "heart_breathing", "priority": "critical", "patient_name": "Kiran B", "driver_name": "Arjun K", "ambulance_registration": "KA-01-LS-108", "ambulance_type": "ALS", "trip_status": "en_route_hospital", "admission_status": "acknowledged", "eta_minutes": 6}])
        if request.url.path == "/rest/v1/ambulance_locations":
            return httpx.Response(200, json=[{"trip_id": "trip-1", "latitude": 12.974, "longitude": 77.596, "source": "gps", "recorded_at": "2026-12-03T10:04:00Z"}])
        if request.url.path == "/rest/v1/rpc/hospital_get_emergency":
            return httpx.Response(200, json=[{"id": "req-1", "reference": "LS-1010", "emergency_type": "heart_breathing", "priority": "critical", "request_status": "assigned", "pickup_address": "Area Redacted (Hospital View)", "patient_name": "Kiran B", "contact_phone": "+919999999999", "latitude": 12.972, "longitude": 77.595, "created_at": "2026-12-03T10:00:00Z", "updated_at": "2026-12-03T10:02:00Z"}])
        if request.url.path == "/rest/v1/rpc/hospital_acknowledge":
            return httpx.Response(200, json={"id": "trip-1"})
        if request.url.path == "/rest/v1/trips":
            return httpx.Response(200, json=[{"id": "trip-1", "request_id": "req-1", "status": "en_route_hospital", "admission_status": "incoming"}])
        return httpx.Response(404, json={"path": request.url.path})

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="",
        transport=httpx.MockTransport(handler),
    )
    staff = Actor(
        user_id="staff-sb-1",
        role="hospital_staff",
        roles=["hospital_staff"],
        hospital_id="hosp-sb-1",
        staff_role="emergency_coordinator",
        raw_token="jwt-hosp-1",
    )

    dash = repo.get_hospital_dashboard(staff)
    assert dash["hospital"]["name"] == "Demo City General"
    assert dash["requests"][0]["pickup_address"] == "Area Redacted (Hospital View)"
    assert "contact_phone" not in dash["requests"][0]
    assert dash["incoming_trips"][0]["driver_first_name"] == "Arjun"
    assert dash["incoming_trips"][0]["last_known_location"]["source"] == "gps"

    maint = repo.hospital_log_equipment_maintenance(
        staff,
        "hosp-sb-1",
        "eq-1",
        EquipmentMaintenanceCreatePayload(action="inspection", notes="Passed"),
    )
    assert maint["action"] == "inspection"

    read_notif = repo.hospital_mark_notification_read(staff, "notif-1")
    assert read_notif["read_at"] is not None
    assert all(auth == "Bearer jwt-hosp-1" for _, _, auth in calls)


def test_supabase_hospital_registration_and_admin_approval_flow() -> None:
    calls: list[tuple[str, str, dict[str, Any] | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        calls.append((request.method, request.url.path, body))
        if request.url.path == "/rest/v1/hospitals":
            if request.method == "GET":
                return httpx.Response(200, json=[])
            if request.method == "POST":
                assert body["verification_status"] == "pending"
                assert body["is_accepting_emergencies"] is False
                return httpx.Response(201, json=[{"id": "hosp-new-1", "name": body["name"], "created_at": "2026-12-03T12:00:00Z"}])
        if request.url.path == "/rest/v1/users":
            return httpx.Response(200, json=[])
        if request.url.path == "/auth/v1/signup":
            assert request.headers.get("apikey") == "anon-key-demo"
            return httpx.Response(200, json={"user": {"id": "uid-hosp-admin-1"}, "access_token": "jwt-pending-applicant"})
        if request.url.path == "/rest/v1/rpc/register_hospital_application":
            return httpx.Response(404, json={"code": "PGRST202"})
        if request.url.path == "/rest/v1/role_applications":
            if request.method == "POST":
                assert body["requested_role"] == "hospital_staff"
                assert body["status"] == "pending"
                return httpx.Response(201, json=[{"id": "app-hosp-1"}])
            return httpx.Response(200, json=[{"id": "app-hosp-1", "status": "pending", "requested_role": "hospital_staff", "user_id": "uid-hosp-admin-1", "hospital_id": "hosp-new-1"}])
        if request.url.path == "/rest/v1/verification_records":
            if request.method == "POST":
                assert body["subject_type"] == "hospital"
                assert body["outcome"] == "needs_review"
                return httpx.Response(201, json=[{"id": "vr-hosp-1"}])
            return httpx.Response(200, json=[{"id": "vr-hosp-1", "application_id": "app-hosp-1", "subject_type": "hospital", "subject_id": "hosp-new-1"}])
        if request.url.path == "/rest/v1/audit_logs":
            return httpx.Response(201, json=[{"id": 1}])
        if request.url.path == "/rest/v1/rpc/review_role_application":
            return httpx.Response(200, json={"id": "app-hosp-1", "status": "approved", "requested_role": "hospital_staff", "user_id": "uid-hosp-admin-1", "hospital_id": "hosp-new-1"})
        if request.url.path == "/rest/v1/rpc/admin_decide_verification":
            return httpx.Response(200, json={"id": "vr-hosp-1", "outcome": "verified", "reviewer_decision": "approved"})
        if request.url.path == "/rest/v1/hospital_staff" and request.method == "PATCH":
            assert body["staff_role"] == "hospital_admin"
            assert body["can_manage_availability"] is True
            return httpx.Response(200, json=[{"user_id": "uid-hosp-admin-1", "hospital_id": "hosp-new-1", "staff_role": "hospital_admin"}])
        return httpx.Response(404, json={"path": request.url.path})

    from app.schemas.domain import HospitalRegistrationPayload

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )
    reg_res = repo.register_hospital(
        HospitalRegistrationPayload(
            hospital_name="Sunrise Trauma Center",
            hospital_type="trauma_center",
            address="100 Feet Road, Indiranagar",
            city="Bengaluru",
            state="Karnataka",
            pin_code="560038",
            official_phone="+918040009999",
            official_email="desk@sunrisetrauma.org",
            registration_number="KA-KPME-2026-9901",
            issuing_authority="Karnataka KPME",
            certificate_doc_ref="docs/sunrise-kpme.pdf",
            admin_full_name="Dr. Meera Iyer",
            admin_email="meera@sunrisetrauma.org",
            admin_mobile="+919900011223",
            password="SecurePassword!1",
            confirm_password="SecurePassword!1",
            confirmed_accurate=True,
        )
    )
    assert reg_res["hospital_id"] == "hosp-new-1"
    assert reg_res["verification_outcome"] == "needs_review"
    assert reg_res["is_accepting_emergencies"] is False

    admin = Actor(user_id="adm-1", role="admin", roles=["admin"], raw_token="jwt-admin")
    dec = repo.admin_decide_verification(admin, "vr-hosp-1", "approved", "KPME verified")
    assert dec["outcome"] == "verified"
    assert any(m == "PATCH" and p == "/rest/v1/hospital_staff" for m, p, _ in calls)


def test_supabase_equipment_post_and_patch_respect_007_column_grants() -> None:
    calls: list[tuple[str, str, str, dict[str, Any] | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        prefer = request.headers.get("prefer", "")
        calls.append((request.method, request.url.path, prefer, body))
        if request.url.path == "/rest/v1/hospital_equipment":
            if request.method == "GET":
                return httpx.Response(200, json=[{"id": "eq-1", "hospital_id": "hosp-1", "name": "Portable Ventilator", "total_qty": 3}])
            if request.method == "POST":
                assert "merge-duplicates" not in prefer
                assert "id" not in body
                assert body["hospital_id"] == "hosp-1"
                return httpx.Response(201, json=[{"id": "eq-new-2", **body}])
            if request.method == "PATCH":
                # Must never include `id` or `hospital_id` so 007 column-level GRANT UPDATE passes cleanly
                assert "id" not in body
                assert "hospital_id" not in body
                return httpx.Response(200, json=[{"id": "eq-1", "hospital_id": "hosp-1", **body}])
            if request.method == "DELETE":
                # Simulate 007 (no DELETE grant) -> repo falls back cleanly to out_of_service PATCH
                return httpx.Response(403, json={"code": "42501", "message": "permission denied for table hospital_equipment"})
        return httpx.Response(404, json={"path": request.url.path})

    from app.schemas.domain import HospitalEquipmentUpdatePayload

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )
    staff = Actor(user_id="staff-1", role="hospital_staff", roles=["hospital_staff"], hospital_id="hosp-1", full_name="Admin", raw_token="jwt-staff")

    # Insert brand new item uses POST without merge-duplicates
    created = repo.hospital_update_equipment(
        staff,
        "hosp-1",
        HospitalEquipmentUpdatePayload(name="Suction Pump", category="other", total_qty=2, available_qty=2, in_use_qty=0, out_of_service_qty=0, status="available"),
    )
    assert created["id"] == "eq-new-2"

    # Edit existing item uses PATCH without id/hospital_id in JSON body
    updated = repo.hospital_update_equipment(
        staff,
        "hosp-1",
        HospitalEquipmentUpdatePayload(id="eq-1", name="Portable Ventilator", category="ventilator", total_qty=5, available_qty=4, in_use_qty=1, out_of_service_qty=0, status="available"),
    )
    assert updated["total_qty"] == 5

    # Delete fallback deactivates cleanly when 007 blocks DELETE
    deact = repo.hospital_delete_or_deactivate_equipment(staff, "hosp-1", "eq-1")
    assert deact["deactivated"] is True
    assert deact["item"]["status"] == "out_of_service"


def test_supabase_readiness_patch_respects_007_column_grants() -> None:
    captured: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/hospital_readiness" and request.method == "PATCH":
            body = json.loads(request.content.decode("utf-8"))
            captured.append(body)
            # PostgreSQL 007 omits updated_at from UPDATE grant (handled by BEFORE UPDATE trigger)
            assert "updated_at" not in body
            assert body["updated_by"] == "staff-1"
            assert body["acceptance_status"] == "accepting"
            return httpx.Response(200, json=[{"hospital_id": "hosp-1", **body, "updated_at": "2026-12-04T05:00:00Z"}])
        return httpx.Response(404)

    from app.schemas.domain import HospitalReadinessUpdatePayload

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )
    staff = Actor(user_id="staff-1", role="hospital_staff", roles=["hospital_staff"], hospital_id="hosp-1", raw_token="jwt-staff")
    updated = repo.hospital_update_readiness(
        staff,
        "hosp-1",
        HospitalReadinessUpdatePayload(ed_available=True, doctors_available=3, nurses_available=8, icu_ready=True, oxygen_ready=True, equipment_ready=True, temporary_overload=False, acceptance_status="accepting"),
    )
    assert updated["hospital_id"] == "hosp-1"
    assert len(captured) == 1


def test_supabase_patient_intake_pre011_fallback_and_medical_default_safety() -> None:
    audit_calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p == "/rest/v1/hospital_staff":
            return httpx.Response(200, json=[{"user_id": "staff-1", "hospital_id": "hosp-1", "staff_role": "emergency_coordinator", "is_active": True, "full_name": "Dr. Nair"}])
        if p == "/rest/v1/hospital_responses":
            url_str = str(request.url)
            if "hospital_id=neq." in url_str:
                if "em-overtaken" in url_str:
                    return httpx.Response(200, json=[{"hospital_id": "hosp-2"}])
                return httpx.Response(200, json=[])
            if "em-pending" in url_str:
                return httpx.Response(200, json=[{"id": "hr-p", "request_id": "em-pending", "hospital_id": "hosp-1", "status": "notified", "is_selected": False}])
            return httpx.Response(200, json=[{"id": "hr-1", "request_id": "em-1", "hospital_id": "hosp-1", "status": "accepted", "is_selected": True}])
        if p == "/rest/v1/trips":
            return httpx.Response(200, json=[])
        if p == "/rest/v1/rpc/hospital_trips":
            return httpx.Response(200, json=[{"trip_id": "tr-1", "request_id": "em-1", "trip_status": "en_route_hospital", "admission_status": "acknowledged", "driver_name": "Arjun Kumar", "ambulance_registration": "KA-01-G-108", "ambulance_type": "ALS", "eta_minutes": 6}])
        if p == "/rest/v1/ambulance_locations":
            return httpx.Response(200, json=[{"trip_id": "tr-1", "latitude": 12.94, "longitude": 77.62, "source": "gps", "recorded_at": "2026-12-08T10:00:00Z"}])
        if p == "/rest/v1/hospitals":
            return httpx.Response(200, json=[{"id": "hosp-1", "name": "Renuka Hospital", "city": "Bengaluru", "latitude": 12.97, "longitude": 77.59, "verification_status": "verified"}])
        if p in ("/rest/v1/rpc/hospital_get_patient_intake", "/rest/v1/rpc/hospital_save_patient_preparation"):
            # Simulate Migration 011 NOT yet applied in Supabase
            return httpx.Response(404, json={"code": "PGRST202", "message": "Could not find the function public.hospital_get_patient_intake"})
        if p == "/rest/v1/rpc/hospital_get_patient_emergency_contacts":
            return httpx.Response(200, json=[{"id": "ec-1", "name": "Ramesh Reddy", "relationship": "Father", "phone": "+919876543211", "priority_order": 1}])
        if p == "/rest/v1/rpc/hospital_get_emergency":
            rpc_body = json.loads(request.content.decode("utf-8")) if request.content else {}
            if rpc_body.get("p_request") == "em-third-party-missing":
                return httpx.Response(200, json=[{"id": "em-third-party-missing", "reference": "LS-1002", "emergency_type": "other_medical", "priority": "medium", "status": "assigned", "patient_name": "", "patient_age": None}])
            return httpx.Response(200, json=[{"id": "em-1", "reference": "LS-1001", "emergency_type": "accident_injury", "priority": "high", "status": "assigned", "patient_name": "Sneha Reddy", "patient_age": 28}])
        if p == "/rest/v1/emergency_requests":
            url_str = str(request.url)
            if "select=status" in url_str:
                return httpx.Response(200, json=[{"status": "assigned"}])
            if "em-third-party-missing" in url_str:
                return httpx.Response(200, json=[{"id": "em-third-party-missing", "reference": "LS-1002", "user_id": "cit-owner", "emergency_type": "other_medical", "priority": "medium", "for_self": False, "patient_name": "", "patient_age": None, "contact_phone": "+919800001111", "pickup_address": "MG Road", "notes": None, "status": "assigned"}])
            return httpx.Response(200, json=[{"id": "em-1", "reference": "LS-1001", "user_id": "cit-1", "emergency_type": "accident_injury", "priority": "high", "for_self": True, "patient_name": "Sneha Reddy", "patient_age": 28, "contact_phone": "+919876543210", "pickup_address": "MG Road, Bengaluru", "notes": "Leg injury", "status": "assigned"}])
        if p == "/rest/v1/users":
            if "cit-owner" in str(request.url):
                return httpx.Response(200, json=[{"id": "cit-owner", "full_name": "Account Holder Should Not Leak", "blood_group": "AB+", "allergies": "Sulfa"}])
            return httpx.Response(200, json=[{
                "id": "cit-1",
                "full_name": "Sneha Reddy",
                "phone": "+919876543210",
                "home_address": "#123 5th Main",
                "city": "Bengaluru",
                "state": "Karnataka",
                "pin_code": "560034",
                # Untouched Migration 006 defaults must stay suppressed when medical_profile_updated_at is absent
                "blood_group": "O+",
                "allergies": "None recorded",
                "chronic_conditions": "None",
            }])
        if p == "/rest/v1/audit_logs" and request.method == "POST":
            audit_calls.append(json.loads(request.content.decode("utf-8")))
            return httpx.Response(201, json=[{}])
        return httpx.Response(404, json={"message": f"unexpected {p}"})

    from app.schemas.domain import HospitalPatientPreparationPayload

    repo = SupabasePostgresRepository(
        supabase_url="https://demo-project.supabase.co",
        anon_key="anon-key-demo",
        service_role_key="service-role-secret",
        transport=httpx.MockTransport(handler),
    )
    staff = Actor(user_id="staff-1", role="hospital_staff", roles=["hospital_staff"], hospital_id="hosp-1", full_name="Dr. Nair", raw_token="jwt-staff")

    # Pre-acceptance must raise 403
    with pytest.raises(HTTPException) as exc_pre:
        repo.hospital_get_patient_intake(staff, "em-pending")
    assert exc_pre.value.status_code == 403

    # Accepted case returns full intake & masks unverified 006 defaults
    intake = repo.hospital_get_patient_intake(staff, "em-1")
    assert intake["patient"]["full_name"] == "Sneha Reddy"
    assert intake["patient"]["mobile"] == "+919876543210"
    assert "#123 5th Main" in intake["patient"]["address"]
    assert intake["medical"]["available"] is False
    assert intake["medical"]["blood_group"] is None
    assert intake["emergency_contacts"][0]["name"] == "Ramesh Reddy"
    assert intake["eta_minutes"] == 6
    assert any(a["action"] == "hospital_viewed_patient_intake" for a in audit_calls)

    # Pre-011 preparation save reports migration_required honestly without breaking UI flow
    prep = repo.hospital_save_patient_preparation(
        staff,
        "em-1",
        HospitalPatientPreparationPayload(preparation_status="ready_for_arrival", patient_full_name="Sneha Reddy", hospital_case_ref="ER-1001"),
    )
    assert prep["persisted"] is False
    assert prep["migration_required"] is True
    assert prep["preparation"]["hospital_case_ref"] == "ER-1001"

    # Third-party request with missing patient_name must NEVER leak account holder's name
    third_party = repo.hospital_get_patient_intake(staff, "em-third-party-missing")
    assert third_party["for_self"] is False
    assert third_party["patient"]["full_name"] == "Patient name not provided"
    assert third_party["medical"]["available"] is False
    assert third_party["medical"]["blood_group"] is None

    # Another hospital becoming selected blocks both intake read and preparation write
    with pytest.raises(HTTPException) as exc_overtaken_read:
        repo.hospital_get_patient_intake(staff, "em-overtaken")
    assert exc_overtaken_read.value.status_code == 403
    with pytest.raises(HTTPException) as exc_overtaken_save:
        repo.hospital_save_patient_preparation(
            staff,
            "em-overtaken",
            HospitalPatientPreparationPayload(preparation_status="draft", patient_full_name="Test"),
        )
    assert exc_overtaken_save.value.status_code == 403





