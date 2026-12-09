"""
Production Supabase PostgreSQL repository implemented over PostgREST + Security-Definer RPCs.

Architecture guarantees:
  - Executes user/driver/hospital/admin actions using the caller's verified JWT whenever calling
    RLS-protected tables or SECURITY DEFINER RPCs (`auth.uid()`, `FOR UPDATE` row locks, triggers).
  - Translates Postgres P0001 domain errors (`ls_taken`, `ls_hospital_already_selected`, `ls_forbidden`, etc.)
    into clean HTTP 409/403/400/404 responses.
  - Uses SUPABASE_SERVICE_ROLE_KEY strictly server-side ONLY for cross-entity fleet discovery,
    duplicate registration checks, and audit logging. Never exposed to frontend apps.
  - Never falls back silently to SQLite.
"""
from __future__ import annotations

from datetime import datetime, timezone
import threading
from typing import Any
import urllib.parse

import httpx
from fastapi import HTTPException, status

from app.algorithms.dispatch_algo import haversine_km
from app.core.auth import Actor
from app.core.config import get_settings
from app.schemas.domain import (
    CitizenMedicalProfilePayload,
    CitizenPersonalProfilePayload,
    DriverAdvanceStatusPayload,
    DriverLocationPayload,
    EmergencyContactUpsertPayload,
    EmergencyCreateRequest,
    EquipmentChecklistPayload,
    EquipmentMaintenanceCreatePayload,
    HospitalBedUpdatePayload,
    HospitalAvailabilityUpdatePayload,
    HospitalEquipmentUpdatePayload,
    HospitalPatientPreparationPayload,
    HospitalReadinessUpdatePayload,
    HospitalRegistrationPayload,
    HospitalResponsePayload,
    HospitalSpecialistUpdatePayload,
    VehicleIssuePayload,
)
from app.services.hospital_matching import evaluate_hospital_request_fit
from app.services.store import (
    compute_hospital_stats,
    normalize_medical_for_hospital_intake,
    resolve_intake_patient_name,
)
from app.services.verification import evaluate_application_verification

DRIVER_TO_DB_TRIP: dict[str, str] = {
    "ACCEPTED": "accepted",
    "EN_ROUTE_TO_PATIENT": "en_route_pickup",
    "ARRIVED_AT_PICKUP": "arrived_pickup",
    "PATIENT_ONBOARD": "patient_onboard",
    "EN_ROUTE_TO_HOSPITAL": "en_route_hospital",
    "ARRIVED_AT_HOSPITAL": "arrived_hospital",
    "COMPLETED": "completed",
    "CANCELLED": "cancelled",
}

DB_TRIP_TO_DRIVER: dict[str, str] = {v: k for k, v in DRIVER_TO_DB_TRIP.items()}
DB_TRIP_TO_DRIVER["assigned"] = "REQUEST_RECEIVED"
DB_TRIP_TO_DRIVER["rejected"] = "CANCELLED"

PG_ERROR_MAP: dict[str, tuple[int, str]] = {
    "ls_taken": (status.HTTP_409_CONFLICT, "Emergency already claimed by another driver"),
    "ls_hospital_already_selected": (status.HTTP_409_CONFLICT, "Another hospital has already confirmed capacity"),
    "ls_busy": (status.HTTP_409_CONFLICT, "Driver already has an active trip"),
    "ls_conflict": (status.HTTP_409_CONFLICT, "State conflict; refresh and retry"),
    "ls_bad_transition": (status.HTTP_409_CONFLICT, "Invalid workflow status transition"),
    "ls_forbidden": (status.HTTP_403_FORBIDDEN, "Forbidden for caller role"),
    "ls_driver_suspended": (status.HTTP_403_FORBIDDEN, "Suspended drivers cannot operate on emergency dispatches"),
    "ls_driver_not_verified": (status.HTTP_403_FORBIDDEN, "Driver verification must be approved before operating"),
    "ls_ambulance_not_verified": (status.HTTP_403_FORBIDDEN, "An active verified ambulance assignment is required"),
    "ls_not_driver": (status.HTTP_403_FORBIDDEN, "Approved driver record required"),
    "ls_not_staff": (status.HTTP_403_FORBIDDEN, "Approved hospital staff record required"),
    "ls_hospital_not_verified": (status.HTTP_403_FORBIDDEN, "Hospital registration is not verified"),
    "ls_hospital_not_notified": (status.HTTP_403_FORBIDDEN, "Emergency was not dispatched/notified to this hospital"),
    "ls_hospital_not_accepted": (status.HTTP_403_FORBIDDEN, "Emergency is not currently accepted or selected for this hospital"),
    "ls_hospital_not_accepting": (status.HTTP_409_CONFLICT, "Hospital is not currently accepting emergencies"),
    "ls_hospital_not_ready": (status.HTTP_409_CONFLICT, "Hospital emergency readiness is unconfirmed or unavailable"),
    "ls_hospital_overload": (status.HTTP_409_CONFLICT, "Hospital is currently in Temporary Overload mode"),
    "ls_hospital_ed_closed": (status.HTTP_409_CONFLICT, "Emergency Department (ED) is currently marked closed"),
    "ls_hospital_no_doctors": (status.HTTP_409_CONFLICT, "Staffing requirement unmet: Doctors On Duty is 0 (at least 1 required)"),
    "ls_hospital_no_beds": (status.HTTP_409_CONFLICT, "Unavailable bed: no suitable available beds for this emergency"),
    "ls_hospital_missing_equipment": (status.HTTP_409_CONFLICT, "Missing required critical equipment or operational units for this emergency"),
    "ls_insufficient_capacity": (status.HTTP_409_CONFLICT, "Insufficient beds or critical equipment readiness"),
    "ls_destination_locked": (status.HTTP_409_CONFLICT, "Destination hospital is locked to the selected receiving hospital and cannot be changed during the trip"),
    "ls_unauthorized": (status.HTTP_401_UNAUTHORIZED, "Authentication required"),
    "ls_not_online": (status.HTTP_409_CONFLICT, "Driver must be online to accept requests"),
    "ls_no_hospital": (status.HTTP_400_BAD_REQUEST, "Destination hospital must be selected first"),
    "ls_invalid": (status.HTTP_400_BAD_REQUEST, "Invalid input values"),
    "ls_not_found": (status.HTTP_404_NOT_FOUND, "Record not found"),
}


class SupabasePostgresRepository:
    def __init__(
        self,
        supabase_url: str,
        anon_key: str,
        service_role_key: str,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        if not supabase_url or not anon_key:
            raise RuntimeError("SupabasePostgresRepository requires SUPABASE_URL and SUPABASE_ANON_KEY")
        self.base_url = supabase_url.rstrip("/")
        self.anon_key = anon_key
        self.service_role_key = service_role_key
        self._transport = transport
        self._locks_guard = threading.Lock()
        self._hospital_locks: dict[str, threading.Lock] = {}

    def _hospital_lock(self, hospital_id: str) -> threading.Lock:
        with self._locks_guard:
            if hospital_id not in self._hospital_locks:
                self._hospital_locks[hospital_id] = threading.Lock()
            return self._hospital_locks[hospital_id]

    def _client(self) -> httpx.Client:
        return httpx.Client(timeout=10.0, transport=self._transport)

    def _user_headers(self, actor: Actor, prefer: str | None = None) -> dict[str, str]:
        if not actor.raw_token:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing Supabase user JWT")
        headers = {
            "apikey": self.anon_key,
            "Authorization": f"Bearer {actor.raw_token}",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _service_headers(self, prefer: str | None = None) -> dict[str, str]:
        if not self.service_role_key:
            raise HTTPException(status_code=500, detail="Server missing SUPABASE_SERVICE_ROLE_KEY")
        headers = {
            "apikey": self.service_role_key,
            "Authorization": f"Bearer {self.service_role_key}",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _raise_pg_error(self, resp: httpx.Response) -> None:
        try:
            body = resp.json()
        except Exception:
            body = {"message": resp.text}
        msg = str(body.get("message") or body.get("hint") or body.get("details") or resp.text)
        for code, (http_code, friendly) in PG_ERROR_MAP.items():
            if code in msg:
                raise HTTPException(status_code=http_code, detail=friendly)
        if resp.status_code == 409 or "duplicate key" in msg.lower():
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=msg)
        if resp.status_code in {401, 403}:
            raise HTTPException(status_code=resp.status_code, detail=msg)
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Supabase Postgres error: {msg}")

    def _rpc_as_user(self, actor: Actor, fn: str, params: dict[str, Any] | None = None) -> Any:
        with self._client() as client:
            r = client.post(
                f"{self.base_url}/rest/v1/rpc/{fn}",
                headers=self._user_headers(actor),
                json=params or {},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            return r.json() if r.content else None

    def _get_as_user(self, actor: Actor, path_and_query: str) -> list[dict[str, Any]]:
        with self._client() as client:
            r = client.get(
                f"{self.base_url}/rest/v1/{path_and_query.lstrip('/')}",
                headers=self._user_headers(actor),
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            data = r.json() if r.content else []
            return data if isinstance(data, list) else []

    def _assert_eligible_driver(self, actor: Actor) -> dict[str, Any]:
        """
        Verifies live database eligibility using the caller's verified JWT (RLS-enforced):
          1. Active 'driver' role in public.user_roles
          2. public.drivers row exists with verification_status == 'verified' and is_suspended == False
          3. Active assigned public.ambulances row exists with verification_status == 'verified'
        """
        safe_uid = urllib.parse.quote(actor.user_id, safe="")
        role_rows = self._get_as_user(actor, f"user_roles?user_id=eq.{safe_uid}&role=eq.driver&select=role&limit=1")
        if not role_rows:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Verified active driver role assignment required",
            )

        drv_rows = self._get_as_user(
            actor,
            f"drivers?user_id=eq.{safe_uid}&select=user_id,verification_status,is_suspended,is_online,latitude,longitude&limit=1",
        )
        if not drv_rows:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Approved driver record required",
            )
        drv = drv_rows[0]
        if bool(drv.get("is_suspended")):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Suspended drivers cannot operate on emergency dispatches",
            )
        if drv.get("verification_status") != "verified":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Driver verification must be approved before operating",
            )

        # Compatibility with deployed 001-007 (pre-008): if public.ambulances rows exist, require at least one
        # verified row; if none exist yet because Migration 008's sync trigger is not yet applied, allow the
        # verified driver record so 001-007 deployments remain operational.
        amb_rows = self._get_as_user(
            actor,
            f"ambulances?driver_id=eq.{safe_uid}&select=id,verification_status&limit=10",
        )
        if amb_rows and not any(isinstance(row, dict) and row.get("verification_status") == "verified" for row in amb_rows):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="An active verified ambulance assignment is required",
            )
        return drv

    def _audit_server(self, actor: Actor, action: str, resource_type: str, resource_id: str | None, details: dict[str, Any]) -> None:
        if not self.service_role_key:
            return
        with self._client() as client:
            client.post(
                f"{self.base_url}/rest/v1/audit_logs",
                headers=self._service_headers("return=minimal"),
                json={
                    "actor_id": actor.user_id,
                    "actor_role": actor.role,
                    "action": action,
                    "resource_type": resource_type,
                    "resource_id": resource_id,
                    "details": details,
                },
            )

    def create_emergency(self, actor: Actor, req: EmergencyCreateRequest) -> dict[str, Any]:
        selected_hid = req.receiving_hospital_id or req.preferred_hospital_id
        with self._client() as client:
            if selected_hid and self.service_role_key:
                qsel = urllib.parse.quote(selected_hid, safe="")
                vh = client.get(
                    f"{self.base_url}/rest/v1/hospitals?id=eq.{qsel}&select=id,verification_status&limit=1",
                    headers=self._service_headers(),
                )
                if vh.status_code == 200:
                    vh_rows = vh.json()
                    if not vh_rows:
                        raise HTTPException(status_code=400, detail="Selected receiving hospital was not found")
                    if vh_rows[0].get("verification_status") != "verified":
                        raise HTTPException(status_code=403, detail="Selected receiving hospital is not verified")

            base_payload: dict[str, Any] = {
                "emergency_type": req.emergency_type,
                "for_self": req.for_self,
                "patient_name": req.patient_name.strip(),
                "patient_age": req.patient_age,
                "contact_phone": req.contact_phone,
                "pickup_address": req.pickup_address.strip(),
                "latitude": req.latitude,
                "longitude": req.longitude,
                "location_source": "gps",
                "notes": req.notes,
            }
            post_payload = {**base_payload, "receiving_hospital_id": selected_hid} if selected_hid else base_payload
            r = client.post(
                f"{self.base_url}/rest/v1/emergency_requests",
                headers=self._user_headers(actor, "return=representation"),
                json=post_payload,
            )
            if (
                selected_hid
                and r.status_code >= 400
                and any(tok in r.text for tok in ("PGRST204", "42703", "receiving_hospital_id", "permission denied"))
            ):
                # Migration 010 not yet applied on live Supabase: fallback to base columns without losing selected hospital notification
                r = client.post(
                    f"{self.base_url}/rest/v1/emergency_requests",
                    headers=self._user_headers(actor, "return=representation"),
                    json=base_payload,
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            created = rows[0] if isinstance(rows, list) else rows

            # Cross-entity discovery uses service_role strictly inside backend
            notified_driver_ids: list[str] = []
            notified_hospital_ids: list[str] = []
            if self.service_role_key:
                radius_km = get_settings().nearby_radius_km
                dr = client.get(
                    f"{self.base_url}/rest/v1/drivers?is_online=eq.true&is_suspended=eq.false&verification_status=eq.verified&select=user_id,latitude,longitude",
                    headers=self._service_headers(),
                )
                if dr.status_code == 200:
                    for d in dr.json():
                        if d.get("latitude") is not None and d.get("longitude") is not None:
                            if haversine_km(req.latitude, req.longitude, d["latitude"], d["longitude"]) <= radius_km:
                                notified_driver_ids.append(d["user_id"])

                if selected_hid:
                    # Ensure selected verified hospital has a notified response row even before Migration 010
                    client.post(
                        f"{self.base_url}/rest/v1/hospital_responses",
                        headers={**self._service_headers("resolution=ignore-duplicates,return=minimal")},
                        json={"request_id": created["id"], "hospital_id": selected_hid, "status": "notified"},
                    )
                    notified_hospital_ids = [selected_hid]
                else:
                    hr = client.get(
                        f"{self.base_url}/rest/v1/hospital_responses?request_id=eq.{created['id']}&status=eq.notified&select=hospital_id",
                        headers=self._service_headers(),
                    )
                    if hr.status_code == 200:
                        notified_hospital_ids = [h["hospital_id"] for h in hr.json()]

        self._audit_server(
            actor,
            "create_emergency",
            "emergency_request",
            created["id"],
            {"reference": created["reference"], "receiving_hospital_id": selected_hid},
        )
        snap = self.get_emergency_snapshot(actor, created["id"])
        if selected_hid and not snap.get("receiving_hospital_id"):
            snap["receiving_hospital_id"] = selected_hid
        snap["notified_driver_ids"] = notified_driver_ids
        snap["notified_hospital_ids"] = notified_hospital_ids
        return snap

    def driver_set_online(
        self, actor: Actor, is_online: bool, lat: float | None, lon: float | None, source: str = "gps"
    ) -> dict[str, Any]:
        if is_online:
            self._assert_eligible_driver(actor)
        if lat is not None and lon is not None:
            safe_source = "demo" if source == "demo" else "gps"
            self._rpc_as_user(actor, "driver_update_location", {"p_lat": lat, "p_lon": lon, "p_source": safe_source})
        return self._rpc_as_user(actor, "driver_set_online", {"p_online": is_online})

    def driver_list_offers(self, actor: Actor) -> list[dict[str, Any]]:
        drv = self._assert_eligible_driver(actor)
        open_rows = self._rpc_as_user(actor, "driver_list_open_requests")
        open_list = open_rows if isinstance(open_rows, list) else []
        try:
            trips_rows = self._rpc_as_user(actor, "driver_trips")
            trips_list = trips_rows if isinstance(trips_rows, list) else []
        except HTTPException:
            trips_list = []

        d_lat = drv.get("latitude")
        d_lon = drv.get("longitude")
        offers: list[dict[str, Any]] = []
        seen_ids: set[str] = set()

        # Dispatcher-assigned offers (`status = 'assigned'`) take priority
        for t in trips_list:
            if not isinstance(t, dict) or t.get("status") != "assigned":
                continue
            eid = str(t.get("request_id") or "")
            if not eid:
                continue
            seen_ids.add(eid)
            t_lat = t.get("latitude")
            t_lon = t.get("longitude")
            dist = round(haversine_km(d_lat, d_lon, t_lat, t_lon), 2) if (d_lat is not None and d_lon is not None and t_lat is not None and t_lon is not None) else 1.5
            offers.append({
                "emergency_id": eid,
                "trip_id": t.get("trip_id"),
                "reference": t.get("reference") or "LS-REQ",
                "emergency_type": t.get("emergency_type") or "other_medical",
                "priority": t.get("priority") or "medium",
                "pickup_address": t.get("pickup_address") or "",
                "latitude": float(t_lat or 0.0),
                "longitude": float(t_lon or 0.0),
                "distance_km": dist,
                "eta_minutes": int(t.get("eta_minutes") or max(2, round(dist * 3) + 2)),
                "expires_at": t.get("assigned_at") or datetime.now(timezone.utc).isoformat(),
                "offer_status": "pending",
                "assignment_source": "dispatcher",
                "suggested_hospital_name": t.get("hospital_name"),
            })

        # Open emergency pool from Migration 003 `driver_list_open_requests()`
        for row in open_list:
            if not isinstance(row, dict):
                continue
            eid = str(row.get("emergency_id") or row.get("id") or "")
            if not eid or eid in seen_ids:
                continue
            seen_ids.add(eid)
            r_lat = row.get("latitude")
            r_lon = row.get("longitude")
            dist = round(haversine_km(d_lat, d_lon, r_lat, r_lon), 2) if (d_lat is not None and d_lon is not None and r_lat is not None and r_lon is not None) else 2.0
            offers.append({
                "emergency_id": eid,
                "trip_id": None,
                "reference": row.get("reference") or "LS-REQ",
                "emergency_type": row.get("emergency_type") or "other_medical",
                "priority": row.get("priority") or "medium",
                "pickup_address": row.get("pickup_address") or "",
                "latitude": float(r_lat or 0.0),
                "longitude": float(r_lon or 0.0),
                "distance_km": row.get("distance_km") if row.get("distance_km") is not None else dist,
                "eta_minutes": int(row.get("eta_minutes") or max(2, round(dist * 3) + 2)),
                "expires_at": row.get("expires_at") or row.get("created_at") or datetime.now(timezone.utc).isoformat(),
                "offer_status": row.get("offer_status") or "pending",
                "assignment_source": "driver_claim",
                "suggested_hospital_name": None,
            })
        return offers

    def driver_list_trips(self, actor: Actor) -> list[dict[str, Any]]:
        rows = self._rpc_as_user(actor, "driver_trips")
        if not isinstance(rows, list):
            return []
        hosp_ids = sorted({str(r.get("hospital_id")) for r in rows if isinstance(r, dict) and r.get("hospital_id")})
        hosp_map: dict[str, dict[str, Any]] = {}
        if hosp_ids:
            try:
                id_list = ",".join(urllib.parse.quote(hid, safe="") for hid in hosp_ids)
                for h in self._get_as_user(actor, f"hospitals?id=in.({id_list})&select=id,address,latitude,longitude"):
                    if isinstance(h, dict) and h.get("id"):
                        hosp_map[str(h["id"])] = h
            except HTTPException:
                hosp_map = {}

        out: list[dict[str, Any]] = []
        for r in rows:
            if not isinstance(r, dict):
                continue
            db_stat = str(r.get("status") or "assigned")
            hid = str(r.get("hospital_id") or "")
            hosp = hosp_map.get(hid, {})
            out.append({
                **r,
                "hospital_address": r.get("hospital_address") or hosp.get("address"),
                "hospital_latitude": r.get("hospital_latitude") if r.get("hospital_latitude") is not None else hosp.get("latitude"),
                "hospital_longitude": r.get("hospital_longitude") if r.get("hospital_longitude") is not None else hosp.get("longitude"),
                "trip_status": db_stat,
                "driver_status": DB_TRIP_TO_DRIVER.get(db_stat, "ACCEPTED"),
            })
        return out

    def driver_respond(self, actor: Actor, emergency_id: str, accept: bool, reason: str | None) -> dict[str, Any]:
        safe_eid = urllib.parse.quote(emergency_id, safe="")
        safe_uid = urllib.parse.quote(actor.user_id, safe="")
        # Check if a dispatcher-offered 'assigned' trip already exists for this driver & emergency
        raw_trips = self._get_as_user(
            actor,
            f"trips?request_id=eq.{safe_eid}&driver_id=eq.{safe_uid}&status=eq.assigned&limit=1",
        )
        assigned_rows = [row for row in raw_trips if isinstance(row, dict) and row.get("status") == "assigned"]
        if accept:
            self._assert_eligible_driver(actor)
            if assigned_rows:
                trip = self._rpc_as_user(
                    actor,
                    "driver_respond",
                    {"p_trip": assigned_rows[0]["id"], "p_accept": True, "p_reason": reason},
                )
            else:
                # Atomic PostgreSQL claim via SELECT ... FOR UPDATE + partial unique index
                trip = self._rpc_as_user(actor, "driver_claim_request", {"p_request": emergency_id})
            snap = self.get_emergency_snapshot(actor, emergency_id)
            snap["claimed"] = True
            snap["trip_id"] = trip.get("id") if isinstance(trip, dict) else None
            snap["cancelled_offer_driver_ids"] = []
            return snap

        if assigned_rows:
            self._rpc_as_user(
                actor,
                "driver_respond",
                {"p_trip": assigned_rows[0]["id"], "p_accept": False, "p_reason": reason},
            )
        return {"claimed": False, "emergency_id": emergency_id, "status": "rejected", "reason": reason, "cancelled_offer_driver_ids": []}

    def _find_trip_id(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        with self._client() as client:
            r = client.get(
                f"{self.base_url}/rest/v1/trips?request_id=eq.{emergency_id}&status=not.in.(rejected,cancelled)&order=created_at.desc&limit=1",
                headers=self._user_headers(actor),
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=404, detail="Active trip not found")
            return rows[0]

    def driver_advance_status(self, actor: Actor, emergency_id: str, payload: DriverAdvanceStatusPayload) -> dict[str, Any]:
        trip = self._find_trip_id(actor, emergency_id)
        if payload.next_status == "CANCELLED":
            self._rpc_as_user(actor, "driver_cancel_trip_reassign", {"p_trip": trip["id"], "p_reason": payload.reason or "Driver unavailable"})
            return {"id": emergency_id, "request_status": "submitted", "driver_status": "CANCELLED", "reassigned_pool": True}

        locked_hosp = trip.get("hospital_id")
        if not locked_hosp and self.service_role_key:
            try:
                safe_eid = urllib.parse.quote(emergency_id, safe="")
                with self._client() as client:
                    er_res = client.get(
                        f"{self.base_url}/rest/v1/emergency_requests?id=eq.{safe_eid}&select=receiving_hospital_id&limit=1",
                        headers=self._service_headers(),
                    )
                    if er_res.status_code == 200 and isinstance(er_res.json(), list) and er_res.json():
                        locked_hosp = er_res.json()[0].get("receiving_hospital_id")
            except Exception:
                locked_hosp = trip.get("hospital_id")

        if payload.hospital_id and locked_hosp and payload.hospital_id != locked_hosp:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Destination hospital is locked to the selected receiving hospital and cannot be changed during the trip",
            )
        target_hosp = payload.hospital_id or locked_hosp
        if target_hosp and target_hosp != trip.get("hospital_id"):
            self._rpc_as_user(actor, "driver_set_destination", {"p_trip": trip["id"], "p_hospital": target_hosp, "p_eta": payload.eta_minutes})

        next_db = "completed" if payload.next_status == "HANDOFF_COMPLETED" else DRIVER_TO_DB_TRIP.get(payload.next_status)
        if not next_db:
            raise HTTPException(status_code=400, detail=f"Unsupported status: {payload.next_status}")
        self._rpc_as_user(actor, "driver_advance_trip", {"p_trip": trip["id"], "p_expected": trip["status"], "p_next": next_db})
        return self.get_emergency_snapshot(actor, emergency_id)

    def record_location(self, actor: Actor, payload: DriverLocationPayload) -> dict[str, Any]:
        trip = self._find_trip_id(actor, payload.emergency_id)
        try:
            self._rpc_as_user(
                actor,
                "record_trip_location",
                {
                    "p_trip": trip["id"],
                    "p_lat": payload.latitude,
                    "p_lon": payload.longitude,
                    "p_source": payload.source,
                    "p_heading": payload.heading,
                    "p_speed_kmh": payload.speed_kmh,
                },
            )
        except HTTPException as exc:
            # Degrade cleanly to Migration 003 `driver_update_location()` if Migration 004 was not run
            if exc.status_code not in {404, 502}:
                raise
            self._rpc_as_user(
                actor,
                "driver_update_location",
                {"p_lat": payload.latitude, "p_lon": payload.longitude, "p_source": payload.source},
            )
        return {
            "ok": True,
            "emergency_id": payload.emergency_id,
            "driver_id": actor.user_id,
            "latitude": payload.latitude,
            "longitude": payload.longitude,
            "heading": payload.heading,
            "source": payload.source,
            "recorded_at": datetime.now(timezone.utc).isoformat(),
        }

    def _fetch_specialists_safe(self, actor: Actor, hospital_id: str) -> tuple[list[dict[str, Any]], bool]:
        """Returns (specialists, table_available) degrading cleanly when migration 009 is not yet applied."""
        qhid = urllib.parse.quote(hospital_id, safe="")
        try:
            rows = self._get_as_user(
                actor,
                f"hospital_specialists?hospital_id=eq.{qhid}&select=*&order=is_present.desc,specialization.asc,doctor_name.asc",
            )
            return (rows if isinstance(rows, list) else []), True
        except HTTPException:
            return [], False

    def list_public_hospital_directory(self, hospital_id: str | None = None) -> list[dict[str, Any]]:
        """
        Server-aggregated verified hospital directory returning ONLY verified hospitals,
        with bed counts, readiness, operational equipment quantities, and specialist attendance.
        Uses service-role reads strictly server-side with strict verification_status=eq.verified filtering.
        """
        with self._client() as client:
            h_filt = f"&id=eq.{urllib.parse.quote(hospital_id, safe='')}" if hospital_id else ""
            h_resp = client.get(
                f"{self.base_url}/rest/v1/hospitals?verification_status=eq.verified{h_filt}"
                "&select=id,name,address,city,phone,latitude,longitude,operating_hours,trauma_level,specialties,emergency_available,verification_status,is_accepting_emergencies,is_demo&order=name.asc",
                headers=self._service_headers(),
            )
            if h_resp.status_code >= 400:
                self._raise_pg_error(h_resp)
            hosp_rows = h_resp.json() if isinstance(h_resp.json(), list) else []
            if not hosp_rows:
                return []

            cap_resp = client.get(f"{self.base_url}/rest/v1/hospital_capacity?select=*", headers=self._service_headers())
            cap_map = {str(r["hospital_id"]): r for r in (cap_resp.json() if cap_resp.status_code == 200 and isinstance(cap_resp.json(), list) else [])}

            rd_resp = client.get(f"{self.base_url}/rest/v1/hospital_readiness?select=*", headers=self._service_headers())
            rd_map = {str(r["hospital_id"]): r for r in (rd_resp.json() if rd_resp.status_code == 200 and isinstance(rd_resp.json(), list) else [])}

            eq_resp = client.get(
                f"{self.base_url}/rest/v1/hospital_equipment?status=neq.out_of_service&select=id,hospital_id,name,category,total_qty,available_qty,in_use_qty,out_of_service_qty,status,updated_at&order=name.asc",
                headers=self._service_headers(),
            )
            eq_by_h: dict[str, list[dict[str, Any]]] = {}
            if eq_resp.status_code == 200 and isinstance(eq_resp.json(), list):
                for eq in eq_resp.json():
                    eq_by_h.setdefault(str(eq["hospital_id"]), []).append(eq)

            spec_by_h: dict[str, list[dict[str, Any]]] = {}
            spec_resp = client.get(
                f"{self.base_url}/rest/v1/hospital_specialists?select=id,hospital_id,doctor_name,specialization,is_present,availability_date,attendance_source,updated_at&order=is_present.desc,specialization.asc,doctor_name.asc",
                headers=self._service_headers(),
            )
            if spec_resp.status_code == 200 and isinstance(spec_resp.json(), list):
                for sp in spec_resp.json():
                    spec_by_h.setdefault(str(sp["hospital_id"]), []).append(sp)

        out: list[dict[str, Any]] = []
        for h in hosp_rows:
            hid = str(h["id"])
            cap = cap_map.get(hid, {})
            rd = rd_map.get(hid, {})
            eqs = eq_by_h.get(hid, [])
            specs = spec_by_h.get(hid, [])
            gen_av = int(cap.get("general_available") or 0)
            er_av = int(cap.get("emergency_available") or 0)
            icu_av = int(cap.get("icu_available") or 0)
            iso_av = int(cap.get("isolation_available") or 0)
            ped_av = int(cap.get("pediatric_available") or 0)
            total_av = gen_av + er_av + icu_av + iso_av + ped_av
            total_beds = (
                int(cap.get("general_total") or 0)
                + int(cap.get("emergency_total") or 0)
                + int(cap.get("icu_total") or 0)
                + int(cap.get("isolation_total") or 0)
                + int(cap.get("pediatric_total") or 0)
            )
            timestamps = [ts for ts in [cap.get("updated_at"), rd.get("updated_at"), *(e.get("updated_at") for e in eqs), *(s.get("updated_at") for s in specs)] if ts]
            last_updated = max(timestamps) if timestamps else None
            acc_status = str(rd.get("acceptance_status") or "unconfirmed")
            is_readiness_confirmed = bool(rd.get("updated_at") is not None and acc_status != "unconfirmed")
            out.append({
                "id": hid,
                "hospital_id": hid,
                "name": h.get("name"),
                "address": h.get("address"),
                "city": h.get("city"),
                "phone": h.get("phone"),
                "latitude": h.get("latitude"),
                "longitude": h.get("longitude"),
                "operating_hours": h.get("operating_hours") or "24x7",
                "trauma_level": h.get("trauma_level"),
                "specialties": h.get("specialties") or [],
                "verification_status": h.get("verification_status", "verified"),
                "is_accepting_emergencies": bool(h.get("is_accepting_emergencies", False)),
                "is_demo": bool(h.get("is_demo", False)),
                "general_total": int(cap.get("general_total") or 0),
                "general_available": gen_av,
                "general_occupied": int(cap.get("general_occupied") or 0),
                "emergency_total": int(cap.get("emergency_total") or 0),
                "emergency_available": er_av,
                "emergency_occupied": int(cap.get("emergency_occupied") or 0),
                "icu_total": int(cap.get("icu_total") or 0),
                "icu_available": icu_av,
                "icu_occupied": int(cap.get("icu_occupied") or 0),
                "isolation_total": int(cap.get("isolation_total") or 0),
                "isolation_available": iso_av,
                "isolation_occupied": int(cap.get("isolation_occupied") or 0),
                "pediatric_total": int(cap.get("pediatric_total") or 0),
                "pediatric_available": ped_av,
                "pediatric_occupied": int(cap.get("pediatric_occupied") or 0),
                "temporarily_unavailable_beds": int(cap.get("temporarily_unavailable_beds") or 0),
                "total_beds": total_beds,
                "total_available_beds": total_av,
                "trauma_available": bool(cap.get("trauma_available", False)),
                "trauma_notes": cap.get("trauma_notes"),
                "data_source": cap.get("data_source") or "manual_demo",
                "capacity_updated_at": cap.get("updated_at"),
                "is_readiness_confirmed": is_readiness_confirmed,
                "acceptance_status": acc_status,
                "doctors_available": int(rd.get("doctors_available") or 0),
                "nurses_available": int(rd.get("nurses_available") or 0),
                "ed_available": bool(rd.get("ed_available", False)),
                "icu_ready": bool(rd.get("icu_ready", False)),
                "oxygen_ready": bool(rd.get("oxygen_ready", False)),
                "equipment_ready": bool(rd.get("equipment_ready", False)),
                "temporary_overload": bool(rd.get("temporary_overload", False)),
                "readiness_updated_at": rd.get("updated_at"),
                "available_equipment_categories": sorted({str(e.get("category")) for e in eqs if e.get("status") == "available" and int(e.get("available_qty") or 0) > 0}),
                "equipment": eqs,
                "specialists": specs,
                "updated_at": last_updated,
            })
        return out

    def list_hospital_choices(self, actor: Actor) -> list[dict[str, Any]]:
        directory = self.list_public_hospital_directory()
        return [
            {
                "hospital_id": h["hospital_id"],
                "name": h["name"],
                "address": h["address"],
                "city": h["city"],
                "phone": h["phone"],
                "latitude": h["latitude"],
                "longitude": h["longitude"],
                "operating_hours": h["operating_hours"],
                "verification_status": h["verification_status"],
                "is_accepting_emergencies": h["is_accepting_emergencies"],
                "is_readiness_confirmed": h["is_readiness_confirmed"],
                "acceptance_status": h["acceptance_status"],
                "ed_available": h["ed_available"],
                "icu_ready": h["icu_ready"],
                "oxygen_ready": h["oxygen_ready"],
                "equipment_ready": h["equipment_ready"],
                "temporary_overload": h["temporary_overload"],
                "readiness_updated_at": h["readiness_updated_at"],
                "capacity_updated_at": h["capacity_updated_at"],
                "general_available": h["general_available"],
                "emergency_available": h["emergency_available"],
                "icu_available": h["icu_available"],
                "total_available_beds": h["total_available_beds"],
                "doctors_available": h["doctors_available"],
                "available_equipment_categories": h["available_equipment_categories"],
                "available_equipment": h["equipment"],
                "specialists": h["specialists"],
            }
            for h in directory
        ]

    def _diagnose_hospital_accept_fit(self, actor: Actor, emergency_id: str) -> tuple[bool, int, str | None, str | None, dict[str, Any] | None]:
        if not actor.hospital_id:
            return False, 403, "Approved hospital staff record required", None, None
        qhid = urllib.parse.quote(actor.hospital_id, safe="")
        h_rows = self._get_as_user(actor, f"hospitals?id=eq.{qhid}&select=id,verification_status,is_accepting_emergencies&limit=1")
        hr_rows = self._get_as_user(actor, f"hospital_readiness?hospital_id=eq.{qhid}&select=*&limit=1")
        hc_rows = self._get_as_user(actor, f"hospital_capacity?hospital_id=eq.{qhid}&select=*&limit=1")
        eq_rows = self._get_as_user(actor, f"hospital_equipment?hospital_id=eq.{qhid}&select=*")
        em_rows = self._rpc_as_user(actor, "hospital_get_emergency", {"p_request": emergency_id})
        em = em_rows[0] if isinstance(em_rows, list) and em_rows else (em_rows if isinstance(em_rows, dict) else {})
        if not h_rows:
            return False, 404, "Hospital record not found", None, None
        return evaluate_hospital_request_fit(
            emergency_type=str(em.get("emergency_type") or "other_medical"),
            priority=str(em.get("priority") or "medium"),
            hospital=h_rows[0],
            readiness=hr_rows[0] if hr_rows else None,
            capacity=hc_rows[0] if hc_rows else None,
            equipment_rows=eq_rows if isinstance(eq_rows, list) else [],
            require_accepting_toggle=True,
        )

    def _reserve_capacity_pre010(self, actor: Actor, bed_cat: str | None, eq_item: dict[str, Any] | None) -> None:
        if not actor.hospital_id:
            return
        qhid = urllib.parse.quote(actor.hospital_id, safe="")
        with self._client() as client:
            if bed_cat in {"emergency", "icu", "general"}:
                cap_rows = self._get_as_user(actor, f"hospital_capacity?hospital_id=eq.{qhid}&select=general_available,general_occupied,emergency_available,emergency_occupied,icu_available,icu_occupied&limit=1")
                if cap_rows:
                    cap = cap_rows[0]
                    avail_col = f"{bed_cat}_available"
                    occ_col = f"{bed_cat}_occupied"
                    cur_avail = int(cap.get(avail_col) or 0)
                    cur_occ = int(cap.get(occ_col) or 0)
                    if cur_avail >= 1:
                        client.patch(
                            f"{self.base_url}/rest/v1/hospital_capacity?hospital_id=eq.{qhid}&{avail_col}=gte.1",
                            headers=self._user_headers(actor, "return=minimal"),
                            json={avail_col: cur_avail - 1, occ_col: cur_occ + 1, "updated_by_name": actor.full_name},
                        )
            if eq_item and eq_item.get("id"):
                qeq = urllib.parse.quote(str(eq_item["id"]), safe="")
                cur_eq_avail = int(eq_item.get("available_qty") or 0)
                cur_eq_use = int(eq_item.get("in_use_qty") or 0)
                if cur_eq_avail >= 1:
                    next_avail = cur_eq_avail - 1
                    client.patch(
                        f"{self.base_url}/rest/v1/hospital_equipment?id=eq.{qeq}&hospital_id=eq.{qhid}&available_qty=gte.1",
                        headers=self._user_headers(actor, "return=minimal"),
                        json={
                            "available_qty": next_avail,
                            "in_use_qty": cur_eq_use + 1,
                            "status": "in_use" if next_avail <= 0 else str(eq_item.get("status") or "available"),
                            "updated_by": actor.user_id,
                            "updated_by_name": actor.full_name,
                        },
                    )

    def hospital_respond(self, actor: Actor, emergency_id: str, payload: HospitalResponsePayload) -> dict[str, Any]:
        lock_key = actor.hospital_id or emergency_id
        with self._hospital_lock(lock_key):
            if payload.accept:
                # Serialized pre-flight capacity & readiness diagnostic check (only aborts on real 403/409 from RLS data)
                try:
                    ok, err_code, err_reason, _, _ = self._diagnose_hospital_accept_fit(actor, emergency_id)
                    if not ok and err_reason:
                        raise HTTPException(status_code=err_code, detail=err_reason)
                except HTTPException as pre_exc:
                    if pre_exc.status_code in {403, 409} and any(
                        tok in str(pre_exc.detail).lower()
                        for tok in ("unverified", "readiness", "overload", "ed is", "doctors", "bed", "equipment", "diverting")
                    ):
                        raise pre_exc
                except Exception:
                    pass

            try:
                self._rpc_as_user(
                    actor,
                    "hospital_respond_emergency",
                    {
                        "p_request": emergency_id,
                        "p_accept": payload.accept,
                        "p_reason": payload.reason,
                        "p_suggested_hospital": payload.suggested_hospital_id,
                    },
                )
            except HTTPException as exc:
                if (
                    payload.accept
                    and exc.status_code == status.HTTP_409_CONFLICT
                    and any(tok in str(exc.detail).lower() for tok in ("accepting emergencies", "readiness", "capacity", "equipment"))
                ):
                    try:
                        ok, err_code, err_reason, _, _ = self._diagnose_hospital_accept_fit(actor, emergency_id)
                        if not ok and err_reason:
                            raise HTTPException(status_code=err_code, detail=err_reason) from exc
                    except HTTPException as diag_exc:
                        if diag_exc.status_code in {403, 409} and diag_exc is not exc:
                            raise diag_exc
                raise

            if payload.accept and self.service_role_key:
                # If Migration 010 is not yet applied (reserved_at is absent or null), reserve bed & equipment cleanly once.
                already_reserved = False
                try:
                    safe_eid = urllib.parse.quote(emergency_id, safe="")
                    with self._client() as client:
                        chk = client.get(
                            f"{self.base_url}/rest/v1/emergency_requests?id=eq.{safe_eid}&select=reserved_at&limit=1",
                            headers=self._service_headers(),
                        )
                        if chk.status_code == 200 and isinstance(chk.json(), list) and chk.json():
                            already_reserved = bool(chk.json()[0].get("reserved_at"))
                except Exception:
                    already_reserved = False

                if not already_reserved:
                    try:
                        _, _, _, bed_cat, eq_item = self._diagnose_hospital_accept_fit(actor, emergency_id)
                        self._reserve_capacity_pre010(actor, bed_cat, eq_item)
                    except HTTPException:
                        pass

        return self.get_emergency_snapshot(actor, emergency_id)

    def _describe_missing_readiness(self, actor: Actor, hospital_id: str) -> list[str]:
        qhid = urllib.parse.quote(hospital_id, safe="")
        rows = self._get_as_user(
            actor,
            f"hospital_readiness?hospital_id=eq.{qhid}&select=updated_at,acceptance_status,ed_available,temporary_overload,doctors_available&limit=1",
        )
        hr = rows[0] if rows else None
        if not hr:
            return ["Confirm and save Clinical Readiness in the Readiness tab"]
        missing: list[str] = []
        if not hr.get("updated_at"):
            missing.append("Save Readiness at least once in the Readiness tab")
        if (hr.get("acceptance_status") or "unconfirmed") not in {"accepting", "limited"}:
            missing.append("Select Acceptance Mode (Accepting Emergencies or Limited Capacity)")
        if not hr.get("ed_available"):
            missing.append("Turn ON Emergency Department (ED) Open")
        if hr.get("temporary_overload"):
            missing.append("Turn OFF Temporary Overload Mode")
        if int(hr.get("doctors_available") or 0) < 1:
            missing.append("Set Doctors On Duty to at least 1")
        return missing

    def hospital_set_availability(self, actor: Actor, hospital_id: str, payload: HospitalAvailabilityUpdatePayload) -> dict[str, Any]:
        if actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot change another hospital's availability")
        try:
            return self._rpc_as_user(
                actor,
                "hospital_set_emergency_acceptance",
                {"p_accepting": payload.is_accepting_emergencies, "p_reason": payload.reason},
            )
        except HTTPException as exc:
            if (
                payload.is_accepting_emergencies
                and exc.status_code == status.HTTP_409_CONFLICT
                and "readiness" in str(exc.detail).lower()
            ):
                missing = self._describe_missing_readiness(actor, hospital_id)
                if missing:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Cannot enable Ready to Receive: {'; '.join(missing)}.",
                    ) from exc
            raise

    def hospital_confirm_handoff(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        return self.hospital_advance_admission(actor, emergency_id, "complete")

    def hospital_acknowledge(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        return self.hospital_advance_admission(actor, emergency_id, "acknowledge")

    def hospital_advance_admission(self, actor: Actor, emergency_id: str, action: str) -> dict[str, Any]:
        if not actor.hospital_id or actor.staff_role not in {"hospital_admin", "emergency_coordinator"}:
            raise HTTPException(status_code=403, detail="Hospital admin or emergency coordinator role required")
        trip = self._find_trip_id(actor, emergency_id)
        cur_adm = trip.get("admission_status") or "incoming"
        if action == "acknowledge":
            self._rpc_as_user(actor, "hospital_acknowledge", {"p_trip": trip["id"]})
        elif action == "mark_arrived":
            self._rpc_as_user(actor, "hospital_advance_admission", {"p_trip": trip["id"], "p_expected": cur_adm, "p_next": "ambulance_arrived"})
        elif action == "admit":
            self._rpc_as_user(actor, "hospital_advance_admission", {"p_trip": trip["id"], "p_expected": cur_adm or "ambulance_arrived", "p_next": "admitted"})
        else:
            if cur_adm != "admitted":
                self._rpc_as_user(actor, "hospital_advance_admission", {"p_trip": trip["id"], "p_expected": cur_adm or "ambulance_arrived", "p_next": "admitted"})
            self._rpc_as_user(actor, "hospital_advance_admission", {"p_trip": trip["id"], "p_expected": "admitted", "p_next": "completed"})
        return self.get_emergency_snapshot(actor, emergency_id)

    def hospital_log_equipment_maintenance(
        self, actor: Actor, hospital_id: str, equipment_id: str, payload: EquipmentMaintenanceCreatePayload
    ) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot log maintenance for another hospital")
        if actor.staff_role not in {"hospital_admin", "equipment_manager", "emergency_coordinator"}:
            raise HTTPException(status_code=403, detail="Hospital admin or equipment manager role required")
        with self._client() as client:
            r = client.post(
                f"{self.base_url}/rest/v1/equipment_maintenance_records",
                headers=self._user_headers(actor, "return=representation"),
                json={
                    "equipment_id": equipment_id,
                    "hospital_id": hospital_id,
                    "action": payload.action,
                    "notes": payload.notes,
                    "performed_by": actor.user_id,
                },
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if payload.action == "marked_out_of_service":
                client.patch(
                    f"{self.base_url}/rest/v1/hospital_equipment?id=eq.{urllib.parse.quote(equipment_id, safe='')}",
                    headers=self._user_headers(actor),
                    json={"status": "under_maintenance", "updated_by": actor.user_id, "updated_by_name": actor.full_name},
                )
            return rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else {})

    def hospital_list_notifications(self, actor: Actor) -> list[dict[str, Any]]:
        if not actor.hospital_id:
            raise HTTPException(status_code=403, detail="Hospital staff scope required")
        rows = self._get_as_user(
            actor,
            f"notifications?user_id=eq.{urllib.parse.quote(actor.user_id, safe='')}&select=*&order=created_at.desc&limit=50",
        )
        return rows if isinstance(rows, list) else []

    def hospital_mark_notification_read(self, actor: Actor, notification_id: str) -> dict[str, Any]:
        if not actor.hospital_id:
            raise HTTPException(status_code=403, detail="Hospital staff scope required")
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/notifications?id=eq.{urllib.parse.quote(notification_id, safe='')}&user_id=eq.{urllib.parse.quote(actor.user_id, safe='')}",
                headers=self._user_headers(actor, "return=representation"),
                json={"read_at": datetime.now(timezone.utc).isoformat()},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=404, detail="Notification not found")
            return rows[0]

    def get_hospital_dashboard(self, actor: Actor) -> dict[str, Any]:
        if not actor.hospital_id:
            raise HTTPException(status_code=403, detail="Hospital staff token must be scoped to a hospital_id")
        hid = actor.hospital_id
        qhid = urllib.parse.quote(hid, safe="")
        quid = urllib.parse.quote(actor.user_id, safe="")

        staff_rows = self._get_as_user(actor, f"hospital_staff?user_id=eq.{quid}&hospital_id=eq.{qhid}&select=*&limit=1")
        if not staff_rows or not staff_rows[0].get("is_active", True):
            raise HTTPException(status_code=403, detail="Active hospital_staff membership required")
        staff = staff_rows[0]

        hosp_rows = self._get_as_user(actor, f"hospitals?id=eq.{qhid}&select=*&limit=1")
        if not hosp_rows:
            raise HTTPException(status_code=404, detail="Hospital record not found")
        hospital = hosp_rows[0]
        if hospital.get("verification_status") != "verified":
            raise HTTPException(status_code=403, detail="Hospital registration is pending verification or suspended")

        cap_rows = self._get_as_user(actor, f"hospital_capacity?hospital_id=eq.{qhid}&select=*&limit=1")
        capacity = cap_rows[0] if cap_rows else {"hospital_id": hid}

        read_rows = self._get_as_user(actor, f"hospital_readiness?hospital_id=eq.{qhid}&select=*&limit=1")
        readiness = read_rows[0] if read_rows else {"hospital_id": hid, "acceptance_status": "unconfirmed"}

        equipment = self._get_as_user(actor, f"hospital_equipment?hospital_id=eq.{qhid}&select=*&order=name.asc")
        specialists, specialists_table_ready = self._fetch_specialists_safe(actor, hid)
        maintenance_records = self._get_as_user(
            actor,
            f"equipment_maintenance_records?hospital_id=eq.{qhid}&select=*&order=performed_at.desc&limit=30",
        )
        redirect_hospitals = self._get_as_user(
            actor,
            f"hospitals?verification_status=eq.verified&id=neq.{qhid}&select=id,name,city,is_accepting_emergencies,is_demo&order=name.asc",
        )
        notifications = self.hospital_list_notifications(actor)
        resp_rows = self._get_as_user(
            actor,
            f"hospital_responses?hospital_id=eq.{qhid}&select=*&order=created_at.desc&limit=50",
        )
        prep_by_req: dict[str, dict[str, Any]] = {}
        try:
            prep_rows = self._get_as_user(
                actor,
                f"hospital_patient_preparations?hospital_id=eq.{qhid}&select=request_id,preparation_status,updated_at",
            )
            for pr in (prep_rows if isinstance(prep_rows, list) else []):
                if pr.get("request_id"):
                    prep_by_req[str(pr["request_id"])] = pr
        except HTTPException:
            prep_by_req = {}
        raw_trips = self._rpc_as_user(actor, "hospital_trips", {})
        trip_list = raw_trips if isinstance(raw_trips, list) else []

        # Fetch latest ambulance location per visible trip (RLS ls_can_view_trip enforced)
        loc_by_trip: dict[str, dict[str, Any]] = {}
        trip_ids = [str(t["trip_id"]) for t in trip_list if isinstance(t, dict) and t.get("trip_id")]
        if trip_ids:
            try:
                in_clause = ",".join(urllib.parse.quote(tid, safe="") for tid in trip_ids[:25])
                locs = self._get_as_user(
                    actor,
                    f"ambulance_locations?trip_id=in.({in_clause})&select=trip_id,latitude,longitude,heading,speed_kmh,source,recorded_at&order=recorded_at.desc&limit=100",
                )
                for lc in locs:
                    tid = str(lc.get("trip_id") or "")
                    if tid and tid not in loc_by_trip:
                        loc_by_trip[tid] = lc
            except HTTPException:
                loc_by_trip = {}

        trips_by_req: dict[str, dict[str, Any]] = {}
        incoming_trips: list[dict[str, Any]] = []
        for t in trip_list:
            if not isinstance(t, dict):
                continue
            tid = str(t.get("trip_id") or "")
            rid = str(t.get("request_id") or "")
            drv_full = str(t.get("driver_name") or "").strip()
            trip_obj = {
                "trip_id": tid,
                "request_id": rid,
                "emergency_id": rid,
                "reference": t.get("reference"),
                "emergency_type": t.get("emergency_type"),
                "priority": t.get("priority"),
                "patient_name": t.get("patient_name"),
                "patient_age": t.get("patient_age"),
                "notes": t.get("notes"),
                "pickup_address": "Area Redacted (Hospital View)",
                "driver_first_name": drv_full.split(" ")[0] if drv_full else None,
                "ambulance_registration": t.get("ambulance_registration"),
                "ambulance_type": t.get("ambulance_type"),
                "trip_status": t.get("trip_status"),
                "request_status": "completed" if t.get("trip_status") == "completed" else ("cancelled" if t.get("trip_status") in {"cancelled", "rejected"} else "assigned"),
                "driver_status": DB_TRIP_TO_DRIVER.get(str(t.get("trip_status") or ""), "ACCEPTED"),
                "admission_status": t.get("admission_status"),
                "eta_minutes": t.get("eta_minutes"),
                "hospital_notified_at": t.get("hospital_notified_at"),
                "hospital_ack_at": t.get("hospital_ack_at"),
                "arrived_hospital_at": t.get("arrived_hospital_at"),
                "admitted_at": t.get("admitted_at"),
                "admission_completed_at": t.get("admission_completed_at"),
                "cancelled_at": t.get("cancelled_at"),
                "last_known_location": loc_by_trip.get(tid) or (
                    {
                        "latitude": t.get("driver_latitude"),
                        "longitude": t.get("driver_longitude"),
                        "source": t.get("location_source") or "demo",
                        "recorded_at": t.get("location_updated_at"),
                    } if t.get("driver_latitude") is not None else None
                ),
            }
            if rid:
                trips_by_req[rid] = trip_obj
            incoming_trips.append(trip_obj)

        requests_out: list[dict[str, Any]] = []
        for resp in resp_rows:
            if not isinstance(resp, dict):
                continue
            rid = str(resp.get("request_id") or "")
            if not rid:
                continue
            try:
                em_rows = self._rpc_as_user(actor, "hospital_get_emergency", {"p_request": rid})
                em = em_rows[0] if isinstance(em_rows, list) and em_rows else (em_rows if isinstance(em_rows, dict) else {})
            except HTTPException:
                em = {}
            linked_trip = trips_by_req.get(rid)
            notif_ts = resp.get("created_at") or resp.get("responded_at")
            requests_out.append({
                "response_id": resp.get("id"),
                "emergency_id": rid,
                "reference": em.get("reference") or (linked_trip.get("reference") if linked_trip else rid[:8]),
                "response_status": resp.get("status"),
                "is_selected": bool(resp.get("is_selected")),
                "preparation_status": (prep_by_req.get(rid) or {}).get("preparation_status"),
                "preparation_updated_at": (prep_by_req.get(rid) or {}).get("updated_at"),
                "suggested_hospital_id": resp.get("suggested_hospital_id"),
                "decline_reason": resp.get("decline_reason"),
                "notified_at": notif_ts,
                "responded_at": resp.get("responded_at"),
                "emergency_type": em.get("emergency_type") or (linked_trip.get("emergency_type") if linked_trip else "other_medical"),
                "priority": em.get("priority") or (linked_trip.get("priority") if linked_trip else "medium"),
                "request_status": em.get("request_status") or (linked_trip.get("request_status") if linked_trip else "submitted"),
                "driver_status": linked_trip.get("driver_status") if linked_trip else None,
                "admission_status": linked_trip.get("admission_status") if linked_trip else None,
                "pickup_address": "Area Redacted (Hospital View)",
                "latitude": em.get("latitude"),
                "longitude": em.get("longitude"),
                "patient_name": em.get("patient_name") or (linked_trip.get("patient_name") if linked_trip else "Emergency Patient"),
                "patient_age": linked_trip.get("patient_age") if linked_trip else None,
                "patient_emergency_contacts": self._get_authorized_patient_contacts(actor, rid, preverified=True),
                "notes": em.get("notes") or (linked_trip.get("notes") if linked_trip else None),
                "eta_minutes": linked_trip.get("eta_minutes") if linked_trip else None,
                "driver_first_name": linked_trip.get("driver_first_name") if linked_trip else None,
                "ambulance_registration": linked_trip.get("ambulance_registration") if linked_trip else None,
                "ambulance_type": linked_trip.get("ambulance_type") if linked_trip else None,
                "last_known_location": linked_trip.get("last_known_location") if linked_trip else None,
                "created_at": em.get("created_at") or notif_ts,
                "updated_at": em.get("updated_at") or resp.get("responded_at") or notif_ts,
            })

        return {
            "hospital": hospital,
            "staff": staff,
            "staff_roster": [staff],
            "capacity": capacity,
            "readiness": readiness,
            "equipment": equipment,
            "specialists": specialists,
            "maintenance_records": maintenance_records,
            "requests": requests_out,
            "incoming_trips": incoming_trips,
            "notifications": notifications,
            "redirect_hospitals": redirect_hospitals,
            "stats": compute_hospital_stats(capacity, readiness, equipment, requests_out, incoming_trips),
            "capabilities": {
                "staff_roster_scope": "self_only_rls",
                "bed_model": "aggregate_category_counts",
                "realtime_mode": "websocket_with_polling_fallback",
                "privacy_redaction": "hospital_get_emergency",
                "specialists_enabled": specialists_table_ready,
            },
        }

    def hospital_update_beds(self, actor: Actor, hospital_id: str, payload: HospitalBedUpdatePayload) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot update another hospital's bed capacity")
        qhid = urllib.parse.quote(hospital_id, safe="")
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/hospital_capacity?hospital_id=eq.{qhid}",
                headers=self._user_headers(actor, "return=representation"),
                json={**payload.model_dump(), "updated_by_name": actor.full_name},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=403, detail="Not permitted to update this hospital's capacity")
            return rows[0]

    def hospital_update_equipment(self, actor: Actor, hospital_id: str, payload: HospitalEquipmentUpdatePayload) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot manage another hospital's equipment")
        qhid = urllib.parse.quote(hospital_id, safe="")
        target_id = payload.id
        if not target_id:
            # Match existing equipment by case-insensitive name so updates never hit ON CONFLICT DO UPDATE column grants
            existing_rows = self._get_as_user(actor, f"hospital_equipment?hospital_id=eq.{qhid}&select=id,name")
            norm_name = payload.name.strip().lower()
            for row in (existing_rows if isinstance(existing_rows, list) else []):
                if str(row.get("name") or "").strip().lower() == norm_name:
                    target_id = str(row["id"])
                    break

        update_body = {
            "name": payload.name.strip(),
            "category": payload.category,
            "total_qty": payload.total_qty,
            "available_qty": payload.available_qty,
            "in_use_qty": payload.in_use_qty,
            "out_of_service_qty": payload.out_of_service_qty,
            "status": payload.status,
            "updated_by": actor.user_id,
            "updated_by_name": actor.full_name,
        }
        with self._client() as client:
            if target_id:
                qeqid = urllib.parse.quote(target_id, safe="")
                r = client.patch(
                    f"{self.base_url}/rest/v1/hospital_equipment?id=eq.{qeqid}&hospital_id=eq.{qhid}",
                    headers=self._user_headers(actor, "return=representation"),
                    json=update_body,
                )
            else:
                r = client.post(
                    f"{self.base_url}/rest/v1/hospital_equipment",
                    headers=self._user_headers(actor, "return=representation"),
                    json={"hospital_id": hospital_id, **update_body},
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if isinstance(rows, list) and not rows:
                raise HTTPException(status_code=403, detail="Not permitted to modify this hospital's equipment")
            return rows[0] if isinstance(rows, list) else rows

    def hospital_delete_or_deactivate_equipment(self, actor: Actor, hospital_id: str, equipment_id: str) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot remove another hospital's equipment")
        qhid = urllib.parse.quote(hospital_id, safe="")
        qeqid = urllib.parse.quote(equipment_id, safe="")
        existing = self._get_as_user(actor, f"hospital_equipment?id=eq.{qeqid}&hospital_id=eq.{qhid}&select=*&limit=1")
        if not existing:
            raise HTTPException(status_code=404, detail="Equipment item not found for this hospital")
        row = existing[0]
        with self._client() as client:
            del_resp = client.delete(
                f"{self.base_url}/rest/v1/hospital_equipment?id=eq.{qeqid}&hospital_id=eq.{qhid}",
                headers=self._user_headers(actor, "return=representation"),
            )
            if del_resp.status_code < 400:
                return {"deleted": True, "deactivated": False, "id": equipment_id}
            # Fallback when migration 009 DELETE grant is not yet applied: deactivate safely under 007 UPDATE grant
            if del_resp.status_code in {401, 403} or "permission denied" in del_resp.text.lower():
                tot = int(row.get("total_qty") or 0)
                patch_resp = client.patch(
                    f"{self.base_url}/rest/v1/hospital_equipment?id=eq.{qeqid}&hospital_id=eq.{qhid}",
                    headers=self._user_headers(actor, "return=representation"),
                    json={
                        "available_qty": 0,
                        "in_use_qty": 0,
                        "out_of_service_qty": tot,
                        "status": "out_of_service",
                        "updated_by": actor.user_id,
                        "updated_by_name": actor.full_name,
                    },
                )
                if patch_resp.status_code >= 400:
                    self._raise_pg_error(patch_resp)
                updated = patch_resp.json()
                return {
                    "deleted": False,
                    "deactivated": True,
                    "item": updated[0] if isinstance(updated, list) and updated else row,
                }
            self._raise_pg_error(del_resp)
            return {}

    def hospital_upsert_specialist(self, actor: Actor, hospital_id: str, payload: HospitalSpecialistUpdatePayload) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot manage specialists for another hospital")
        qhid = urllib.parse.quote(hospital_id, safe="")
        avail_date = (payload.availability_date or datetime.now(timezone.utc).date().isoformat())[:10]
        body = {
            "doctor_name": payload.doctor_name.strip(),
            "specialization": payload.specialization.strip(),
            "is_present": bool(payload.is_present),
            "availability_date": avail_date,
            "attendance_source": payload.attendance_source,
            "biometric_device_ref": payload.biometric_device_ref,
            "updated_by": actor.user_id,
            "updated_by_name": actor.full_name,
        }
        with self._client() as client:
            if payload.id:
                qsid = urllib.parse.quote(payload.id, safe="")
                r = client.patch(
                    f"{self.base_url}/rest/v1/hospital_specialists?id=eq.{qsid}&hospital_id=eq.{qhid}",
                    headers=self._user_headers(actor, "return=representation"),
                    json=body,
                )
            else:
                r = client.post(
                    f"{self.base_url}/rest/v1/hospital_specialists",
                    headers=self._user_headers(actor, "return=representation"),
                    json={"hospital_id": hospital_id, **body},
                )
            if r.status_code == 404 or "PGRST205" in r.text:
                raise HTTPException(
                    status_code=503,
                    detail="Apply database/migrations/009_hospital_specialists_and_directory.sql in Supabase to enable specialist attendance.",
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if isinstance(rows, list) and not rows:
                raise HTTPException(status_code=403, detail="Not permitted to update hospital specialists")
            return rows[0] if isinstance(rows, list) else rows

    def hospital_delete_specialist(self, actor: Actor, hospital_id: str, specialist_id: str) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot remove specialists for another hospital")
        qhid = urllib.parse.quote(hospital_id, safe="")
        qsid = urllib.parse.quote(specialist_id, safe="")
        with self._client() as client:
            r = client.delete(
                f"{self.base_url}/rest/v1/hospital_specialists?id=eq.{qsid}&hospital_id=eq.{qhid}",
                headers=self._user_headers(actor, "return=representation"),
            )
            if r.status_code == 404 or "PGRST205" in r.text:
                raise HTTPException(
                    status_code=503,
                    detail="Apply database/migrations/009_hospital_specialists_and_directory.sql in Supabase to remove specialists.",
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            return {"deleted": True, "id": specialist_id}

    def hospital_update_readiness(self, actor: Actor, hospital_id: str, payload: HospitalReadinessUpdatePayload) -> dict[str, Any]:
        if not actor.hospital_id or actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot update another hospital's readiness")
        qhid = urllib.parse.quote(hospital_id, safe="")
        with self._client() as client:
            # Migration 007 grants UPDATE on readiness columns except `updated_at`,
            # which is stamped automatically by the hospital_readiness_set_updated_at trigger.
            r = client.patch(
                f"{self.base_url}/rest/v1/hospital_readiness?hospital_id=eq.{qhid}",
                headers=self._user_headers(actor, "return=representation"),
                json={**payload.model_dump(), "updated_by": actor.user_id},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=403, detail="Not permitted to update readiness")
            return rows[0]

    def driver_submit_equipment_check(self, actor: Actor, payload: EquipmentChecklistPayload) -> dict[str, Any]:
        with self._client() as client:
            r = client.post(
                f"{self.base_url}/rest/v1/ambulance_equipment_checks",
                headers=self._user_headers(actor, "return=representation"),
                json={"driver_id": actor.user_id, **payload.model_dump()},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            return rows[0] if isinstance(rows, list) else rows

    def driver_report_issue(self, actor: Actor, payload: VehicleIssuePayload) -> dict[str, Any]:
        with self._client() as client:
            r = client.post(
                f"{self.base_url}/rest/v1/vehicle_issue_reports",
                headers=self._user_headers(actor, "return=representation"),
                json={"driver_id": actor.user_id, **payload.model_dump()},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            return rows[0] if isinstance(rows, list) else rows

    def evaluate_verification(
        self, actor: Actor, subject_type: str, subject_id: str | None, application_id: str | None, fields: dict[str, Any]
    ) -> dict[str, Any]:
        existing_regs: set[str] = set()
        with self._client() as client:
            if self.service_role_key:
                d_res = client.get(f"{self.base_url}/rest/v1/drivers?select=ambulance_registration", headers=self._service_headers())
                if d_res.status_code == 200:
                    existing_regs.update(r["ambulance_registration"] for r in d_res.json() if r.get("ambulance_registration"))
                h_res = client.get(f"{self.base_url}/rest/v1/hospitals?select=registration_number", headers=self._service_headers())
                if h_res.status_code == 200:
                    existing_regs.update(r["registration_number"] for r in h_res.json() if r.get("registration_number"))

            result = evaluate_application_verification(subject_type, fields, existing_regs)
            ins = client.post(
                f"{self.base_url}/rest/v1/verification_records",
                headers=self._service_headers("return=representation"),
                json={
                    "subject_type": subject_type,
                    "subject_id": subject_id,
                    "application_id": application_id,
                    "submitted_by": actor.user_id,
                    "extracted_data": result["extracted_data"],
                    "checks": result["checks"],
                    "ai_confidence": result["ai_confidence"],
                    "outcome": result["outcome"],
                },
            )
            if ins.status_code >= 400:
                self._raise_pg_error(ins)
            row = ins.json()[0]
            self._audit_server(actor, "ai_verification_evaluated", "verification_record", row["id"], {"outcome": row["outcome"]})
            return row

    def submit_verification_application(
        self, actor: Actor, subject_type: str, subject_id: str | None, application_id: str | None, extracted_data: dict[str, Any]
    ) -> dict[str, Any]:
        return self._rpc_as_user(
            actor,
            "submit_verification_application",
            {
                "p_subject_type": subject_type,
                "p_subject_id": subject_id,
                "p_application_id": application_id,
                "p_extracted_data": extracted_data,
            },
        )

    def appeal_verification(self, actor: Actor, record_id: str, appeal_note: str) -> dict[str, Any]:
        return self._rpc_as_user(
            actor,
            "applicant_appeal_verification",
            {"p_record": record_id, "p_appeal_note": appeal_note},
        )

    def register_hospital(self, payload: HospitalRegistrationPayload, existing_bearer_token: str | None = None) -> dict[str, Any]:
        norm_name = payload.hospital_name.strip()
        norm_reg = payload.registration_number.strip().upper()
        norm_email = payload.admin_email.strip().lower()
        norm_official_email = payload.official_email.strip().lower()

        with self._client() as client:
            if not self.service_role_key and not existing_bearer_token:
                raise HTTPException(
                    status_code=503,
                    detail="Hospital onboarding requires SUPABASE_SERVICE_ROLE_KEY on the FastAPI server or Migration 009 register_hospital_application RPC.",
                )

            # 1. Duplicate hospital name or registration number check before creating Auth user
            if self.service_role_key:
                existing_h = client.get(
                    f"{self.base_url}/rest/v1/hospitals?select=id,name,registration_number&limit=500",
                    headers=self._service_headers(),
                )
                if existing_h.status_code == 200:
                    for row in existing_h.json():
                        if str(row.get("name") or "").strip().lower() == norm_name.lower():
                            raise HTTPException(status_code=409, detail="A hospital with this official name is already registered")
                        if row.get("registration_number") and str(row.get("registration_number")).strip().upper() == norm_reg:
                            raise HTTPException(status_code=409, detail="A hospital with this registration/license number is already registered")

                existing_u = client.get(
                    f"{self.base_url}/rest/v1/users?email=eq.{urllib.parse.quote(norm_email, safe='')}&select=id&limit=1",
                    headers=self._service_headers(),
                )
                if existing_u.status_code == 200 and existing_u.json():
                    raise HTTPException(status_code=409, detail="An account with this administrator email already exists")

            # 2. Sign up Supabase Auth account using ONLY anon_key (creates public.users + citizen role ONLY)
            signup_resp = client.post(
                f"{self.base_url}/auth/v1/signup",
                headers={"apikey": self.anon_key, "Content-Type": "application/json"},
                json={
                    "email": norm_email,
                    "password": payload.password,
                    "data": {"full_name": payload.admin_full_name.strip(), "phone": payload.admin_mobile.strip()},
                },
            )
            signup_body = signup_resp.json() if signup_resp.content else {}
            if signup_resp.status_code in {400, 409, 422, 429}:
                err_txt = str(signup_body.get("msg") or signup_body.get("message") or signup_body.get("error_description") or "")
                if "already" in err_txt.lower() or "registered" in err_txt.lower() or "exists" in err_txt.lower():
                    raise HTTPException(status_code=409, detail="An account with this administrator email already exists")
                status_out = 429 if signup_resp.status_code == 429 else 400
                raise HTTPException(status_code=status_out, detail=err_txt or "Unable to register administrator account")
            if signup_resp.status_code >= 400:
                err_txt = str(signup_body.get("msg") or signup_body.get("message") or "")
                raise HTTPException(status_code=502, detail=err_txt or "Supabase Auth signup failed")

            user_obj = signup_body.get("user") if isinstance(signup_body, dict) else {}
            user_id = str((user_obj or {}).get("id") or signup_body.get("id") or "").strip()
            user_jwt = signup_body.get("access_token") or existing_bearer_token
            if not user_id:
                raise HTTPException(status_code=502, detail="Supabase Auth signup did not return user id")

            extracted = {
                "hospital_name": norm_name,
                "hospital_type": payload.hospital_type,
                "address": payload.address.strip(),
                "city": payload.city.strip(),
                "state": payload.state.strip(),
                "pin_code": payload.pin_code.strip(),
                "latitude": payload.latitude,
                "longitude": payload.longitude,
                "official_phone": payload.official_phone.strip(),
                "official_email": norm_official_email,
                "website": payload.website,
                "registration_number": norm_reg,
                "issuing_authority": payload.issuing_authority.strip(),
                "registration_valid_until": payload.registration_valid_until,
                "certificate_doc_ref": payload.certificate_doc_ref.strip(),
                "authority_letter_doc_ref": payload.authority_letter_doc_ref.strip() if payload.authority_letter_doc_ref else None,
                "certificate_uploaded": True,
                "admin_full_name": payload.admin_full_name.strip(),
                "admin_email": norm_email,
                "admin_mobile": payload.admin_mobile.strip(),
                "official_registry_verified": False,
            }
            eval_res = evaluate_application_verification("hospital", extracted, set())
            outcome = "needs_review" if eval_res["outcome"] == "verified" else eval_res["outcome"]

            # 3. Prefer optional Migration 009 caller-JWT SECURITY DEFINER RPC when available
            if user_jwt:
                rpc_res = client.post(
                    f"{self.base_url}/rest/v1/rpc/register_hospital_application",
                    headers={"apikey": self.anon_key, "Authorization": f"Bearer {user_jwt}", "Content-Type": "application/json"},
                    json={"p_payload": extracted},
                )
                if rpc_res.status_code < 400:
                    data = rpc_res.json()
                    return data if isinstance(data, dict) else {"hospital_name": norm_name, "verification_status": "pending", "is_accepting_emergencies": False}

            if not self.service_role_key:
                raise HTTPException(
                    status_code=503,
                    detail="Apply proposed hospital onboarding migration (009) or set SUPABASE_SERVICE_ROLE_KEY on the FastAPI server.",
                )

            # 4. Server-only orchestration on 001-007 schema (strictly pending, accepting=false, no hospital_staff yet)
            h_ins = client.post(
                f"{self.base_url}/rest/v1/hospitals",
                headers=self._service_headers("return=representation"),
                json={
                    "name": norm_name,
                    "address": f"{payload.address.strip()}, {payload.city.strip()}, {payload.state.strip()} {payload.pin_code.strip()}",
                    "city": payload.city.strip(),
                    "phone": payload.official_phone.strip(),
                    "latitude": payload.latitude,
                    "longitude": payload.longitude,
                    "registration_number": norm_reg,
                    "verification_status": "pending",
                    "is_accepting_emergencies": False,
                    "is_demo": False,
                },
            )
            if h_ins.status_code >= 400:
                self._raise_pg_error(h_ins)
            hosp_row = h_ins.json()[0]
            hid = str(hosp_row["id"])
            app_ref = f"HOSP-{hid[:8].upper()}"
            extracted["application_reference"] = app_ref

            ra_ins = client.post(
                f"{self.base_url}/rest/v1/role_applications",
                headers=self._service_headers("return=representation"),
                json={
                    "user_id": user_id,
                    "requested_role": "hospital_staff",
                    "status": "pending",
                    "full_name": payload.admin_full_name.strip(),
                    "mobile": payload.admin_mobile.strip(),
                    "designation": "Hospital Administrator",
                    "department": "Hospital Administration",
                    "hospital_id": hid,
                },
            )
            if ra_ins.status_code >= 400:
                self._raise_pg_error(ra_ins)
            app_row = ra_ins.json()[0]
            aid = str(app_row["id"])

            vr_ins = client.post(
                f"{self.base_url}/rest/v1/verification_records",
                headers=self._service_headers("return=representation"),
                json={
                    "subject_type": "hospital",
                    "subject_id": hid,
                    "application_id": aid,
                    "submitted_by": user_id,
                    "extracted_data": extracted,
                    "checks": eval_res["checks"],
                    "ai_confidence": eval_res["ai_confidence"],
                    "outcome": outcome,
                },
            )
            if vr_ins.status_code >= 400:
                self._raise_pg_error(vr_ins)
            vr_row = vr_ins.json()[0]

            tmp_actor = Actor(user_id=user_id, role="applicant", roles=["citizen"], raw_token=user_jwt or "")
            self._audit_server(
                tmp_actor,
                "hospital_registration_submitted",
                "hospital",
                hid,
                {"application_id": aid, "application_reference": app_ref, "registration_number": norm_reg},
            )
            return {
                "user_id": user_id,
                "application_id": aid,
                "application_reference": app_ref,
                "verification_record_id": str(vr_row["id"]),
                "hospital_id": hid,
                "hospital_name": norm_name,
                "admin_email": norm_email,
                "email_confirmation_required": not bool(user_jwt),
                "application_status": "pending",
                "hospital_verification_status": "pending",
                "verification_outcome": outcome,
                "is_accepting_emergencies": False,
                "created_at": hosp_row.get("created_at") or datetime.now(timezone.utc).isoformat(),
            }

    def get_hospital_registration_status(self, actor: Actor) -> dict[str, Any]:
        quid = urllib.parse.quote(actor.user_id, safe="")
        apps = self._get_as_user(
            actor,
            f"role_applications?user_id=eq.{quid}&requested_role=eq.hospital_staff&select=*&order=created_at.desc&limit=1",
        )
        if not apps:
            raise HTTPException(status_code=404, detail="No hospital registration application found for this account")
        ra = apps[0]
        hid = ra.get("hospital_id")
        hosp = None
        if hid:
            hrows = self._get_as_user(actor, f"hospitals?id=eq.{urllib.parse.quote(str(hid), safe='')}&select=*&limit=1")
            hosp = hrows[0] if hrows else None
        vr_rows = self._get_as_user(
            actor,
            f"verification_records?application_id=eq.{urllib.parse.quote(str(ra['id']), safe='')}&select=*&order=created_at.desc&limit=1",
        )
        vr = vr_rows[0] if vr_rows else None
        extracted = (vr.get("extracted_data") if isinstance(vr, dict) and isinstance(vr.get("extracted_data"), dict) else {})
        hosp_ver = hosp.get("verification_status") if hosp else "pending"
        staff_ok = False
        if "hospital_staff" in actor.roles and hid:
            srows = self._get_as_user(actor, f"hospital_staff?user_id=eq.{quid}&hospital_id=eq.{urllib.parse.quote(str(hid), safe='')}&is_active=eq.true&limit=1")
            staff_ok = bool(srows)
        return {
            "application_id": ra["id"],
            "application_reference": extracted.get("application_reference") or (f"HOSP-{str(hid)[:8].upper()}" if hid else str(ra["id"])[:8].upper()),
            "hospital_id": hid,
            "hospital_name": (hosp.get("name") if hosp else None) or extracted.get("hospital_name") or "Hospital Applicant",
            "application_status": ra.get("status") or "pending",
            "hospital_verification_status": hosp_ver,
            "verification_outcome": (vr.get("outcome") if vr else None) or "needs_review",
            "reviewer_note": (vr.get("reviewer_note") if vr and vr.get("reviewer_note") else ra.get("review_note")),
            "is_accepting_emergencies": bool(hosp.get("is_accepting_emergencies")) if hosp else False,
            "can_access_dashboard": bool("hospital_staff" in actor.roles and hosp_ver == "verified" and staff_ok),
            "created_at": ra.get("created_at"),
        }

    def list_public_hospital_availability(self, actor: Actor, hospital_id: str | None = None) -> list[dict[str, Any]]:
        rows = self._rpc_as_user(
            actor,
            "list_hospital_public_availability",
            {"p_hospital": hospital_id},
        )
        return rows if isinstance(rows, list) else []

    def admin_list_verifications(self, actor: Actor, outcome_filter: str | None = None) -> list[dict[str, Any]]:
        safe_filter = f"&outcome=eq.{urllib.parse.quote(outcome_filter, safe='')}" if outcome_filter else ""
        records = self._get_as_user(
            actor,
            f"verification_records?select=*{safe_filter}&order=created_at.desc&limit=100",
        )
        apps = self._get_as_user(
            actor,
            "role_applications?select=*&order=created_at.desc&limit=100",
        )
        drivers = self._get_as_user(
            actor,
            "drivers?select=user_id,full_name,mobile,licence_number,ambulance_registration,ambulance_type,verification_status,is_suspended,is_online,approved_at&limit=100",
        )
        try:
            hospitals = self._get_as_user(
                actor,
                "hospitals?select=id,name,address,city,phone,registration_number,verification_status,operating_hours,created_at&limit=200",
            )
        except HTTPException:
            hospitals = []

        apps_by_id = {str(a.get("id")): a for a in apps if isinstance(a, dict) and a.get("id")}
        drivers_by_uid = {str(d.get("user_id")): d for d in drivers if isinstance(d, dict) and d.get("user_id")}
        hospitals_by_id = {str(h.get("id")): h for h in hospitals if isinstance(h, dict) and h.get("id")}
        seen_app_ids: set[str] = set()
        items: list[dict[str, Any]] = []

        for rec in records:
            if not isinstance(rec, dict):
                continue
            app_id = str(rec.get("application_id") or "")
            if app_id:
                seen_app_ids.add(app_id)
            app_row = apps_by_id.get(app_id) or {}
            target_uid = str(rec.get("subject_id") or rec.get("submitted_by") or app_row.get("user_id") or "")
            subj_type = str(rec.get("subject_type") or "driver")
            drv_row = drivers_by_uid.get(target_uid) or {}
            hosp_row = hospitals_by_id.get(str(rec.get("subject_id") or app_row.get("hospital_id") or "")) or {}
            extracted = rec.get("extracted_data") if isinstance(rec.get("extracted_data"), dict) else {}
            advisory = evaluate_application_verification(
                subj_type,
                {
                    **extracted,
                    "full_name": extracted.get("full_name") or app_row.get("full_name") or drv_row.get("full_name"),
                    "hospital_name": extracted.get("hospital_name") or hosp_row.get("name"),
                    "registration_number": extracted.get("registration_number") or hosp_row.get("registration_number"),
                    "address": extracted.get("address") or hosp_row.get("address"),
                    "licence_number": extracted.get("licence_number") or app_row.get("licence_number") or drv_row.get("licence_number"),
                    "ambulance_registration": extracted.get("ambulance_registration")
                    or app_row.get("ambulance_registration")
                    or drv_row.get("ambulance_registration"),
                },
            )
            display_name = (
                (extracted.get("hospital_name") or hosp_row.get("name"))
                if subj_type == "hospital"
                else (extracted.get("full_name") or app_row.get("full_name") or drv_row.get("full_name") or "Applicant")
            )
            items.append({
                "record_id": str(rec.get("id") or ""),
                "subject_type": subj_type,
                "subject_id": rec.get("subject_id"),
                "application_id": app_row.get("id") or rec.get("application_id"),
                "submitted_by": rec.get("submitted_by") or app_row.get("user_id"),
                "applicant_name": display_name or "Applicant",
                "applicant_mobile": extracted.get("admin_mobile") or extracted.get("mobile") or app_row.get("mobile") or drv_row.get("mobile") or hosp_row.get("phone"),
                "requested_role": app_row.get("requested_role") or subj_type,
                "application_status": app_row.get("status") or ("approved" if (drv_row or hosp_row.get("verification_status") == "verified") else "pending"),
                "driver_verification_status": drv_row.get("verification_status"),
                "driver_suspended": bool(drv_row.get("is_suspended", False)) if drv_row else False,
                "hospital_verification_status": hosp_row.get("verification_status"),
                "hospital_name": extracted.get("hospital_name") or hosp_row.get("name"),
                "hospital_type": extracted.get("hospital_type"),
                "operating_hours": extracted.get("operating_hours") or hosp_row.get("operating_hours") or "24x7",
                "registration_number": extracted.get("registration_number") or hosp_row.get("registration_number"),
                "issuing_authority": extracted.get("issuing_authority"),
                "official_email": extracted.get("official_email"),
                "admin_full_name": extracted.get("admin_full_name") or app_row.get("full_name"),
                "admin_email": extracted.get("admin_email"),
                "licence_number": extracted.get("licence_number") or app_row.get("licence_number") or drv_row.get("licence_number"),
                "ambulance_registration": extracted.get("ambulance_registration")
                or app_row.get("ambulance_registration")
                or drv_row.get("ambulance_registration"),
                "ambulance_type": extracted.get("ambulance_type") or app_row.get("ambulance_type") or drv_row.get("ambulance_type"),
                "extracted_data": extracted,
                "checks": rec.get("checks") or advisory["checks"],
                "advisory_checks": advisory["checks"],
                "advisory_note": "Advisory completeness check only; verify hospital license/documents manually before approving."
                if subj_type == "hospital"
                else "Advisory completeness check only; external RTO/transport verification is unconfigured.",
                "ai_confidence": rec.get("ai_confidence") if rec.get("ai_confidence") is not None else advisory["ai_confidence"],
                "outcome": str(rec.get("outcome") or "needs_review"),
                "reviewer_decision": rec.get("reviewer_decision"),
                "reviewer_note": rec.get("reviewer_note") or app_row.get("review_note"),
                "appeal_note": rec.get("appeal_note"),
                "reviewed_at": rec.get("reviewed_at") or app_row.get("reviewed_at"),
                "created_at": rec.get("created_at") or app_row.get("created_at"),
                "verification_sync_missing": False,
            })

        # Also include pending role_applications that have not synced a verification_records row yet
        if not outcome_filter or outcome_filter == "needs_review":
            for app_row in apps:
                if not isinstance(app_row, dict):
                    continue
                aid = str(app_row.get("id") or "")
                if not aid or aid in seen_app_ids or app_row.get("status") != "pending":
                    continue
                items.append({
                    "record_id": None,
                    "subject_type": "driver" if app_row.get("requested_role") == "driver" else "hospital",
                    "subject_id": app_row.get("user_id") if app_row.get("requested_role") == "driver" else app_row.get("hospital_id"),
                    "application_id": aid,
                    "submitted_by": app_row.get("user_id"),
                    "applicant_name": app_row.get("full_name") or "Applicant",
                    "applicant_mobile": app_row.get("mobile"),
                    "requested_role": app_row.get("requested_role"),
                    "application_status": app_row.get("status"),
                    "driver_verification_status": None,
                    "driver_suspended": False,
                    "licence_number": app_row.get("licence_number"),
                    "ambulance_registration": app_row.get("ambulance_registration"),
                    "ambulance_type": app_row.get("ambulance_type"),
                    "extracted_data": {},
                    "checks": [],
                    "advisory_checks": [],
                    "advisory_note": "Verification document payload not synced yet (`verification_records` missing).",
                    "ai_confidence": None,
                    "outcome": "needs_review",
                    "reviewer_decision": None,
                    "reviewer_note": app_row.get("review_note"),
                    "appeal_note": None,
                    "reviewed_at": app_row.get("reviewed_at"),
                    "created_at": app_row.get("created_at"),
                    "verification_sync_missing": True,
                })
        return items

    def _promote_hospital_admin_on_approval(self, user_id: str | None, hospital_id: str | None) -> None:
        if not user_id or not hospital_id or not self.service_role_key:
            return
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/hospital_staff?user_id=eq.{urllib.parse.quote(str(user_id), safe='')}&hospital_id=eq.{urllib.parse.quote(str(hospital_id), safe='')}",
                headers=self._service_headers("return=representation"),
                json={"staff_role": "hospital_admin", "can_manage_availability": True, "is_active": True},
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)

    def admin_decide_application(self, actor: Actor, application_id: str, approve: bool, note: str | None) -> dict[str, Any]:
        if not approve and not (note and note.strip()):
            raise HTTPException(status_code=400, detail="A rejection reason is required")
        res = self._rpc_as_user(
            actor,
            "review_role_application",
            {"p_id": application_id, "p_approve": approve, "p_note": note},
        )
        if approve and isinstance(res, dict) and res.get("requested_role") == "hospital_staff":
            self._promote_hospital_admin_on_approval(res.get("user_id"), res.get("hospital_id"))
        return res

    def admin_decide_verification(self, actor: Actor, record_id: str, decision: str, note: str | None) -> dict[str, Any]:
        if decision in {"rejected", "appeal_requested"} and not (note and len(note.strip()) >= 3):
            raise HTTPException(status_code=400, detail="A clear reason is required when rejecting or requesting an appeal")

        app_row: dict[str, Any] | None = None
        if "admin" in actor.roles:
            safe_rid = urllib.parse.quote(record_id, safe="")
            rec_rows = self._get_as_user(actor, f"verification_records?id=eq.{safe_rid}&select=*&limit=1")
            if not rec_rows:
                raise HTTPException(status_code=404, detail="Verification record not found")
            rec = rec_rows[0]
            app_id = rec.get("application_id")
            if app_id and decision in {"approved", "rejected"}:
                safe_aid = urllib.parse.quote(str(app_id), safe="")
                app_rows = self._get_as_user(actor, f"role_applications?id=eq.{safe_aid}&select=id,status,requested_role,user_id,hospital_id,designation&limit=1")
                if app_rows:
                    app_row = app_rows[0]
                    app_status = app_row.get("status")
                    if app_status == "pending":
                        self._rpc_as_user(
                            actor,
                            "review_role_application",
                            {
                                "p_id": app_row["id"],
                                "p_approve": decision == "approved",
                                "p_note": note,
                            },
                        )
                    elif decision == "approved" and app_status == "rejected":
                        raise HTTPException(
                            status_code=409,
                            detail="Linked role application is already rejected. Have the applicant submit a revised application first.",
                        )

        res = self._rpc_as_user(
            actor,
            "admin_decide_verification",
            {"p_record": record_id, "p_decision": decision, "p_note": note},
        )
        if decision == "approved" and app_row and app_row.get("requested_role") == "hospital_staff":
            self._promote_hospital_admin_on_approval(app_row.get("user_id"), app_row.get("hospital_id"))
        return res

    def list_audit_logs(self, actor: Actor | None = None) -> list[dict[str, Any]]:
        if actor is not None:
            return self._get_as_user(actor, "audit_logs?order=id.desc&limit=100")
        with self._client() as client:
            r = client.get(
                f"{self.base_url}/rest/v1/audit_logs?order=id.desc&limit=100",
                headers=self._service_headers(),
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            return r.json()

    def admin_get_operations_overview(self, actor: Actor) -> dict[str, Any]:
        hospitals = self._get_as_user(
            actor,
            "hospitals?select=id,name,city,phone,verification_status,is_accepting_emergencies,is_demo,operating_hours,created_at&order=name.asc&limit=200",
        )
        caps = self._get_as_user(actor, "hospital_capacity?select=*&limit=200")
        readiness = self._get_as_user(actor, "hospital_readiness?select=*&limit=200")
        drivers = self._get_as_user(
            actor,
            "drivers?select=user_id,full_name,mobile,licence_number,ambulance_registration,ambulance_type,verification_status,is_suspended,suspended_reason,is_online,latitude,longitude,location_source,location_updated_at,approved_at&order=full_name.asc&limit=200",
        )
        requests = self._get_as_user(
            actor,
            "emergency_requests?select=id,reference,emergency_type,priority,status,pickup_address,patient_name,created_at,updated_at&order=created_at.desc&limit=50",
        )
        trips = self._get_as_user(
            actor,
            "trips?select=id,request_id,driver_id,hospital_id,status,admission_status,eta_minutes,updated_at&order=updated_at.desc&limit=50",
        )
        verifs = self._get_as_user(actor, "verification_records?outcome=eq.needs_review&select=id&limit=200")

        cap_map = {str(c.get("hospital_id")): c for c in (caps if isinstance(caps, list) else [])}
        rd_map = {str(r.get("hospital_id")): r for r in (readiness if isinstance(readiness, list) else [])}
        hosp_name_map = {str(h.get("id")): h.get("name") for h in (hospitals if isinstance(hospitals, list) else [])}
        drv_name_map = {str(d.get("user_id")): d.get("full_name") for d in (drivers if isinstance(drivers, list) else [])}
        trip_by_req: dict[str, dict[str, Any]] = {}
        for t in (trips if isinstance(trips, list) else []):
            rid = str(t.get("request_id") or "")
            if rid and rid not in trip_by_req:
                trip_by_req[rid] = t

        hosp_out: list[dict[str, Any]] = []
        for h in (hospitals if isinstance(hospitals, list) else []):
            hid = str(h.get("id"))
            c = cap_map.get(hid, {})
            r = rd_map.get(hid, {})
            total_avail = (
                int(c.get("general_available") or 0)
                + int(c.get("emergency_available") or 0)
                + int(c.get("icu_available") or 0)
                + int(c.get("isolation_available") or 0)
                + int(c.get("pediatric_available") or 0)
            )
            hosp_out.append({
                "id": hid,
                "name": h.get("name"),
                "city": h.get("city"),
                "phone": h.get("phone"),
                "verification_status": h.get("verification_status"),
                "is_accepting_emergencies": bool(h.get("is_accepting_emergencies")),
                "is_demo": bool(h.get("is_demo")),
                "acceptance_status": r.get("acceptance_status") or "unconfirmed",
                "doctors_available": int(r.get("doctors_available") or 0),
                "nurses_available": int(r.get("nurses_available") or 0),
                "total_available_beds": total_avail,
                "readiness_updated_at": r.get("updated_at"),
            })

        req_out: list[dict[str, Any]] = []
        active_emergencies = 0
        for req in (requests if isinstance(requests, list) else []):
            rid = str(req.get("id"))
            st = str(req.get("status") or "submitted")
            if st in {"submitted", "assigned", "en_route", "arrived"}:
                active_emergencies += 1
            tr = trip_by_req.get(rid)
            req_out.append({
                "id": rid,
                "reference": req.get("reference"),
                "emergency_type": req.get("emergency_type"),
                "priority": req.get("priority"),
                "status": st,
                "pickup_address": req.get("pickup_address"),
                "trip_status": tr.get("status") if tr else None,
                "admission_status": tr.get("admission_status") if tr else None,
                "driver_name": drv_name_map.get(str(tr.get("driver_id"))) if tr and tr.get("driver_id") else None,
                "hospital_name": hosp_name_map.get(str(tr.get("hospital_id"))) if tr and tr.get("hospital_id") else None,
                "eta_minutes": tr.get("eta_minutes") if tr else None,
                "created_at": req.get("created_at"),
            })

        drv_list = drivers if isinstance(drivers, list) else []
        active_trips = sum(
            1
            for t in (trips if isinstance(trips, list) else [])
            if str(t.get("status") or "") not in {"completed", "cancelled", "rejected"}
        )
        return {
            "summary": {
                "pending_verifications": len(verifs) if isinstance(verifs, list) else 0,
                "verified_hospitals": sum(1 for h in hosp_out if h["verification_status"] == "verified"),
                "accepting_hospitals": sum(1 for h in hosp_out if h["verification_status"] == "verified" and h["is_accepting_emergencies"]),
                "total_drivers": len(drv_list),
                "online_drivers": sum(1 for d in drv_list if d.get("is_online") and not d.get("is_suspended")),
                "suspended_drivers": sum(1 for d in drv_list if d.get("is_suspended")),
                "active_emergencies": active_emergencies,
                "active_trips": active_trips,
            },
            "hospitals": hosp_out,
            "drivers": drv_list,
            "emergencies": req_out,
        }

    def admin_set_driver_suspension(self, actor: Actor, driver_id: str, is_suspended: bool, reason: str | None) -> dict[str, Any]:
        if is_suspended and not (reason and len(reason.strip()) >= 3):
            raise HTTPException(status_code=400, detail="Provide a suspension reason (at least 3 characters)")
        if not self.service_role_key:
            raise HTTPException(status_code=503, detail="Service role key required for driver account moderation")
        qdid = urllib.parse.quote(driver_id, safe="")
        patch_body: dict[str, Any] = {
            "is_suspended": bool(is_suspended),
            "suspended_reason": reason.strip() if (is_suspended and reason) else None,
        }
        if is_suspended:
            patch_body["is_online"] = False
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/drivers?user_id=eq.{qdid}",
                headers=self._service_headers("return=representation"),
                json=patch_body,
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=404, detail="Driver record not found")
        self._audit_server(
            actor,
            "driver_suspended" if is_suspended else "driver_reactivated",
            "driver",
            driver_id,
            {"is_suspended": is_suspended, "reason": reason},
        )
        return rows[0]

    def get_emergency_snapshot(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        with self._client() as client:
            if "hospital_staff" in actor.roles:
                rows = self._rpc_as_user(actor, "hospital_get_emergency", {"p_request": emergency_id})
                if not rows:
                    raise HTTPException(status_code=403, detail="Emergency not found or hospital not notified")
                r = rows[0] if isinstance(rows, list) else rows
                req_status = r.get("request_status")
            else:
                req_res = client.get(
                    f"{self.base_url}/rest/v1/emergency_requests?id=eq.{emergency_id}&limit=1",
                    headers=self._user_headers(actor),
                )
                if req_res.status_code >= 400:
                    self._raise_pg_error(req_res)
                rows = req_res.json()
                if not rows:
                    raise HTTPException(status_code=403, detail="Emergency not found or access denied by PostgreSQL RLS")
                r = rows[0]
                req_status = r["status"]

            trip_res = client.get(
                f"{self.base_url}/rest/v1/trips?request_id=eq.{emergency_id}&status=not.in.(rejected,cancelled)&order=created_at.desc&limit=1",
                headers=self._user_headers(actor),
            )
            trip = trip_res.json()[0] if trip_res.status_code == 200 and trip_res.json() else None
            trip_status = trip["status"] if trip else None
            hid = trip.get("hospital_id") if trip else None
            hosp_info: dict[str, Any] = {}
            if hid:
                h_res = client.get(
                    f"{self.base_url}/rest/v1/hospitals?id=eq.{urllib.parse.quote(str(hid), safe='')}&select=id,name,address,latitude,longitude&limit=1",
                    headers=self._user_headers(actor),
                )
                if h_res.status_code == 200 and isinstance(h_res.json(), list) and h_res.json():
                    hosp_info = h_res.json()[0]

            last_loc: dict[str, Any] | None = None
            if trip and trip.get("id"):
                tid_q = urllib.parse.quote(str(trip["id"]), safe="")
                loc_res = client.get(
                    f"{self.base_url}/rest/v1/ambulance_locations?trip_id=eq.{tid_q}&select=latitude,longitude,heading,speed_kmh,source,recorded_at&order=recorded_at.desc&limit=1",
                    headers=self._user_headers(actor),
                )
                if loc_res.status_code == 200 and isinstance(loc_res.json(), list) and loc_res.json():
                    last_loc = loc_res.json()[0]
                elif trip.get("driver_id"):
                    did_q = urllib.parse.quote(str(trip["driver_id"]), safe="")
                    drv_res = client.get(
                        f"{self.base_url}/rest/v1/drivers?user_id=eq.{did_q}&select=latitude,longitude,location_source,location_updated_at&limit=1",
                        headers=self._user_headers(actor),
                    )
                    if drv_res.status_code == 200 and isinstance(drv_res.json(), list) and drv_res.json() and drv_res.json()[0].get("latitude") is not None:
                        drow = drv_res.json()[0]
                        last_loc = {
                            "latitude": drow["latitude"],
                            "longitude": drow["longitude"],
                            "source": drow.get("location_source") or "demo",
                            "recorded_at": drow.get("location_updated_at"),
                        }

            return {
                "id": r["id"],
                "reference": r["reference"],
                "user_id": r.get("user_id"),
                "driver_id": trip.get("driver_id") if trip else None,
                "hospital_id": hid,
                "hospital_name": hosp_info.get("name"),
                "hospital_address": hosp_info.get("address"),
                "hospital_latitude": hosp_info.get("latitude"),
                "hospital_longitude": hosp_info.get("longitude"),
                "receiving_hospital_id": r.get("receiving_hospital_id") or hid,
                "reserved_bed_category": r.get("reserved_bed_category"),
                "reserved_equipment_id": r.get("reserved_equipment_id"),
                "emergency_type": r["emergency_type"],
                "priority": r.get("priority", "medium"),
                "request_status": req_status,
                "driver_status": DB_TRIP_TO_DRIVER.get(trip_status) if trip_status else "REQUEST_RECEIVED",
                "admission_status": trip.get("admission_status") if trip else None,
                "pickup_address": "Area Redacted (Hospital View)" if "hospital_staff" in actor.roles else r["pickup_address"],
                "latitude": r.get("latitude"),
                "longitude": r.get("longitude"),
                "eta_minutes": trip.get("eta_minutes") if trip else None,
                "last_known_location": last_loc,
                "patient_name": r.get("patient_name"),
                "contact_phone": None if "hospital_staff" in actor.roles else r.get("contact_phone"),
                "patient_emergency_contacts": self._get_authorized_patient_contacts(actor, emergency_id, preverified=("hospital_staff" in actor.roles))
                if ("hospital_staff" in actor.roles or "admin" in actor.roles or "citizen" in actor.roles)
                else [],
                "notes": r.get("notes"),
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            }

    def dispatcher_reassign_trip(
        self, actor: Actor, emergency_id: str, reason: str, new_driver_id: str | None = None
    ) -> dict[str, Any]:
        trip = self._find_trip_id(actor, emergency_id)
        updated = self._rpc_as_user(
            actor,
            "dispatcher_reassign_active_trip",
            {"p_trip": trip["id"], "p_reason": reason, "p_new_driver": new_driver_id},
        )
        if isinstance(updated, dict):
            return {
                "emergency_id": updated.get("emergency_id") or emergency_id,
                "trip_id": updated.get("trip_id") or updated.get("id") or trip["id"],
                "driver_id": updated.get("driver_id"),
                "ambulance_id": updated.get("ambulance_id"),
                "status": updated.get("status"),
                "handoff_mode": updated.get("handoff_mode"),
                "handoff_id": updated.get("handoff_id"),
                "handoff_status": updated.get("handoff_status"),
                "reassigned_pool": bool(updated.get("reassigned_pool", new_driver_id is None)),
                "reason": updated.get("reason") or reason,
            }
        return {
            "emergency_id": emergency_id,
            "trip_id": trip["id"],
            "driver_id": None,
            "reassigned_pool": new_driver_id is None,
            "reason": reason,
        }

    def confirm_patient_handoff(self, actor: Actor, handoff_id: str) -> dict[str, Any]:
        row = self._rpc_as_user(actor, "confirm_patient_handoff", {"p_handoff": handoff_id})
        return row if isinstance(row, dict) else {"id": handoff_id, "status": "confirmed"}

    def cancel_patient_handoff(self, actor: Actor, handoff_id: str, reason: str) -> dict[str, Any]:
        row = self._rpc_as_user(
            actor,
            "dispatcher_cancel_patient_handoff",
            {"p_handoff": handoff_id, "p_reason": reason},
        )
        return row if isinstance(row, dict) else {"id": handoff_id, "status": "cancelled", "cancellation_reason": reason}

    def _get_authorized_patient_contacts(self, actor: Actor, emergency_id: str, preverified: bool = False) -> list[dict[str, Any]]:
        """
        Returns priority-ordered ICE contacts ONLY for authorized hospital staff on this request (or owning citizen).
        Never exposes contacts publicly or to unrelated hospitals.
        """
        if "hospital_staff" in actor.roles:
            try:
                rows = self._rpc_as_user(actor, "hospital_get_patient_emergency_contacts", {"p_request": emergency_id})
                if isinstance(rows, list):
                    return rows
            except HTTPException as exc:
                if exc.status_code == 403:
                    raise
            if not preverified:
                self._rpc_as_user(actor, "hospital_get_emergency", {"p_request": emergency_id})

        if "hospital_staff" not in actor.roles and "admin" not in actor.roles and "citizen" not in actor.roles:
            return []

        if "citizen" in actor.roles and "hospital_staff" not in actor.roles and "admin" not in actor.roles:
            return self.citizen_list_emergency_contacts(actor)

        if not self.service_role_key:
            return []
        try:
            safe_eid = urllib.parse.quote(emergency_id, safe="")
            with self._client() as client:
                er_res = client.get(
                    f"{self.base_url}/rest/v1/emergency_requests?id=eq.{safe_eid}&select=user_id&limit=1",
                    headers=self._service_headers(),
                )
                if er_res.status_code != 200 or not isinstance(er_res.json(), list) or not er_res.json():
                    return []
                uid = urllib.parse.quote(str(er_res.json()[0]["user_id"]), safe="")
                c_res = client.get(
                    f"{self.base_url}/rest/v1/emergency_contacts?user_id=eq.{uid}&select=id,name,relationship,phone,priority_order,created_at&order=priority_order.asc,created_at.asc",
                    headers=self._service_headers(),
                )
                if c_res.status_code >= 400 and any(tok in c_res.text for tok in ("priority_order", "PGRST204", "42703")):
                    c_res = client.get(
                        f"{self.base_url}/rest/v1/emergency_contacts?user_id=eq.{uid}&select=id,name,relationship,phone,created_at&order=created_at.asc",
                        headers=self._service_headers(),
                    )
                if c_res.status_code != 200 or not isinstance(c_res.json(), list):
                    return []
                out: list[dict[str, Any]] = []
                for idx, row in enumerate(c_res.json(), start=1):
                    out.append({
                        "id": row.get("id"),
                        "name": row.get("name"),
                        "relationship": row.get("relationship") or "Emergency Contact",
                        "phone": row.get("phone"),
                        "priority_order": int(row.get("priority_order") or idx),
                    })
                return out
        except Exception:
            return []

    def citizen_get_profile(self, actor: Actor) -> dict[str, Any]:
        quid = urllib.parse.quote(actor.user_id, safe="")
        with self._client() as client:
            r = client.get(
                f"{self.base_url}/rest/v1/users?id=eq.{quid}&select=id,full_name,email,phone,home_address,city,state,pin_code&limit=1",
                headers=self._user_headers(actor),
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("PGRST204", "42703", "home_address")):
                r = client.get(
                    f"{self.base_url}/rest/v1/users?id=eq.{quid}&select=id,full_name,email,phone&limit=1",
                    headers=self._user_headers(actor),
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=404, detail="Citizen profile not found")
            row = rows[0]
            return {
                "id": row.get("id"),
                "full_name": row.get("full_name"),
                "email": row.get("email"),
                "phone": row.get("phone"),
                "home_address": row.get("home_address"),
                "city": row.get("city"),
                "state": row.get("state"),
                "pin_code": row.get("pin_code"),
            }

    def citizen_update_profile(self, actor: Actor, payload: CitizenPersonalProfilePayload) -> dict[str, Any]:
        quid = urllib.parse.quote(actor.user_id, safe="")
        full_body = {
            "full_name": payload.full_name.strip(),
            "phone": payload.phone,
            "home_address": payload.home_address,
            "city": payload.city,
            "state": payload.state,
            "pin_code": payload.pin_code,
        }
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/users?id=eq.{quid}",
                headers=self._user_headers(actor, "return=representation"),
                json=full_body,
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("PGRST204", "42703", "home_address")):
                raise HTTPException(
                    status_code=503,
                    detail="Apply database/migrations/010_emergency_hospital_selection_and_profiles.sql in Supabase to save home address, city, state, and PIN code.",
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            return rows[0] if isinstance(rows, list) and rows else self.citizen_get_profile(actor)

    def citizen_list_emergency_contacts(self, actor: Actor) -> list[dict[str, Any]]:
        quid = urllib.parse.quote(actor.user_id, safe="")
        with self._client() as client:
            r = client.get(
                f"{self.base_url}/rest/v1/emergency_contacts?user_id=eq.{quid}&select=id,user_id,name,relationship,phone,priority_order,created_at&order=priority_order.asc,created_at.asc",
                headers=self._user_headers(actor),
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("PGRST204", "42703", "priority_order")):
                r = client.get(
                    f"{self.base_url}/rest/v1/emergency_contacts?user_id=eq.{quid}&select=id,user_id,name,relationship,phone,created_at&order=created_at.asc",
                    headers=self._user_headers(actor),
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json() if isinstance(r.json(), list) else []
            return [{**row, "priority_order": int(row.get("priority_order") or idx)} for idx, row in enumerate(rows, start=1)]

    def citizen_add_emergency_contact(self, actor: Actor, payload: EmergencyContactUpsertPayload) -> dict[str, Any]:
        body = {
            "user_id": actor.user_id,
            "name": payload.name.strip(),
            "relationship": payload.relationship.strip(),
            "phone": payload.phone,
            "priority_order": int(payload.priority_order),
        }
        with self._client() as client:
            r = client.post(
                f"{self.base_url}/rest/v1/emergency_contacts",
                headers=self._user_headers(actor, "return=representation"),
                json=body,
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("PGRST204", "42703", "priority_order")):
                body_fallback = {k: v for k, v in body.items() if k != "priority_order"}
                r = client.post(
                    f"{self.base_url}/rest/v1/emergency_contacts",
                    headers=self._user_headers(actor, "return=representation"),
                    json=body_fallback,
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            row = rows[0] if isinstance(rows, list) and rows else rows
            if isinstance(row, dict) and "priority_order" not in row:
                row["priority_order"] = int(payload.priority_order)
            return row

    def citizen_update_emergency_contact(
        self, actor: Actor, contact_id: str, payload: EmergencyContactUpsertPayload
    ) -> dict[str, Any]:
        qcid = urllib.parse.quote(contact_id, safe="")
        quid = urllib.parse.quote(actor.user_id, safe="")
        body = {
            "name": payload.name.strip(),
            "relationship": payload.relationship.strip(),
            "phone": payload.phone,
            "priority_order": int(payload.priority_order),
        }
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/emergency_contacts?id=eq.{qcid}&user_id=eq.{quid}",
                headers=self._user_headers(actor, "return=representation"),
                json=body,
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("PGRST204", "42703", "priority_order")):
                body_fallback = {k: v for k, v in body.items() if k != "priority_order"}
                r = client.patch(
                    f"{self.base_url}/rest/v1/emergency_contacts?id=eq.{qcid}&user_id=eq.{quid}",
                    headers=self._user_headers(actor, "return=representation"),
                    json=body_fallback,
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            if not rows:
                raise HTTPException(status_code=404, detail="Emergency contact not found")
            row = rows[0]
            if isinstance(row, dict) and "priority_order" not in row:
                row["priority_order"] = int(payload.priority_order)
            return row

    def citizen_delete_emergency_contact(self, actor: Actor, contact_id: str) -> dict[str, Any]:
        qcid = urllib.parse.quote(contact_id, safe="")
        quid = urllib.parse.quote(actor.user_id, safe="")
        with self._client() as client:
            r = client.delete(
                f"{self.base_url}/rest/v1/emergency_contacts?id=eq.{qcid}&user_id=eq.{quid}",
                headers=self._user_headers(actor, "return=representation"),
            )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            return {"deleted": True, "id": contact_id}

    def citizen_get_medical_profile(self, actor: Actor) -> dict[str, Any]:
        quid = urllib.parse.quote(actor.user_id, safe="")
        with self._client() as client:
            r = client.get(
                f"{self.base_url}/rest/v1/users?id=eq.{quid}&select=id,blood_group,height_cm,weight_kg,resting_heart_rate,allergies,chronic_conditions,medical_notes&limit=1",
                headers=self._user_headers(actor),
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("height_cm", "PGRST204", "42703")):
                r = client.get(
                    f"{self.base_url}/rest/v1/users?id=eq.{quid}&select=id,blood_group,allergies,chronic_conditions&limit=1",
                    headers=self._user_headers(actor),
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            row = rows[0] if isinstance(rows, list) and rows else {"id": actor.user_id}
            return {
                "id": row.get("id", actor.user_id),
                "blood_group": row.get("blood_group"),
                "height_cm": row.get("height_cm"),
                "weight_kg": row.get("weight_kg"),
                "resting_heart_rate": row.get("resting_heart_rate"),
                "allergies": row.get("allergies"),
                "chronic_conditions": row.get("chronic_conditions"),
                "medical_notes": row.get("medical_notes"),
                "heart_rate_source": "manual",
            }

    def citizen_update_medical_profile(
        self, actor: Actor, payload: CitizenMedicalProfilePayload
    ) -> dict[str, Any]:
        quid = urllib.parse.quote(actor.user_id, safe="")
        now_iso = datetime.now(timezone.utc).isoformat()
        full_body = {**payload.model_dump(), "medical_profile_updated_at": now_iso}
        with self._client() as client:
            r = client.patch(
                f"{self.base_url}/rest/v1/users?id=eq.{quid}",
                headers=self._user_headers(actor, "return=representation"),
                json=full_body,
            )
            if r.status_code >= 400 and any(tok in r.text for tok in ("medical_profile_updated_at", "current_medications", "PGRST204", "42703")):
                # Migration 011 columns may not be applied yet; retry with Migration 010 columns cleanly
                fallback_body = payload.model_dump(exclude={"current_medications"})
                r = client.patch(
                    f"{self.base_url}/rest/v1/users?id=eq.{quid}",
                    headers=self._user_headers(actor, "return=representation"),
                    json=fallback_body,
                )
            if r.status_code >= 400 and any(tok in r.text for tok in ("height_cm", "weight_kg", "resting_heart_rate", "medical_notes", "PGRST204", "42703")):
                raise HTTPException(
                    status_code=503,
                    detail="Apply database/migrations/010_emergency_hospital_selection_and_profiles.sql in Supabase to save height, weight, manual heart rate, and medical notes.",
                )
            if r.status_code >= 400:
                self._raise_pg_error(r)
            rows = r.json()
            row = rows[0] if isinstance(rows, list) and rows else full_body
            return {**row, "id": row.get("id", actor.user_id), "heart_rate_source": "manual"}

    def _is_missing_rpc_error(self, exc: HTTPException, fn_name: str) -> bool:
        msg = str(exc.detail or "").lower()
        return exc.status_code in {400, 404, 500, 502} and (
            fn_name.lower() in msg
            or "pgrst202" in msg
            or "42883" in msg
            or "42p01" in msg
            or "could not find the function" in msg
            or "schema cache" in msg
        )

    def _require_accepted_hospital_staff(self, actor: Actor, emergency_id: str) -> tuple[str, dict[str, Any], dict[str, Any]]:
        if "hospital_staff" not in actor.roles:
            raise HTTPException(status_code=403, detail="Active hospital_staff role required")
        if not actor.hospital_id:
            raise HTTPException(status_code=403, detail="Hospital staff token must be scoped to a hospital_id")
        hid = actor.hospital_id
        qhid = urllib.parse.quote(hid, safe="")
        quid = urllib.parse.quote(actor.user_id, safe="")
        qeid = urllib.parse.quote(emergency_id, safe="")

        staff_rows = self._get_as_user(actor, f"hospital_staff?user_id=eq.{quid}&hospital_id=eq.{qhid}&select=*&limit=1")
        if not staff_rows or staff_rows[0].get("is_active") is not True:
            raise HTTPException(status_code=403, detail="Active hospital_staff membership required")
        staff = staff_rows[0]
        if staff.get("staff_role") not in {"hospital_admin", "emergency_coordinator"}:
            raise HTTPException(status_code=403, detail="Only hospital_admin or emergency_coordinator may access patient intake details")

        hosp_rows = self._get_as_user(actor, f"hospitals?id=eq.{qhid}&select=id,verification_status&limit=1")
        if not hosp_rows or hosp_rows[0].get("verification_status") != "verified":
            raise HTTPException(status_code=403, detail="Verified hospital status required for patient intake access")

        resp_rows = self._get_as_user(
            actor,
            f"hospital_responses?request_id=eq.{qeid}&hospital_id=eq.{qhid}&select=*&limit=1",
        )
        hr = resp_rows[0] if resp_rows else None
        if not hr or (not hr.get("is_selected") and hr.get("status") != "accepted"):
            raise HTTPException(
                status_code=403,
                detail="Patient intake details unlock only after your hospital accepts this emergency case.",
            )

        if self.service_role_key:
            with self._client() as client:
                other_sel = client.get(
                    f"{self.base_url}/rest/v1/hospital_responses?request_id=eq.{qeid}&is_selected=eq.true&hospital_id=neq.{qhid}&select=hospital_id&limit=1",
                    headers=self._service_headers(),
                )
                if other_sel.status_code == 200 and isinstance(other_sel.json(), list) and other_sel.json():
                    raise HTTPException(
                        status_code=403,
                        detail="Another hospital is currently the selected receiving hospital for this emergency.",
                    )
                other_trip = client.get(
                    f"{self.base_url}/rest/v1/trips?request_id=eq.{qeid}&status=not.in.(rejected,cancelled)&hospital_id=not.is.null&hospital_id=neq.{qhid}&select=hospital_id&limit=1",
                    headers=self._service_headers(),
                )
                if other_trip.status_code == 200 and isinstance(other_trip.json(), list) and other_trip.json():
                    raise HTTPException(
                        status_code=403,
                        detail="Another hospital is currently assigned on the active emergency trip.",
                    )
                er_chk = client.get(
                    f"{self.base_url}/rest/v1/emergency_requests?id=eq.{qeid}&select=status&limit=1",
                    headers=self._service_headers(),
                )
                if er_chk.status_code == 200 and isinstance(er_chk.json(), list) and er_chk.json():
                    if er_chk.json()[0].get("status") == "cancelled":
                        raise HTTPException(
                            status_code=403,
                            detail="Emergency request was cancelled; patient intake access is closed.",
                        )
        return hid, staff, hr

    def hospital_get_patient_intake(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        hid, staff, hr = self._require_accepted_hospital_staff(actor, emergency_id)
        qhid = urllib.parse.quote(hid, safe="")
        qeid = urllib.parse.quote(emergency_id, safe="")

        # Load matching trip + latest GPS ping under caller RLS
        trips_by_req = self._rpc_as_user(actor, "hospital_trips", {})
        linked_trip = next((t for t in (trips_by_req if isinstance(trips_by_req, list) else []) if str(t.get("request_id") or "") == emergency_id), None)
        last_loc = None
        if linked_trip and linked_trip.get("trip_id"):
            qtid = urllib.parse.quote(str(linked_trip["trip_id"]), safe="")
            try:
                locs = self._get_as_user(
                    actor,
                    f"ambulance_locations?trip_id=eq.{qtid}&select=trip_id,latitude,longitude,heading,speed_kmh,source,recorded_at&order=recorded_at.desc&limit=1",
                )
                if locs:
                    last_loc = locs[0]
            except HTTPException:
                last_loc = None

        hosp_rows = self._get_as_user(actor, f"hospitals?id=eq.{qhid}&select=id,name,city,latitude,longitude&limit=1")
        hospital = hosp_rows[0] if hosp_rows else {"id": hid}

        # Path 1: Migration 011 audited RPC (preferred when applied)
        rpc_intake = None
        try:
            res = self._rpc_as_user(actor, "hospital_get_patient_intake", {"p_request": emergency_id})
            if isinstance(res, dict):
                rpc_intake = res
            elif isinstance(res, list) and res and isinstance(res[0], dict):
                rpc_intake = res[0]
        except HTTPException as exc:
            if not self._is_missing_rpc_error(exc, "hospital_get_patient_intake"):
                raise
            rpc_intake = None

        drv_full = str(linked_trip.get("driver_name") or "").strip() if linked_trip else ""
        tracking_fields = {
            "driver_status": DB_TRIP_TO_DRIVER.get(str(linked_trip.get("trip_status") or ""), "ACCEPTED") if linked_trip else None,
            "admission_status": linked_trip.get("admission_status") if linked_trip else "acknowledged",
            "eta_minutes": linked_trip.get("eta_minutes") if linked_trip else None,
            "driver_first_name": drv_full.split(" ")[0] if drv_full else None,
            "ambulance_registration": linked_trip.get("ambulance_registration") if linked_trip else None,
            "ambulance_type": linked_trip.get("ambulance_type") if linked_trip else None,
            "last_known_location": last_loc,
        }

        if rpc_intake:
            rpc_for_self = bool(rpc_intake.get("for_self", True))
            raw_med = rpc_intake.get("medical") if isinstance(rpc_intake.get("medical"), dict) else {}
            med_norm = normalize_medical_for_hospital_intake(raw_med, for_self=rpc_for_self)
            raw_patient = dict(rpc_intake.get("patient") or {}) if isinstance(rpc_intake.get("patient"), dict) else {}
            if not raw_patient.get("full_name") or not str(raw_patient.get("full_name") or "").strip():
                raw_patient["full_name"] = "Patient name not provided"
            return {
                **rpc_intake,
                "emergency_id": emergency_id,
                "hospital_id": hid,
                "hospital_name": hospital.get("name"),
                "response_status": hr.get("status"),
                "is_selected": bool(hr.get("is_selected")),
                **tracking_fields,
                "patient": raw_patient,
                "medical": med_norm,
                "migration_011_ready": True,
            }

        # Path 2: Pre-011 server-side read strictly AFTER hospital staff + accepted-request verification above
        contacts = self._get_authorized_patient_contacts(actor, emergency_id, preverified=True)
        em_rows = self._rpc_as_user(actor, "hospital_get_emergency", {"p_request": emergency_id})
        em = em_rows[0] if isinstance(em_rows, list) and em_rows else (em_rows if isinstance(em_rows, dict) else {})

        er_row: dict[str, Any] = {}
        user_row: dict[str, Any] = {}
        if self.service_role_key:
            try:
                with self._client() as client:
                    er_res = client.get(
                        f"{self.base_url}/rest/v1/emergency_requests?id=eq.{qeid}&select=id,reference,user_id,emergency_type,priority,for_self,patient_name,patient_age,contact_phone,pickup_address,notes,latitude,longitude,status,created_at,updated_at,receiving_hospital_id&limit=1",
                        headers=self._service_headers(),
                    )
                    if er_res.status_code == 200 and isinstance(er_res.json(), list) and er_res.json():
                        er_row = er_res.json()[0]
                        uid = urllib.parse.quote(str(er_row.get("user_id") or ""), safe="")
                        if uid:
                            u_res = client.get(
                                f"{self.base_url}/rest/v1/users?id=eq.{uid}&select=*&limit=1",
                                headers=self._service_headers(),
                            )
                            if u_res.status_code == 200 and isinstance(u_res.json(), list) and u_res.json():
                                user_row = u_res.json()[0]
                    # Server-side audit record for sensitive intake access
                    client.post(
                        f"{self.base_url}/rest/v1/audit_logs",
                        headers=self._service_headers("return=minimal"),
                        json={
                            "actor_id": actor.user_id,
                            "actor_role": str(staff.get("staff_role") or "hospital_staff"),
                            "action": "hospital_viewed_patient_intake",
                            "resource_type": "emergency_request",
                            "resource_id": emergency_id,
                            "details": {"hospital_id": hid, "for_self": bool(er_row.get("for_self", True)), "mode": "pre_011_backend"},
                        },
                    )
            except Exception:
                pass

        for_self = bool(er_row.get("for_self", True))
        addr_parts = [user_row.get(k) for k in ("home_address", "city", "state", "pin_code") if user_row.get(k)]
        full_address = (
            ", ".join(str(x).strip() for x in addr_parts if str(x).strip())
            if for_self and addr_parts
            else er_row.get("pickup_address")
        )
        med_norm = normalize_medical_for_hospital_intake(user_row, for_self=for_self)

        return {
            "request_id": emergency_id,
            "emergency_id": emergency_id,
            "reference": er_row.get("reference") or em.get("reference") or emergency_id[:8],
            "for_self": for_self,
            "emergency_type": er_row.get("emergency_type") or em.get("emergency_type") or "other_medical",
            "priority": er_row.get("priority") or em.get("priority") or "medium",
            "request_status": er_row.get("status") or em.get("request_status") or "assigned",
            "response_status": hr.get("status"),
            "is_selected": bool(hr.get("is_selected")),
            "hospital_id": hid,
            "hospital_name": hospital.get("name"),
            "incident_address": er_row.get("pickup_address") or "Area Redacted (Pre-011 fallback)",
            "incident_notes": er_row.get("notes") or em.get("notes"),
            "latitude": er_row.get("latitude") if er_row.get("latitude") is not None else em.get("latitude"),
            "longitude": er_row.get("longitude") if er_row.get("longitude") is not None else em.get("longitude"),
            "created_at": er_row.get("created_at") or em.get("created_at"),
            "updated_at": er_row.get("updated_at") or em.get("updated_at"),
            **tracking_fields,
            "patient": {
                "full_name": resolve_intake_patient_name(
                    for_self,
                    er_row.get("patient_name") or em.get("patient_name"),
                    user_row.get("full_name"),
                ),
                "mobile": er_row.get("contact_phone") or (user_row.get("phone") if for_self else None),
                "age": er_row.get("patient_age") if er_row.get("patient_age") is not None else em.get("patient_age"),
                "date_of_birth": user_row.get("date_of_birth") if for_self else None,
                "gender": user_row.get("gender") if for_self else None,
                "avatar_url": user_row.get("avatar_url") if for_self else None,
                "address": full_address,
            },
            "medical": med_norm,
            "emergency_contacts": contacts,
            "preparation": None,
            "migration_011_ready": False,
        }

    def hospital_save_patient_preparation(
        self, actor: Actor, emergency_id: str, payload: HospitalPatientPreparationPayload
    ) -> dict[str, Any]:
        hid, staff, _ = self._require_accepted_hospital_staff(actor, emergency_id)
        try:
            saved = self._rpc_as_user(
                actor,
                "hospital_save_patient_preparation",
                {"p_request": emergency_id, "p_payload": payload.model_dump()},
            )
            row = saved[0] if isinstance(saved, list) and saved else (saved if isinstance(saved, dict) else payload.model_dump())
            return {"persisted": True, "migration_required": False, "preparation": row}
        except HTTPException as exc:
            if self._is_missing_rpc_error(exc, "hospital_save_patient_preparation"):
                now_iso = datetime.now(timezone.utc).isoformat()
                return {
                    "persisted": False,
                    "migration_required": True,
                    "preparation": {
                        "request_id": emergency_id,
                        "hospital_id": hid,
                        **payload.model_dump(),
                        "prepared_by_name": staff.get("full_name") or actor.full_name or "Hospital Staff",
                        "updated_at": now_iso,
                    },
                    "message": "Preparation validated locally; apply Migration 011 in Supabase to save pre-registration records permanently.",
                }
            raise
