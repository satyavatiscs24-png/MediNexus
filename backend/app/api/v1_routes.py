from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status

from app.core.auth import Actor, authenticate_websocket, get_current_actor, require_roles
from app.services.hospital_matching import tiered_nearby_hospitals
from app.schemas.domain import (
    AdminDriverSuspensionPayload,
    CitizenMedicalProfilePayload,
    CitizenPersonalProfilePayload,
    DispatcherReassignTripPayload,
    DriverAdvanceStatusPayload,
    DriverLocationPayload,
    DriverOnlinePayload,
    DriverRespondPayload,
    EmergencyContactUpsertPayload,
    EmergencyCreateRequest,
    EquipmentChecklistPayload,
    EquipmentMaintenanceCreatePayload,
    HandoffCancelPayload,
    HospitalAdmissionAdvancePayload,
    HospitalAvailabilityUpdatePayload,
    HospitalBedUpdatePayload,
    HospitalEquipmentUpdatePayload,
    HospitalPatientPreparationPayload,
    HospitalReadinessUpdatePayload,
    HospitalRegistrationPayload,
    HospitalResponsePayload,
    HospitalSpecialistUpdatePayload,
    VehicleIssuePayload,
    VerificationAppealPayload,
    VerificationDecisionPayload,
    VerificationEvaluatePayload,
    VerificationSubmitPayload,
)
from app.services.store import get_store
from app.ws.manager import hub

v1_router = APIRouter(prefix="/api/v1", tags=["lifesaver-v1"])
ws_router = APIRouter(tags=["websocket-telemetry"])


# --- Shared Emergency Lifecycle (User -> Backend -> Driver + Hospital) ------------------------------

@v1_router.post("/emergencies", status_code=status.HTTP_201_CREATED)
async def create_emergency(
    payload: EmergencyCreateRequest,
    actor: Actor = Depends(require_roles("citizen")),
) -> dict:
    snap = get_store().create_emergency(actor, payload)
    for did in snap.get("notified_driver_ids", []):
        await hub.broadcast(f"driver:{did}", {"event": "new_emergency_offer", "emergency_id": snap["id"], "reference": snap["reference"], "priority": snap["priority"]})
    for hid in snap.get("notified_hospital_ids", []):
        await hub.broadcast(f"hospital:{hid}", {"event": "incoming_emergency_alert", "emergency_id": snap["id"], "reference": snap["reference"], "priority": snap["priority"]})
    await hub.broadcast("admin:monitor", {"event": "emergency_created", "emergency_id": snap["id"], "reference": snap["reference"]})
    return snap


@v1_router.get("/emergencies/{emergency_id}")
def get_emergency(
    emergency_id: str,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().get_emergency_snapshot(actor, emergency_id)


# --- Citizen Profile & Prioritized Emergency Contacts (Phases 3-4) ----------------------------------

@v1_router.get("/citizen/profile")
def citizen_get_profile(actor: Actor = Depends(get_current_actor)) -> dict:
    return get_store().citizen_get_profile(actor)


@v1_router.put("/citizen/profile")
def citizen_update_profile(
    payload: CitizenPersonalProfilePayload,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().citizen_update_profile(actor, payload)


@v1_router.get("/citizen/emergency-contacts")
def citizen_list_emergency_contacts(actor: Actor = Depends(get_current_actor)) -> dict:
    return {"contacts": get_store().citizen_list_emergency_contacts(actor)}


@v1_router.post("/citizen/emergency-contacts", status_code=status.HTTP_201_CREATED)
def citizen_add_emergency_contact(
    payload: EmergencyContactUpsertPayload,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().citizen_add_emergency_contact(actor, payload)


@v1_router.put("/citizen/emergency-contacts/{contact_id}")
def citizen_update_emergency_contact(
    contact_id: str,
    payload: EmergencyContactUpsertPayload,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().citizen_update_emergency_contact(actor, contact_id, payload)


@v1_router.delete("/citizen/emergency-contacts/{contact_id}")
def citizen_delete_emergency_contact(
    contact_id: str,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().citizen_delete_emergency_contact(actor, contact_id)


@v1_router.get("/citizen/medical-profile")
def citizen_get_medical_profile(actor: Actor = Depends(get_current_actor)) -> dict:
    return get_store().citizen_get_medical_profile(actor)


@v1_router.put("/citizen/medical-profile")
def citizen_update_medical_profile(
    payload: CitizenMedicalProfilePayload,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().citizen_update_medical_profile(actor, payload)


# --- Driver App Endpoints ---------------------------------------------------------------------------

@v1_router.put("/driver/availability")
def driver_set_availability(
    payload: DriverOnlinePayload,
    actor: Actor = Depends(require_roles("driver")),
) -> dict:
    return get_store().driver_set_online(actor, payload.is_online, payload.latitude, payload.longitude, payload.source)


@v1_router.get("/driver/offers")
def driver_list_offers(actor: Actor = Depends(require_roles("driver"))) -> dict:
    return {"offers": get_store().driver_list_offers(actor)}


@v1_router.get("/driver/trips")
def driver_list_trips(actor: Actor = Depends(require_roles("driver"))) -> dict:
    return {"trips": get_store().driver_list_trips(actor)}


@v1_router.post("/driver/emergencies/{emergency_id}/respond")
async def driver_respond_offer(
    emergency_id: str,
    payload: DriverRespondPayload,
    actor: Actor = Depends(require_roles("driver")),
) -> dict:
    res = get_store().driver_respond(actor, emergency_id, payload.accept, payload.reason)
    if res.get("claimed"):
        for other_did in res.get("cancelled_offer_driver_ids", []):
            await hub.broadcast(f"driver:{other_did}", {"event": "offer_taken", "emergency_id": emergency_id})
        await hub.broadcast(f"tracking:{emergency_id}", {"event": "driver_assigned", "emergency_id": emergency_id, "driver_status": "ACCEPTED"})
    return res


@v1_router.post("/driver/emergencies/{emergency_id}/status")
async def driver_update_status(
    emergency_id: str,
    payload: DriverAdvanceStatusPayload,
    actor: Actor = Depends(require_roles("driver")),
) -> dict:
    res = get_store().driver_advance_status(actor, emergency_id, payload)
    await hub.broadcast(f"tracking:{emergency_id}", {"event": "status_updated", "emergency_id": emergency_id, "driver_status": res.get("driver_status")})
    if res.get("hospital_id"):
        await hub.broadcast(
            f"hospital:{res['hospital_id']}",
            {"event": "incoming_trip_updated", "emergency_id": emergency_id, "driver_status": res.get("driver_status"), "admission_status": res.get("admission_status")},
        )
    await hub.broadcast("admin:monitor", {"event": "emergency_status_updated", "emergency_id": emergency_id, "driver_status": res.get("driver_status")})
    return res


@v1_router.post("/driver/location")
async def driver_stream_location(
    payload: DriverLocationPayload,
    actor: Actor = Depends(require_roles("driver")),
) -> dict:
    res = get_store().record_location(actor, payload)
    await hub.broadcast(f"tracking:{payload.emergency_id}", {"event": "location_update", **res})
    await hub.broadcast("admin:monitor", {"event": "fleet_location_update", **res})
    return res


@v1_router.post("/driver/equipment-check")
def driver_submit_checklist(
    payload: EquipmentChecklistPayload,
    actor: Actor = Depends(require_roles("driver")),
) -> dict:
    return get_store().driver_submit_equipment_check(actor, payload)


@v1_router.post("/driver/vehicle-issues")
def driver_report_vehicle_issue(
    payload: VehicleIssuePayload,
    actor: Actor = Depends(require_roles("driver")),
) -> dict:
    return get_store().driver_report_issue(actor, payload)


# --- Hospital Web Portal Endpoints ------------------------------------------------------------------

@v1_router.post("/hospitals/register", status_code=status.HTTP_201_CREATED)
async def register_hospital(payload: HospitalRegistrationPayload) -> dict:
    res = get_store().register_hospital(payload)
    await hub.broadcast(
        "admin:monitor",
        {
            "event": "hospital_registration_submitted",
            "hospital_id": res.get("hospital_id"),
            "application_id": res.get("application_id"),
            "hospital_name": res.get("hospital_name"),
        },
    )
    return res


@v1_router.get("/hospital/registration-status")
def hospital_registration_status(actor: Actor = Depends(get_current_actor)) -> dict:
    return get_store().get_hospital_registration_status(actor)


@v1_router.get("/hospital/dashboard")
def hospital_dashboard(
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    return get_store().get_hospital_dashboard(actor)


@v1_router.get("/hospital/notifications")
def hospital_notifications(
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    return {"notifications": get_store().hospital_list_notifications(actor)}


@v1_router.patch("/hospital/notifications/{notification_id}/read")
def hospital_mark_notification_read(
    notification_id: str,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    return get_store().hospital_mark_notification_read(actor, notification_id)


@v1_router.post("/hospital/emergencies/{emergency_id}/respond")
async def hospital_respond(
    emergency_id: str,
    payload: HospitalResponsePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_respond(actor, emergency_id, payload)
    await hub.broadcast(f"tracking:{emergency_id}", {"event": "hospital_updated", "emergency_id": emergency_id, "hospital_id": res.get("hospital_id"), "admission_status": res.get("admission_status")})
    if actor.hospital_id:
        await hub.broadcast(f"hospital:{actor.hospital_id}", {"event": "hospital_request_updated", "emergency_id": emergency_id, "accept": payload.accept})
    return res


@v1_router.post("/hospital/emergencies/{emergency_id}/acknowledge")
async def hospital_acknowledge_emergency(
    emergency_id: str,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_acknowledge(actor, emergency_id)
    await hub.broadcast(f"tracking:{emergency_id}", {"event": "hospital_acknowledged", "emergency_id": emergency_id, "admission_status": res.get("admission_status")})
    if actor.hospital_id:
        await hub.broadcast(f"hospital:{actor.hospital_id}", {"event": "incoming_trip_updated", "emergency_id": emergency_id, "admission_status": res.get("admission_status")})
    return res


@v1_router.post("/hospital/emergencies/{emergency_id}/admission")
async def hospital_advance_admission(
    emergency_id: str,
    payload: HospitalAdmissionAdvancePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_advance_admission(actor, emergency_id, payload.action)
    await hub.broadcast(f"tracking:{emergency_id}", {"event": "hospital_updated", "emergency_id": emergency_id, "admission_status": res.get("admission_status"), "driver_status": res.get("driver_status")})
    if actor.hospital_id:
        await hub.broadcast(f"hospital:{actor.hospital_id}", {"event": "incoming_trip_updated", "emergency_id": emergency_id, "admission_status": res.get("admission_status")})
    return res


@v1_router.post("/hospital/emergencies/{emergency_id}/handoff")
async def hospital_handoff(
    emergency_id: str,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_confirm_handoff(actor, emergency_id)
    await hub.broadcast(f"tracking:{emergency_id}", {"event": "handoff_completed", "emergency_id": emergency_id, "driver_status": "COMPLETED"})
    if actor.hospital_id:
        await hub.broadcast(f"hospital:{actor.hospital_id}", {"event": "handoff_completed", "emergency_id": emergency_id})
    return res


@v1_router.get("/hospital/emergencies/{emergency_id}/intake")
def hospital_get_patient_intake(
    emergency_id: str,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    return get_store().hospital_get_patient_intake(actor, emergency_id)


@v1_router.put("/hospital/emergencies/{emergency_id}/preparation")
async def hospital_save_patient_preparation(
    emergency_id: str,
    payload: HospitalPatientPreparationPayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_save_patient_preparation(actor, emergency_id, payload)
    if actor.hospital_id:
        await hub.broadcast(
            f"hospital:{actor.hospital_id}",
            {
                "event": "patient_preparation_updated",
                "emergency_id": emergency_id,
                "preparation_status": (res.get("preparation") or {}).get("preparation_status") or payload.preparation_status,
            },
        )
    return res


@v1_router.put("/hospital/{hospital_id}/beds")
async def hospital_update_beds(
    hospital_id: str,
    payload: HospitalBedUpdatePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_update_beds(actor, hospital_id, payload)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "beds_updated", "hospital_id": hospital_id})
    return res


@v1_router.put("/hospital/{hospital_id}/equipment")
async def hospital_update_equipment(
    hospital_id: str,
    payload: HospitalEquipmentUpdatePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_update_equipment(actor, hospital_id, payload)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "equipment_updated", "hospital_id": hospital_id})
    return res


@v1_router.delete("/hospital/{hospital_id}/equipment/{equipment_id}")
async def hospital_delete_equipment(
    hospital_id: str,
    equipment_id: str,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_delete_or_deactivate_equipment(actor, hospital_id, equipment_id)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "equipment_updated", "hospital_id": hospital_id, "equipment_id": equipment_id})
    return res


@v1_router.put("/hospital/{hospital_id}/specialists")
async def hospital_upsert_specialist(
    hospital_id: str,
    payload: HospitalSpecialistUpdatePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_upsert_specialist(actor, hospital_id, payload)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "specialists_updated", "hospital_id": hospital_id})
    return res


@v1_router.delete("/hospital/{hospital_id}/specialists/{specialist_id}")
async def hospital_delete_specialist(
    hospital_id: str,
    specialist_id: str,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_delete_specialist(actor, hospital_id, specialist_id)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "specialists_updated", "hospital_id": hospital_id, "specialist_id": specialist_id})
    return res


@v1_router.post("/hospital/{hospital_id}/equipment/{equipment_id}/maintenance")
async def hospital_log_maintenance(
    hospital_id: str,
    equipment_id: str,
    payload: EquipmentMaintenanceCreatePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_log_equipment_maintenance(actor, hospital_id, equipment_id, payload)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "equipment_updated", "hospital_id": hospital_id, "equipment_id": equipment_id})
    return res


@v1_router.put("/hospital/{hospital_id}/readiness")
async def hospital_update_readiness(
    hospital_id: str,
    payload: HospitalReadinessUpdatePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_update_readiness(actor, hospital_id, payload)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "readiness_updated", "hospital_id": hospital_id})
    return res


@v1_router.put("/hospital/{hospital_id}/availability")
async def hospital_set_availability(
    hospital_id: str,
    payload: HospitalAvailabilityUpdatePayload,
    actor: Actor = Depends(require_roles("hospital_staff")),
) -> dict:
    res = get_store().hospital_set_availability(actor, hospital_id, payload)
    await hub.broadcast(f"hospital:{hospital_id}", {"event": "availability_updated", "hospital_id": hospital_id, "is_accepting_emergencies": res["is_accepting_emergencies"]})
    return res


@v1_router.get("/hospitals/public-availability")
def list_public_hospital_availability(
    hospital_id: str | None = None,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    store = get_store()
    # SupabasePostgresRepository requires actor JWT for RLS RPC; SqliteTestStore accepts optional hospital_id
    if hasattr(store, "_rpc_as_user"):
        items = store.list_public_hospital_availability(actor, hospital_id)
    else:
        items = store.list_public_hospital_availability(hospital_id)
    return {"hospitals": items}


@v1_router.get("/hospitals/choices")
def list_hospital_choices(actor: Actor = Depends(get_current_actor)) -> dict:
    return {"hospitals": get_store().list_hospital_choices(actor)}


@v1_router.get("/hospitals/nearby")
def list_nearby_suitable_hospitals(
    latitude: float = Query(ge=-90, le=90),
    longitude: float = Query(ge=-180, le=180),
    emergency_type: str = Query(default="other_medical"),
    priority: str | None = Query(default=None),
) -> dict:
    prio_map = {
        "heart_breathing": "critical",
        "burns_fire": "high",
        "accident_injury": "high",
        "pregnancy": "high",
        "other_medical": "medium",
    }
    resolved_prio = priority or prio_map.get(emergency_type, "medium")
    hospitals = get_store().list_public_hospital_directory()
    return tiered_nearby_hospitals(
        hospitals,
        latitude,
        longitude,
        emergency_type=emergency_type,
        priority=resolved_prio,
    )


@v1_router.get("/public/hospitals")
def list_public_hospitals_directory(hospital_id: str | None = None) -> dict:
    return {"hospitals": get_store().list_public_hospital_directory(hospital_id)}


@v1_router.get("/public/hospitals/{hospital_id}")
def get_public_hospital_directory_item(hospital_id: str) -> dict:
    items = get_store().list_public_hospital_directory(hospital_id)
    if not items:
        raise HTTPException(status_code=404, detail="Verified hospital not found")
    return {"hospital": items[0]}


# --- Applicant Verification Submission & Appeal (Cannot Self-Approve) -----------------------------

@v1_router.post("/verification/submit", status_code=status.HTTP_201_CREATED)
def submit_verification_application(
    payload: VerificationSubmitPayload,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().submit_verification_application(
        actor, payload.subject_type, payload.subject_id, payload.application_id, payload.extracted_data
    )


@v1_router.post("/verification/{record_id}/appeal")
def appeal_verification_record(
    record_id: str,
    payload: VerificationAppealPayload,
    actor: Actor = Depends(get_current_actor),
) -> dict:
    return get_store().appeal_verification(actor, record_id, payload.appeal_note)


# --- Dispatcher Endpoint (Explicit Least Privilege: NO Admin Access) --------------------------------

@v1_router.get("/dispatch/emergencies/{emergency_id}")
def dispatcher_view_emergency(
    emergency_id: str,
    actor: Actor = Depends(require_roles("dispatcher")),
) -> dict:
    return get_store().get_emergency_snapshot(actor, emergency_id)


@v1_router.post("/dispatch/emergencies/{emergency_id}/reassign")
async def dispatcher_reassign_emergency(
    emergency_id: str,
    payload: DispatcherReassignTripPayload,
    actor: Actor = Depends(require_roles("dispatcher")),
) -> dict:
    res = get_store().dispatcher_reassign_trip(actor, emergency_id, payload.reason, payload.new_driver_id)
    await hub.broadcast(f"tracking:{emergency_id}", {"event": "trip_reassigned", "emergency_id": emergency_id, **res})
    return res


@v1_router.post("/handoffs/{handoff_id}/confirm")
async def confirm_patient_handoff(
    handoff_id: str,
    actor: Actor = Depends(require_roles("dispatcher", "driver")),
) -> dict:
    res = get_store().confirm_patient_handoff(actor, handoff_id)
    eid = res.get("request_id") or res.get("emergency_id")
    if eid:
        await hub.broadcast(f"tracking:{eid}", {"event": "handoff_confirmed", "emergency_id": eid, **res})
    return res


@v1_router.post("/dispatch/handoffs/{handoff_id}/cancel")
async def dispatcher_cancel_patient_handoff(
    handoff_id: str,
    payload: HandoffCancelPayload,
    actor: Actor = Depends(require_roles("dispatcher")),
) -> dict:
    res = get_store().cancel_patient_handoff(actor, handoff_id, payload.reason)
    eid = res.get("request_id") or res.get("emergency_id")
    if eid:
        await hub.broadcast(f"tracking:{eid}", {"event": "handoff_cancelled", "emergency_id": eid, **res})
    return res


# --- Admin Portal Endpoints (STRICT ADMIN ONLY — Dispatcher Forbidden 403) --------------------------

@v1_router.get("/admin/verifications")
def admin_list_verifications(
    outcome: str | None = None,
    actor: Actor = Depends(require_roles("admin")),
) -> dict:
    return {"items": get_store().admin_list_verifications(actor, outcome) if hasattr(get_store(), "_rpc_as_user") else get_store().admin_list_verifications(outcome)}


@v1_router.post("/admin/applications/{application_id}/decide")
def admin_decide_application(
    application_id: str,
    payload: VerificationDecisionPayload,
    actor: Actor = Depends(require_roles("admin")),
) -> dict:
    if payload.decision == "appeal_requested":
        raise HTTPException(status_code=400, detail="Use verification record endpoint for appeal requests")
    return get_store().admin_decide_application(actor, application_id, payload.decision == "approved", payload.note)


@v1_router.post("/admin/verification/evaluate")
def admin_evaluate_verification(
    payload: VerificationEvaluatePayload,
    actor: Actor = Depends(require_roles("admin")),
) -> dict:
    return get_store().evaluate_verification(actor, payload.subject_type, payload.subject_id, payload.application_id, payload.submitted_fields)


@v1_router.post("/admin/verification/{record_id}/decide")
def admin_decide_verification(
    record_id: str,
    payload: VerificationDecisionPayload,
    actor: Actor = Depends(require_roles("admin")),
) -> dict:
    return get_store().admin_decide_verification(actor, record_id, payload.decision, payload.note)


@v1_router.get("/admin/audit-logs")
def admin_audit_logs(actor: Actor = Depends(require_roles("admin"))) -> dict:
    store = get_store()
    logs = store.list_audit_logs(actor) if hasattr(store, "_rpc_as_user") else store.list_audit_logs()
    return {"logs": logs}


@v1_router.get("/admin/overview")
def admin_operations_overview(actor: Actor = Depends(require_roles("admin"))) -> dict:
    return get_store().admin_get_operations_overview(actor)


@v1_router.post("/admin/drivers/{driver_id}/suspension")
async def admin_set_driver_suspension(
    driver_id: str,
    payload: AdminDriverSuspensionPayload,
    actor: Actor = Depends(require_roles("admin")),
) -> dict:
    res = get_store().admin_set_driver_suspension(actor, driver_id, payload.is_suspended, payload.reason)
    await hub.broadcast(f"driver:{driver_id}", {"event": "driver_account_updated", "is_suspended": payload.is_suspended})
    await hub.broadcast("admin:monitor", {"event": "driver_suspension_updated", "driver_id": driver_id, "is_suspended": payload.is_suspended})
    return res


# --- WebSocket Endpoints ----------------------------------------------------------------------------

@ws_router.websocket("/ws/tracking/{emergency_id}")
async def ws_tracking(websocket: WebSocket, emergency_id: str) -> None:
    try:
        actor = authenticate_websocket(websocket)
        # Reuses strict role/ownership authorization before accepting socket stream
        get_store().get_emergency_snapshot(actor, emergency_id)
    except HTTPException:
        await websocket.close(code=1008)
        return

    room = f"tracking:{emergency_id}"
    await hub.connect(room, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(room, websocket)


@ws_router.websocket("/ws/alerts/{channel}")
async def ws_role_alerts(websocket: WebSocket, channel: str) -> None:
    try:
        actor = authenticate_websocket(websocket)
        if channel.startswith("driver:") and ("driver" not in actor.roles or channel != f"driver:{actor.user_id}"):
            raise HTTPException(status_code=403, detail="Forbidden")
        elif channel.startswith("hospital:") and ("hospital_staff" not in actor.roles or channel != f"hospital:{actor.hospital_id}"):
            raise HTTPException(status_code=403, detail="Forbidden")
        elif channel == "admin:monitor" and "admin" not in actor.roles:
            raise HTTPException(status_code=403, detail="Admin only")
    except HTTPException:
        await websocket.close(code=1008)
        return

    await hub.connect(channel, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(channel, websocket)
