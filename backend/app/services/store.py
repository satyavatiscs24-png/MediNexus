"""
Thread-safe SQLite coordination store for local development & automated integration tests.
Mirrors migrations 001-007 constraints (single active request per citizen, atomic driver claim,
single confirmed receiving hospital lock, strict least-privilege projections, and audit logs).
"""
from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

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
    HospitalAvailabilityUpdatePayload,
    HospitalBedUpdatePayload,
    HospitalEquipmentUpdatePayload,
    HospitalPatientPreparationPayload,
    HospitalReadinessUpdatePayload,
    HospitalRegistrationPayload,
    HospitalResponsePayload,
    HospitalSpecialistUpdatePayload,
    VehicleIssuePayload,
)
from app.services.hospital_matching import evaluate_hospital_request_fit
from app.services.verification import evaluate_application_verification

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "REQUEST_RECEIVED": {"ACCEPTED", "CANCELLED"},
    "ACCEPTED": {"EN_ROUTE_TO_PATIENT", "CANCELLED"},
    "EN_ROUTE_TO_PATIENT": {"ARRIVED_AT_PICKUP", "CANCELLED"},
    "ARRIVED_AT_PICKUP": {"PATIENT_ONBOARD", "CANCELLED"},
    "PATIENT_ONBOARD": {"EN_ROUTE_TO_HOSPITAL"},
    "EN_ROUTE_TO_HOSPITAL": {"ARRIVED_AT_HOSPITAL"},
    "ARRIVED_AT_HOSPITAL": {"HANDOFF_COMPLETED", "COMPLETED"},
    "HANDOFF_COMPLETED": {"COMPLETED"},
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _priority_for_type(emergency_type: str) -> str:
    if emergency_type == "heart_breathing":
        return "critical"
    if emergency_type in {"accident_injury", "pregnancy", "burns_fire"}:
        return "high"
    return "medium"


_MIGRATION_006_MEDICAL_DEFAULTS = {
    "blood_group": "O+",
    "allergies": "None recorded",
    "chronic_conditions": "None",
}


def resolve_intake_patient_name(for_self: bool, request_patient_name: Any, account_full_name: Any = None) -> str:
    """Resolve intake patient name without ever leaking account holder name when for_self is false."""
    clean_req = str(request_patient_name or "").strip()
    if clean_req and clean_req != "Patient name not provided":
        return clean_req
    if for_self:
        clean_acc = str(account_full_name or "").strip()
        if clean_acc and clean_acc != "Patient name not provided":
            return clean_acc
    return "Patient name not provided"


def normalize_medical_for_hospital_intake(raw_user: dict[str, Any] | None, for_self: bool = True) -> dict[str, Any]:
    """
    Distinguishes citizen-provided medical details from Migration 006 column defaults so
    unverified defaults ('O+', 'None recorded', 'None') are NEVER presented as verified patient info.
    """
    if not for_self:
        return {
            "available": False,
            "verified_by_citizen": False,
            "verification_state": "third_party_request",
            "reason": "Emergency submitted for another person; account-holder medical record is not applied.",
            "blood_group": None,
            "allergies": None,
            "chronic_conditions": None,
            "current_medications": None,
            "medical_notes": None,
            "height_cm": None,
            "weight_kg": None,
            "resting_heart_rate": None,
            "medical_profile_updated_at": None,
        }

    u = raw_user or {}
    updated_at = u.get("medical_profile_updated_at")
    raw_bg = str(u.get("blood_group") or "").strip() or None
    raw_alg = str(u.get("allergies") or "").strip() or None
    raw_cond = str(u.get("chronic_conditions") or "").strip() or None
    raw_meds = str(u.get("current_medications") or "").strip() or None
    raw_notes = str(u.get("medical_notes") or "").strip() or None
    height_cm = u.get("height_cm")
    weight_kg = u.get("weight_kg")
    resting_hr = u.get("resting_heart_rate")

    has_extra_values = any(v is not None for v in (raw_meds, raw_notes, height_cm, weight_kg, resting_hr))
    customized_core = (
        (raw_bg is not None and raw_bg != _MIGRATION_006_MEDICAL_DEFAULTS["blood_group"])
        or (raw_alg is not None and raw_alg != _MIGRATION_006_MEDICAL_DEFAULTS["allergies"])
        or (raw_cond is not None and raw_cond != _MIGRATION_006_MEDICAL_DEFAULTS["chronic_conditions"])
    )

    if updated_at:
        return {
            "available": True,
            "verified_by_citizen": True,
            "verification_state": "verified_citizen_save",
            "reason": None,
            "blood_group": raw_bg,
            "allergies": raw_alg,
            "chronic_conditions": raw_cond,
            "current_medications": raw_meds,
            "medical_notes": raw_notes,
            "height_cm": height_cm,
            "weight_kg": weight_kg,
            "resting_heart_rate": resting_hr,
            "medical_profile_updated_at": updated_at,
        }

    if not has_extra_values and not customized_core:
        # Pure untouched Migration 006 column defaults -> never expose as verified clinical facts
        return {
            "available": False,
            "verified_by_citizen": False,
            "verification_state": "unverified_default_hidden",
            "reason": "Citizen has not saved a medical profile yet (unverified system defaults omitted).",
            "blood_group": None,
            "allergies": None,
            "chronic_conditions": None,
            "current_medications": None,
            "medical_notes": None,
            "height_cm": None,
            "weight_kg": None,
            "resting_heart_rate": None,
            "medical_profile_updated_at": None,
        }

    # Pre-011 citizen customized some fields without medical_profile_updated_at timestamp yet
    return {
        "available": True,
        "verified_by_citizen": False,
        "verification_state": "self_reported_unverified_timestamp",
        "reason": "Self-reported by citizen without medical verification timestamp; confirm clinically on arrival.",
        "blood_group": raw_bg if (raw_bg is not None and raw_bg != _MIGRATION_006_MEDICAL_DEFAULTS["blood_group"]) else None,
        "allergies": raw_alg if raw_alg != _MIGRATION_006_MEDICAL_DEFAULTS["allergies"] else None,
        "chronic_conditions": raw_cond if raw_cond != _MIGRATION_006_MEDICAL_DEFAULTS["chronic_conditions"] else None,
        "current_medications": raw_meds,
        "medical_notes": raw_notes,
        "height_cm": height_cm,
        "weight_kg": weight_kg,
        "resting_heart_rate": resting_hr,
        "medical_profile_updated_at": None,
    }


def compute_hospital_stats(
    capacity: dict[str, Any],
    readiness: dict[str, Any],
    equipment: list[dict[str, Any]],
    requests: list[dict[str, Any]],
    incoming_trips: list[dict[str, Any]],
) -> dict[str, Any]:
    """Derive live KPI totals strictly from persisted hospital records without fabricated metrics."""
    cats = ("general", "emergency", "icu", "isolation", "pediatric")
    total_beds = sum(int(capacity.get(f"{c}_total") or 0) for c in cats)
    available_beds = sum(int(capacity.get(f"{c}_available") or 0) for c in cats)
    occupied_beds = sum(int(capacity.get(f"{c}_occupied") or 0) for c in cats)
    unavailable_beds = int(capacity.get("temporarily_unavailable_beds") or 0)
    icu_total = int(capacity.get("icu_total") or 0)
    icu_occ = int(capacity.get("icu_occupied") or 0)
    icu_util = int(round((icu_occ / icu_total) * 100)) if icu_total > 0 else 0

    pending_reqs = sum(1 for r in requests if r.get("response_status") in {"notified", "reviewing"})
    accepted_reqs = sum(1 for r in requests if r.get("response_status") == "accepted")
    declined_reqs = sum(1 for r in requests if r.get("response_status") in {"declined", "redirected"})

    active_trips = [
        t for t in incoming_trips
        if t.get("request_status") not in {"completed", "cancelled"}
        and t.get("trip_status") not in {"completed", "cancelled", "rejected"}
        and not t.get("cancelled_at")
    ]
    arrived_count = sum(1 for t in active_trips if t.get("admission_status") == "ambulance_arrived" or t.get("driver_status") == "ARRIVED_AT_HOSPITAL")
    admitted_count = sum(1 for t in incoming_trips if t.get("admission_status") == "admitted")
    completed_count = sum(1 for t in incoming_trips if t.get("admission_status") == "completed" or t.get("request_status") == "completed")
    etas = [int(t["eta_minutes"]) for t in active_trips if t.get("eta_minutes") is not None]
    avg_eta = round(sum(etas) / len(etas), 1) if etas else None

    eq_available_units = sum(int(e.get("available_qty") or 0) for e in equipment)
    eq_total_units = sum(int(e.get("total_qty") or 0) for e in equipment)
    eq_maintenance = sum(1 for e in equipment if e.get("status") in {"under_maintenance", "out_of_service"})

    checks = [
        bool(readiness.get("ed_available")),
        bool(readiness.get("icu_ready")),
        bool(readiness.get("oxygen_ready")),
        bool(readiness.get("equipment_ready")),
        int(readiness.get("doctors_available") or 0) >= 1,
        not bool(readiness.get("temporary_overload")),
    ]
    readiness_pct = int(round((sum(1 for c in checks if c) / len(checks)) * 100)) if readiness.get("updated_at") else 0

    type_counts: dict[str, int] = {}
    for r in requests:
        et = str(r.get("emergency_type") or "other_medical")
        type_counts[et] = type_counts.get(et, 0) + 1

    return {
        "total_beds": total_beds,
        "available_beds": available_beds,
        "occupied_beds": occupied_beds,
        "unavailable_beds": unavailable_beds,
        "icu_utilization_pct": icu_util,
        "total_requests": len(requests),
        "pending_requests": pending_reqs,
        "accepted_requests": accepted_reqs,
        "declined_requests": declined_reqs,
        "active_incoming": len(active_trips),
        "arrived_count": arrived_count,
        "admitted_count": admitted_count,
        "completed_count": completed_count,
        "avg_eta_minutes": avg_eta,
        "equipment_available_units": eq_available_units,
        "equipment_total_units": eq_total_units,
        "equipment_maintenance_items": eq_maintenance,
        "doctors_available": int(readiness.get("doctors_available") or 0),
        "nurses_available": int(readiness.get("nurses_available") or 0),
        "readiness_score_pct": readiness_pct,
        "emergency_type_counts": type_counts,
    }


_compute_hospital_stats = compute_hospital_stats


class CoordinationStore:
    def __init__(self, db_path: str | None = None) -> None:
        settings = get_settings()
        self.db_path = db_path or settings.local_db_path
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()
        self._seed_demo_data()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.executescript(
                """
                PRAGMA foreign_keys = ON;
                create table if not exists hospitals (
                  id text primary key,
                  name text not null,
                  hospital_type text default 'multi_specialty',
                  address text not null,
                  city text,
                  state text,
                  pin_code text,
                  phone text,
                  official_email text,
                  website text,
                  latitude real,
                  longitude real,
                  registration_number text,
                  issuing_authority text,
                  registration_valid_until text,
                  verification_status text not null default 'pending',
                  operating_hours text default '24x7',
                  departments_json text not null default '[]',
                  is_accepting_emergencies integer not null default 0,
                  availability_updated_by text,
                  availability_updated_at text,
                  availability_reason text,
                  is_demo integer not null default 0
                );
                create table if not exists app_users (
                  user_id text primary key,
                  full_name text not null,
                  email text not null unique,
                  phone text,
                  date_of_birth text,
                  gender text,
                  avatar_url text,
                  home_address text,
                  city text,
                  state text,
                  pin_code text,
                  blood_group text,
                  height_cm real,
                  weight_kg real,
                  resting_heart_rate integer,
                  allergies text,
                  chronic_conditions text,
                  current_medications text,
                  medical_notes text,
                  medical_profile_updated_at text,
                  created_at text not null
                );
                create table if not exists hospital_patient_preparations (
                  id text primary key,
                  request_id text not null,
                  hospital_id text not null,
                  preparation_status text not null default 'draft',
                  patient_full_name text,
                  patient_mobile text,
                  patient_dob text,
                  patient_age integer,
                  patient_gender text,
                  patient_address text,
                  blood_group text,
                  allergies text,
                  chronic_conditions text,
                  current_medications text,
                  hospital_case_ref text,
                  intake_notes text,
                  missing_fields_json text not null default '[]',
                  prepared_by text,
                  prepared_by_name text,
                  created_at text not null,
                  updated_at text not null,
                  unique(request_id, hospital_id)
                );
                create table if not exists emergency_contacts (
                  id text primary key,
                  user_id text not null,
                  name text not null,
                  relationship text not null default 'Emergency Contact',
                  phone text not null,
                  priority_order integer not null default 1,
                  created_at text not null
                );
                create table if not exists hospital_staff (
                  user_id text primary key,
                  hospital_id text not null references hospitals(id) on delete cascade,
                  full_name text not null default 'Hospital Staff',
                  mobile text not null default '+918000000000',
                  designation text not null default 'Emergency Duty Officer',
                  department text default 'Emergency Department',
                  staff_role text not null default 'emergency_coordinator',
                  is_active integer not null default 1,
                  can_manage_availability integer not null default 0
                );
                create table if not exists hospital_capacity (
                  hospital_id text primary key references hospitals(id) on delete cascade,
                  general_total integer not null default 0,
                  general_available integer not null default 0,
                  general_occupied integer not null default 0,
                  emergency_total integer not null default 0,
                  emergency_available integer not null default 0,
                  emergency_occupied integer not null default 0,
                  icu_total integer not null default 0,
                  icu_available integer not null default 0,
                  icu_occupied integer not null default 0,
                  isolation_total integer not null default 0,
                  isolation_available integer not null default 0,
                  isolation_occupied integer not null default 0,
                  pediatric_total integer not null default 0,
                  pediatric_available integer not null default 0,
                  pediatric_occupied integer not null default 0,
                  temporarily_unavailable_beds integer not null default 0,
                  trauma_available integer not null default 1,
                  trauma_notes text,
                  data_source text not null default 'manual_demo',
                  updated_at text,
                  updated_by text,
                  updated_by_name text
                );
                create table if not exists equipment_maintenance_records (
                  id text primary key,
                  equipment_id text not null references hospital_equipment(id) on delete cascade,
                  hospital_id text not null references hospitals(id) on delete cascade,
                  action text not null,
                  notes text,
                  performed_by text,
                  performed_at text not null
                );
                create table if not exists hospital_equipment (
                  id text primary key,
                  hospital_id text not null references hospitals(id) on delete cascade,
                  name text not null,
                  category text not null,
                  total_qty integer not null default 0,
                  available_qty integer not null default 0,
                  in_use_qty integer not null default 0,
                  out_of_service_qty integer not null default 0,
                  status text not null default 'available',
                  verification_status text not null default 'pending',
                  verified_by text,
                  verified_at text,
                  updated_by_name text,
                  updated_at text not null
                );
                create table if not exists hospital_readiness (
                  hospital_id text primary key references hospitals(id) on delete cascade,
                  ed_available integer not null default 0,
                  doctors_available integer not null default 0,
                  nurses_available integer not null default 0,
                  icu_ready integer not null default 0,
                  oxygen_ready integer not null default 0,
                  equipment_ready integer not null default 0,
                  temporary_overload integer not null default 0,
                  acceptance_status text not null default 'unconfirmed',
                  notes text,
                  updated_by text,
                  updated_at text
                );
                create table if not exists hospital_specialists (
                  id text primary key,
                  hospital_id text not null references hospitals(id) on delete cascade,
                  doctor_name text not null,
                  specialization text not null,
                  is_present integer not null default 1,
                  availability_date text not null,
                  attendance_source text not null default 'manual',
                  biometric_device_ref text,
                  updated_by text,
                  updated_by_name text,
                  updated_at text not null
                );
                create table if not exists user_roles (
                  user_id text not null,
                  role text not null,
                  created_at text not null,
                  primary key (user_id, role)
                );
                create table if not exists drivers (
                  user_id text primary key,
                  full_name text not null,
                  mobile text not null,
                  licence_number text not null,
                  licence_expiry text,
                  ambulance_registration text not null unique,
                  ambulance_type text not null,
                  verification_status text not null default 'pending',
                  is_online integer not null default 0,
                  is_suspended integer not null default 0,
                  suspended_reason text,
                  latitude real,
                  longitude real,
                  location_source text default 'demo',
                  location_updated_at text
                );
                create table if not exists role_applications (
                  id text primary key,
                  user_id text not null,
                  requested_role text not null,
                  status text not null default 'pending',
                  full_name text,
                  mobile text,
                  designation text,
                  department text,
                  hospital_id text,
                  review_note text,
                  reviewed_at text,
                  created_at text not null
                );
                create table if not exists ambulances (
                  id text primary key,
                  driver_id text not null,
                  registration text not null unique,
                  verification_status text not null default 'pending',
                  is_demo integer not null default 0,
                  created_at text not null
                );
                create table if not exists emergency_seq (
                  val integer primary key autoincrement
                );
                create table if not exists emergency_requests (
                  id text primary key,
                  reference text not null unique,
                  user_id text not null,
                  emergency_type text not null,
                  priority text not null,
                  for_self integer not null default 1,
                  patient_name text not null,
                  patient_age integer,
                  contact_phone text not null,
                  pickup_address text not null,
                  latitude real not null,
                  longitude real not null,
                  notes text,
                  request_status text not null default 'submitted',
                  driver_id text,
                  ambulance_id text,
                  driver_status text,
                  hospital_id text,
                  receiving_hospital_id text,
                  reserved_bed_category text,
                  reserved_equipment_id text,
                  reserved_at text,
                  admission_status text,
                  eta_minutes integer,
                  created_at text not null,
                  updated_at text not null
                );
                create unique index if not exists idx_one_active_citizen
                  on emergency_requests(user_id)
                  where request_status in ('submitted', 'assigned', 'en_route', 'arrived');
                create unique index if not exists idx_one_open_driver
                  on emergency_requests(driver_id)
                  where driver_id is not null and request_status in ('assigned', 'en_route', 'arrived');

                create table if not exists trip_handoffs (
                  id text primary key,
                  request_id text not null,
                  from_driver_id text not null,
                  from_ambulance_id text,
                  to_driver_id text not null,
                  to_ambulance_id text,
                  status text not null default 'pending_pickup_handoff',
                  reason text not null,
                  cancellation_reason text,
                  requested_by text not null,
                  confirmed_by text,
                  cancelled_by text,
                  requested_at text not null,
                  confirmed_at text,
                  cancelled_at text
                );
                create unique index if not exists idx_handoffs_pending_trip
                  on trip_handoffs(request_id)
                  where status = 'pending_pickup_handoff';
                create unique index if not exists idx_handoffs_pending_incoming
                  on trip_handoffs(to_driver_id)
                  where status = 'pending_pickup_handoff';

                create table if not exists emergency_offers (
                  request_id text not null,
                  driver_id text not null,
                  status text not null default 'pending',
                  distance_km real not null,
                  eta_minutes integer not null,
                  expires_at text not null,
                  primary key (request_id, driver_id)
                );
                create table if not exists hospital_responses (
                  id text primary key,
                  request_id text not null,
                  hospital_id text not null,
                  status text not null,
                  is_selected integer not null default 0,
                  suggested_hospital_id text,
                  decline_reason text,
                  responded_by text,
                  created_at text default (datetime('now')),
                  responded_at text,
                  unique(request_id, hospital_id)
                );
                create unique index if not exists idx_one_selected_hosp
                  on hospital_responses(request_id)
                  where is_selected = 1;

                create table if not exists driver_locations (
                  id integer primary key autoincrement,
                  emergency_id text not null,
                  driver_id text not null,
                  latitude real not null,
                  longitude real not null,
                  heading real,
                  speed_kmh real,
                  source text not null,
                  recorded_at text not null
                );
                create table if not exists emergency_status_history (
                  id integer primary key autoincrement,
                  emergency_id text not null,
                  from_status text,
                  to_status text not null,
                  actor_id text not null,
                  actor_role text not null,
                  note text,
                  created_at text not null
                );
                create table if not exists notifications (
                  id text primary key,
                  user_id text not null,
                  kind text not null,
                  title text not null,
                  body text not null,
                  emergency_id text,
                  read_at text,
                  created_at text not null
                );
                create table if not exists ambulance_equipment_checks (
                  id text primary key,
                  driver_id text not null,
                  oxygen_ready integer not null,
                  defibrillator_ready integer not null,
                  stretcher_ready integer not null,
                  first_aid_ready integer not null,
                  suction_ready integer not null,
                  monitor_ready integer not null,
                  notes text,
                  checked_at text not null
                );
                create table if not exists vehicle_issue_reports (
                  id text primary key,
                  driver_id text not null,
                  category text not null,
                  severity text not null,
                  description text not null,
                  status text not null default 'open',
                  created_at text not null
                );
                create table if not exists verification_records (
                  id text primary key,
                  subject_type text not null,
                  subject_id text,
                  application_id text,
                  submitted_by text,
                  extracted_data_json text not null,
                  checks_json text not null,
                  ai_confidence real,
                  outcome text not null,
                  reviewer_decision text,
                  reviewer_note text,
                  reviewed_by text,
                  reviewed_at text,
                  created_at text not null
                );
                create table if not exists audit_logs (
                  id integer primary key autoincrement,
                  actor_id text,
                  actor_role text not null,
                  action text not null,
                  resource_type text not null,
                  resource_id text,
                  details_json text not null,
                  created_at text not null
                );
                """
            )
            self._conn.commit()

    def _seed_demo_data(self) -> None:
        now = _now_iso()
        with self._lock:
            existing = self._conn.execute("select count(*) as c from hospitals").fetchone()["c"]
            if existing == 0:
                hospitals = [
                    ("hosp-1", "Demo City General Hospital", "108 Residency Road, Bengaluru", "Bengaluru", "+918022210108", 12.9716, 77.5946, "KA-BLR-HOSP-001"),
                    ("hosp-2", "Demo Riverside Medical Centre", "24 Ulsoor Lake Road, Bengaluru", "Bengaluru", "+918022210204", 12.9810, 77.6120, "KA-BLR-HOSP-002"),
                    ("hosp-3", "Demo Lakeview Trauma Hospital", "72 Richmond Circle, Bengaluru", "Bengaluru", "+918022210309", 12.9565, 77.6010, "KA-BLR-HOSP-003"),
                ]
                for hid, name, addr, city, phone, lat, lon, reg in hospitals:
                    self._conn.execute(
                        "insert into hospitals (id, name, address, city, phone, latitude, longitude, registration_number, departments_json, verification_status, is_accepting_emergencies, is_demo) values (?,?,?,?,?,?,?,?,?,'verified',1,1)",
                        (hid, name, addr, city, phone, lat, lon, reg, '["Emergency & Trauma","ICU","Cardiology","Pediatrics"]'),
                    )
                    self._conn.execute(
                        """insert into hospital_capacity
                           (hospital_id, general_total, general_available, general_occupied,
                            emergency_total, emergency_available, emergency_occupied,
                            icu_total, icu_available, icu_occupied,
                            isolation_total, isolation_available, isolation_occupied,
                            pediatric_total, pediatric_available, pediatric_occupied,
                            temporarily_unavailable_beds, trauma_available, updated_at, updated_by_name)
                           values (?, 60, 18, 42, 20, 7, 13, 16, 4, 12, 8, 5, 3, 12, 8, 4, 2, 1, ?, 'Demo Seed')""",
                        (hid, now),
                    )
                    self._conn.execute(
                        "insert into hospital_readiness (hospital_id, ed_available, doctors_available, nurses_available, icu_ready, oxygen_ready, equipment_ready, acceptance_status, notes, updated_at) values (?,1,4,10,1,1,1,'accepting','Demonstration readiness record (is_demo hospital)',?)",
                        (hid, now),
                    )
                    for eq_name, eq_cat, eq_tot, eq_avail, eq_use, eq_oos, eq_status in (
                        ("Ventilators", "ventilator", 6, 4, 2, 0, "available"),
                        ("Oxygen Cylinders", "oxygen", 24, 18, 6, 0, "available"),
                        ("Cardiac Monitors", "cardiac_monitor", 10, 7, 3, 0, "available"),
                        ("Defibrillators", "defibrillator", 4, 3, 0, 1, "under_maintenance"),
                        ("Emergency Stretchers", "stretcher", 12, 9, 3, 0, "available"),
                    ):
                        self._conn.execute(
                            """insert into hospital_equipment
                               (id, hospital_id, name, category, total_qty, available_qty, in_use_qty, out_of_service_qty, status, verification_status, verified_at, updated_by_name, updated_at)
                               values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', ?, 'Demo Seed', ?)""",
                            (str(uuid.uuid4()), hid, eq_name, eq_cat, eq_tot, eq_avail, eq_use, eq_oos, eq_status, now, now),
                        )

                for suid, shid, sname, smob, sdesig, sdept, srole, can_avail in (
                    ("staff-1", "hosp-1", "Dr. Anjali Sharma", "+918040001001", "Emergency Coordinator", "Emergency Department", "emergency_coordinator", 0),
                    ("staff-2", "hosp-2", "Dr. Rahul Menon", "+918040001002", "Chief Medical Officer", "Hospital Administration", "hospital_admin", 1),
                    ("staff-3", "hosp-3", "Nurse Priya Nair", "+918040001003", "Emergency Director", "Trauma & ICU", "hospital_admin", 1),
                ):
                    self._conn.execute(
                        "insert or ignore into hospital_staff (user_id, hospital_id, full_name, mobile, designation, department, staff_role, is_active, can_manage_availability) values (?,?,?,?,?,?,?,1,?)",
                        (suid, shid, sname, smob, sdesig, sdept, srole, can_avail),
                    )
                    self._conn.execute(
                        "insert or ignore into user_roles (user_id, role, created_at) values (?,'hospital_staff',?)",
                        (suid, now),
                    )
                    self._conn.execute(
                        "insert or ignore into user_roles (user_id, role, created_at) values (?,'citizen',?)",
                        (suid, now),
                    )

            drv_count = self._conn.execute("select count(*) as c from drivers").fetchone()["c"]
            if drv_count == 0:
                drivers = [
                    ("drv-1", "Arjun K.", "+919800000101", "KA012021000111", "2030-05-01", "KA-01-LS-108", "ALS", 1, 12.9720, 77.5952),
                    ("drv-2", "Meera R.", "+919800000102", "KA012021000222", "2030-08-15", "KA-01-LS-204", "BLS", 1, 12.9780, 77.6020),
                ]
                for uid, name, mob, lic, lexp, reg, typ, online, lat, lon in drivers:
                    self._conn.execute(
                        """insert into drivers
                           (user_id, full_name, mobile, licence_number, licence_expiry, ambulance_registration, ambulance_type, verification_status, is_online, latitude, longitude, location_updated_at)
                           values (?,?,?,?,?,?,?,'verified',?,?,?,?)""",
                        (uid, name, mob, lic, lexp, reg, typ, online, lat, lon, now),
                    )
                    self._conn.execute(
                        "insert or ignore into user_roles (user_id, role, created_at) values (?,'driver',?)",
                        (uid, now),
                    )
                    self._conn.execute(
                        "insert or ignore into user_roles (user_id, role, created_at) values (?,'citizen',?)",
                        (uid, now),
                    )
                    self._conn.execute(
                        """insert or ignore into ambulances
                           (id, driver_id, registration, verification_status, is_demo, created_at)
                           values (?, ?, ?, 'verified', 1, ?)""",
                        (f"amb-{uid}", uid, reg, now),
                    )
            self._conn.commit()

    def _next_ref(self) -> str:
        cur = self._conn.execute("insert into emergency_seq default values")
        seq = 1000 + cur.lastrowid
        return f"LS-{seq}"

    def _audit(self, actor_id: str | None, actor_role: str, action: str, resource_type: str, resource_id: str | None, details: dict[str, Any]) -> None:
        self._conn.execute(
            "insert into audit_logs (actor_id, actor_role, action, resource_type, resource_id, details_json, created_at) values (?,?,?,?,?,?,?)",
            (actor_id, actor_role, action, resource_type, resource_id, json.dumps(details), _now_iso()),
        )

    def create_emergency(self, actor: Actor, req: EmergencyCreateRequest) -> dict[str, Any]:
        now = _now_iso()
        eid = str(uuid.uuid4())
        prio = _priority_for_type(req.emergency_type)
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                existing = self._conn.execute(
                    "select id from emergency_requests where user_id = ? and request_status in ('submitted', 'assigned', 'en_route', 'arrived')",
                    (actor.user_id,),
                ).fetchone()
                if existing:
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Citizen already has an active emergency request")

                selected_hid = req.receiving_hospital_id or req.preferred_hospital_id
                if selected_hid:
                    sel_row = self._conn.execute(
                        "select id, verification_status from hospitals where id = ?",
                        (selected_hid,),
                    ).fetchone()
                    if not sel_row:
                        raise HTTPException(status_code=400, detail="Selected receiving hospital was not found")
                    if sel_row["verification_status"] != "verified":
                        raise HTTPException(status_code=403, detail="Selected receiving hospital is not verified")

                ref = self._next_ref()
                self._conn.execute(
                    """insert into emergency_requests
                       (id, reference, user_id, emergency_type, priority, for_self, patient_name, patient_age,
                        contact_phone, pickup_address, latitude, longitude, notes, receiving_hospital_id,
                        request_status, created_at, updated_at)
                       values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?)""",
                    (
                        eid, ref, actor.user_id, req.emergency_type, prio, 1 if req.for_self else 0,
                        req.patient_name.strip(), req.patient_age, req.contact_phone,
                        req.pickup_address.strip(), req.latitude, req.longitude, req.notes, selected_hid, now, now,
                    ),
                )
                self._conn.execute(
                    "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                    (eid, None, "REQUEST_RECEIVED", actor.user_id, actor.role, "Emergency created", now),
                )

                # Discover nearby online verified drivers within configured radius
                radius_km = get_settings().nearby_radius_km
                drivers = self._conn.execute(
                    """select d.user_id, d.full_name, d.ambulance_registration, d.ambulance_type, d.latitude, d.longitude
                         from drivers d
                        where d.is_online = 1
                          and d.is_suspended = 0
                          and d.verification_status = 'verified'
                          and not exists (
                            select 1 from emergency_requests er
                             where er.driver_id = d.user_id and er.request_status in ('assigned', 'en_route', 'arrived')
                          )"""
                ).fetchall()
                notified_drivers: list[dict[str, Any]] = []
                for d in drivers:
                    if d["latitude"] is None or d["longitude"] is None:
                        continue
                    dist = round(haversine_km(req.latitude, req.longitude, d["latitude"], d["longitude"]), 2)
                    if dist <= radius_km:
                        eta = max(2, int(round((dist / 35.0) * 60)))
                        self._conn.execute(
                            "insert into emergency_offers (request_id, driver_id, status, distance_km, eta_minutes, expires_at) values (?,?,?,?,?,?)",
                            (eid, d["user_id"], "pending", dist, eta, now),
                        )
                        notified_drivers.append({
                            "driver_id": d["user_id"],
                            "distance_km": dist,
                            "eta_minutes": eta,
                            "ambulance_type": d["ambulance_type"],
                        })

                # Discover eligible verified & accepting hospitals, OR strictly notify the citizen-selected receiving hospital
                if selected_hid:
                    hospitals = self._conn.execute(
                        "select id, name from hospitals where id = ? and verification_status = 'verified'",
                        (selected_hid,),
                    ).fetchall()
                else:
                    hospitals = self._conn.execute(
                        """select h.id, h.name, c.emergency_available, c.icu_available, hr.acceptance_status
                             from hospitals h
                             join hospital_capacity c on c.hospital_id = h.id
                             join hospital_readiness hr on hr.hospital_id = h.id
                            where h.verification_status = 'verified'
                              and h.is_accepting_emergencies = 1
                              and hr.updated_at is not null
                              and hr.acceptance_status in ('accepting', 'limited')
                              and hr.ed_available = 1
                              and hr.temporary_overload = 0
                              and hr.doctors_available >= 1
                              and (c.general_available + c.emergency_available + c.icu_available) >= 1"""
                    ).fetchall()
                notified_hospitals: list[str] = []
                for h in hospitals:
                    hid = h["id"]
                    self._conn.execute(
                        "insert into hospital_responses (id, request_id, hospital_id, status) values (?,?,?,?)",
                        (str(uuid.uuid4()), eid, hid, "notified"),
                    )
                    staff_rows = self._conn.execute(
                        "select user_id from hospital_staff where hospital_id = ? and is_active = 1",
                        (hid,),
                    ).fetchall()
                    for sr in staff_rows:
                        self._conn.execute(
                            "insert into notifications (id, user_id, kind, title, body, emergency_id, created_at) values (?,?,?,?,?,?,?)",
                            (str(uuid.uuid4()), sr["user_id"], "incoming_request", "New emergency alert", f"{ref} awaiting hospital confirmation", eid, now),
                        )
                    notified_hospitals.append(hid)

                self._audit(actor.user_id, actor.role, "create_emergency", "emergency_request", eid, {"reference": ref, "priority": prio})
                self._conn.commit()
            except HTTPException:
                self._conn.rollback()
                raise
            except Exception as exc:
                self._conn.rollback()
                raise HTTPException(status_code=500, detail=str(exc)) from exc

        snap = self.get_emergency_snapshot(actor, eid)
        snap["notified_driver_ids"] = [d["driver_id"] for d in notified_drivers]
        snap["notified_hospital_ids"] = notified_hospitals
        return snap

    def resolve_actor_roles_and_staff(self, user_id: str) -> tuple[list[str], str | None, str | None]:
        rows = self._conn.execute("select role from user_roles where user_id = ?", (user_id,)).fetchall()
        roles = [str(r["role"]) for r in rows if r["role"]]
        if not roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Authenticated user has no active role assignments",
            )
        hospital_id: str | None = None
        staff_role: str | None = None
        if "hospital_staff" in roles:
            st = self._conn.execute(
                "select hospital_id, staff_role from hospital_staff where user_id = ? and is_active = 1 limit 1",
                (user_id,),
            ).fetchone()
            if st:
                hospital_id = st["hospital_id"]
                staff_role = st["staff_role"]
        return roles, hospital_id, staff_role

    def _require_eligible_driver(self, user_id: str) -> sqlite3.Row:
        has_role = self._conn.execute(
            "select 1 from user_roles where user_id = ? and role = 'driver'",
            (user_id,),
        ).fetchone()
        if not has_role:
            raise HTTPException(status_code=403, detail="Verified active driver role assignment required")

        drv = self._conn.execute("select * from drivers where user_id = ?", (user_id,)).fetchone()
        if not drv:
            raise HTTPException(status_code=403, detail="Approved driver record required")
        if drv["is_suspended"]:
            raise HTTPException(status_code=403, detail="Suspended drivers cannot operate on emergency dispatches")
        if drv["verification_status"] != "verified":
            raise HTTPException(status_code=403, detail="Driver verification must be approved before operating")

        amb = self._conn.execute(
            "select id from ambulances where driver_id = ? and verification_status = 'verified' limit 1",
            (user_id,),
        ).fetchone()
        if not amb:
            raise HTTPException(status_code=403, detail="An active verified ambulance assignment is required")
        return drv

    def driver_set_online(
        self, actor: Actor, is_online: bool, lat: float | None, lon: float | None, source: str = "gps"
    ) -> dict[str, Any]:
        with self._lock:
            if is_online:
                self._require_eligible_driver(actor.user_id)
            else:
                drv = self._conn.execute("select * from drivers where user_id = ?", (actor.user_id,)).fetchone()
                if not drv:
                    raise HTTPException(status_code=404, detail="Driver record not found")
                active = self._conn.execute(
                    "select id from emergency_requests where driver_id = ? and request_status in ('assigned', 'en_route', 'arrived')",
                    (actor.user_id,),
                ).fetchone()
                if active:
                    raise HTTPException(status_code=409, detail="Complete or reassign your active emergency before going offline")

            safe_source = ("demo" if source == "demo" else "gps") if (lat is not None and lon is not None) else None
            self._conn.execute(
                """update drivers
                      set is_online = ?,
                          latitude = coalesce(?, latitude),
                          longitude = coalesce(?, longitude),
                          location_source = coalesce(?, location_source),
                          location_updated_at = ?
                    where user_id = ?""",
                (1 if is_online else 0, lat, lon, safe_source, _now_iso(), actor.user_id),
            )
            self._conn.commit()
            row = self._conn.execute("select * from drivers where user_id = ?", (actor.user_id,)).fetchone()
            return dict(row)

    def driver_list_offers(self, actor: Actor) -> list[dict[str, Any]]:
        """Privacy guarantee: nearby pending offers NEVER expose citizen name, phone, or clinical notes."""
        self._require_eligible_driver(actor.user_id)
        rows = self._conn.execute(
            """select er.id as emergency_id, er.reference, er.emergency_type, er.priority,
                      er.pickup_address, er.latitude, er.longitude,
                      eo.distance_km, eo.eta_minutes, eo.expires_at, eo.status as offer_status
                 from emergency_offers eo
                 join emergency_requests er on er.id = eo.request_id
                where eo.driver_id = ?
                  and eo.status = 'pending'
                  and er.request_status = 'submitted'
                  and er.driver_id is null
                order by er.created_at desc""",
            (actor.user_id,),
        ).fetchall()
        return [dict(r) for r in rows]

    def driver_list_trips(self, actor: Actor) -> list[dict[str, Any]]:
        rows = self._conn.execute(
            """select er.id as trip_id, er.id as request_id, er.reference, er.emergency_type, er.priority,
                      er.pickup_address, er.latitude, er.longitude, er.request_status,
                      coalesce(er.driver_status, 'ACCEPTED') as driver_status,
                      case coalesce(er.driver_status, 'ACCEPTED')
                        when 'REQUEST_RECEIVED' then 'assigned'
                        when 'ACCEPTED' then 'accepted'
                        when 'EN_ROUTE_TO_PATIENT' then 'en_route_pickup'
                        when 'ARRIVED_AT_PICKUP' then 'arrived_pickup'
                        when 'PATIENT_ONBOARD' then 'patient_onboard'
                        when 'EN_ROUTE_TO_HOSPITAL' then 'en_route_hospital'
                        when 'ARRIVED_AT_HOSPITAL' then 'arrived_hospital'
                        when 'HANDOFF_COMPLETED' then 'completed'
                        when 'COMPLETED' then 'completed'
                        when 'CANCELLED' then 'cancelled'
                        else 'accepted'
                      end as trip_status,
                      'driver_claim' as assignment_source,
                      er.hospital_id, h.name as hospital_name, h.address as hospital_address,
                      h.latitude as hospital_latitude, h.longitude as hospital_longitude, er.eta_minutes,
                      er.admission_status, er.patient_name, er.patient_age,
                      case when er.request_status in ('assigned', 'en_route', 'arrived') then er.contact_phone else null end as contact_phone,
                      er.notes, er.created_at as assigned_at, er.updated_at as accepted_at,
                      null as arrived_pickup_at, null as patient_onboard_at, null as en_route_hospital_at,
                      null as arrived_hospital_at,
                      case when er.request_status = 'completed' then er.updated_at else null end as completed_at,
                      case when er.request_status = 'cancelled' then er.updated_at else null end as cancelled_at
                 from emergency_requests er
                 left join hospitals h on h.id = er.hospital_id
                where er.driver_id = ?
                order by er.created_at desc
                limit 100""",
            (actor.user_id,),
        ).fetchall()
        return [dict(r) for r in rows]

    def list_public_hospital_directory(self, hospital_id: str | None = None) -> list[dict[str, Any]]:
        hosp_filter = "and h.id = ?" if hospital_id else ""
        params = (hospital_id,) if hospital_id else ()
        rows = self._conn.execute(
            f"""select h.*, c.general_total, c.general_available, c.general_occupied,
                       c.emergency_total, c.emergency_available, c.emergency_occupied,
                       c.icu_total, c.icu_available, c.icu_occupied,
                       c.isolation_total, c.isolation_available, c.isolation_occupied,
                       c.pediatric_total, c.pediatric_available, c.pediatric_occupied,
                       c.temporarily_unavailable_beds, c.trauma_available, c.trauma_notes, c.data_source, c.updated_at as capacity_updated_at,
                       hr.ed_available, hr.doctors_available, hr.nurses_available, hr.icu_ready, hr.oxygen_ready,
                       hr.equipment_ready, hr.temporary_overload, hr.acceptance_status, hr.updated_at as readiness_updated_at
                  from hospitals h
                  left join hospital_capacity c on c.hospital_id = h.id
                  left join hospital_readiness hr on hr.hospital_id = h.id
                 where h.verification_status = 'verified' {hosp_filter}
                 order by h.name asc""",
            params,
        ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            hid = r["id"]
            eq_rows = self._conn.execute(
                "select id, hospital_id, name, category, total_qty, available_qty, in_use_qty, out_of_service_qty, status, updated_at from hospital_equipment where hospital_id = ? and status <> 'out_of_service' order by name asc",
                (hid,),
            ).fetchall()
            spec_rows = self._conn.execute(
                "select id, hospital_id, doctor_name, specialization, is_present, availability_date, attendance_source, updated_at from hospital_specialists where hospital_id = ? order by is_present desc, specialization asc, doctor_name asc",
                (hid,),
            ).fetchall()
            eqs = [dict(e) for e in eq_rows]
            specs = [{**dict(s), "is_present": bool(s["is_present"])} for s in spec_rows]
            gen_av = int(r["general_available"] or 0)
            er_av = int(r["emergency_available"] or 0)
            icu_av = int(r["icu_available"] or 0)
            iso_av = int(r["isolation_available"] or 0)
            ped_av = int(r["pediatric_available"] or 0)
            total_av = gen_av + er_av + icu_av + iso_av + ped_av
            total_beds = (
                int(r["general_total"] or 0) + int(r["emergency_total"] or 0) + int(r["icu_total"] or 0)
                + int(r["isolation_total"] or 0) + int(r["pediatric_total"] or 0)
            )
            timestamps = [ts for ts in [r["capacity_updated_at"], r["readiness_updated_at"], *(e.get("updated_at") for e in eqs), *(s.get("updated_at") for s in specs)] if ts]
            last_updated = max(timestamps) if timestamps else None
            acc = r["acceptance_status"] or "unconfirmed"
            try:
                specialties = json.loads(r["departments_json"] or "[]")
            except Exception:
                specialties = []
            out.append({
                "id": hid,
                "hospital_id": hid,
                "name": r["name"],
                "address": r["address"],
                "city": r["city"],
                "phone": r["phone"],
                "latitude": r["latitude"],
                "longitude": r["longitude"],
                "operating_hours": r["operating_hours"] or "24x7",
                "trauma_level": "Trauma Ready" if r["trauma_available"] else None,
                "specialties": specialties,
                "verification_status": r["verification_status"],
                "is_accepting_emergencies": bool(r["is_accepting_emergencies"]),
                "is_demo": bool(r["is_demo"]),
                "general_total": int(r["general_total"] or 0),
                "general_available": gen_av,
                "general_occupied": int(r["general_occupied"] or 0),
                "emergency_total": int(r["emergency_total"] or 0),
                "emergency_available": er_av,
                "emergency_occupied": int(r["emergency_occupied"] or 0),
                "icu_total": int(r["icu_total"] or 0),
                "icu_available": icu_av,
                "icu_occupied": int(r["icu_occupied"] or 0),
                "isolation_total": int(r["isolation_total"] or 0),
                "isolation_available": iso_av,
                "isolation_occupied": int(r["isolation_occupied"] or 0),
                "pediatric_total": int(r["pediatric_total"] or 0),
                "pediatric_available": ped_av,
                "pediatric_occupied": int(r["pediatric_occupied"] or 0),
                "temporarily_unavailable_beds": int(r["temporarily_unavailable_beds"] or 0),
                "total_beds": total_beds,
                "total_available_beds": total_av,
                "trauma_available": bool(r["trauma_available"]),
                "trauma_notes": r["trauma_notes"],
                "data_source": r["data_source"] or "manual_demo",
                "capacity_updated_at": r["capacity_updated_at"],
                "is_readiness_confirmed": bool(r["readiness_updated_at"] is not None and acc != "unconfirmed"),
                "acceptance_status": acc,
                "doctors_available": int(r["doctors_available"] or 0),
                "nurses_available": int(r["nurses_available"] or 0),
                "ed_available": bool(r["ed_available"]),
                "icu_ready": bool(r["icu_ready"]),
                "oxygen_ready": bool(r["oxygen_ready"]),
                "equipment_ready": bool(r["equipment_ready"]),
                "temporary_overload": bool(r["temporary_overload"]),
                "readiness_updated_at": r["readiness_updated_at"],
                "available_equipment_categories": sorted({str(e["category"]) for e in eqs if e["status"] == "available" and int(e["available_qty"] or 0) > 0}),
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

    def _notify_hospital_staff(self, hospital_id: str | None, kind: str, title: str, body: str, emergency_id: str, now: str | None = None) -> None:
        if not hospital_id:
            return
        ts = now or _now_iso()
        staff_rows = self._conn.execute(
            "select user_id from hospital_staff where hospital_id = ? and is_active = 1",
            (hospital_id,),
        ).fetchall()
        for sr in staff_rows:
            self._conn.execute(
                "insert into notifications (id, user_id, kind, title, body, emergency_id, created_at) values (?,?,?,?,?,?,?)",
                (str(uuid.uuid4()), sr["user_id"], kind, title, body, emergency_id, ts),
            )

    def driver_respond(self, actor: Actor, emergency_id: str, accept: bool, reason: str | None) -> dict[str, Any]:
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                req = self._conn.execute("select * from emergency_requests where id = ?", (emergency_id,)).fetchone()
                if not req:
                    raise HTTPException(status_code=404, detail="Emergency not found")

                if not accept:
                    self._conn.execute(
                        "update emergency_offers set status = 'rejected' where request_id = ? and driver_id = ?",
                        (emergency_id, actor.user_id),
                    )
                    self._audit(actor.user_id, actor.role, "driver_rejected_offer", "emergency_request", emergency_id, {"reason": reason})
                    self._conn.commit()
                    return {"claimed": False, "emergency_id": emergency_id, "status": "rejected", "cancelled_offer_driver_ids": []}

                drv = self._require_eligible_driver(actor.user_id)
                if not drv["is_online"]:
                    raise HTTPException(status_code=409, detail="Driver must be online to accept")

                # Atomic assignment guard
                if req["driver_id"] is not None or req["request_status"] != "submitted":
                    raise HTTPException(status_code=409, detail="Emergency already claimed by another driver")

                busy = self._conn.execute(
                    "select id from emergency_requests where driver_id = ? and request_status in ('assigned', 'en_route', 'arrived')",
                    (actor.user_id,),
                ).fetchone()
                if busy:
                    raise HTTPException(status_code=409, detail="Driver already has an active trip")

                pending_handoff = self._conn.execute(
                    "select id from trip_handoffs where to_driver_id = ? and status = 'pending_pickup_handoff'",
                    (actor.user_id,),
                ).fetchone()
                if pending_handoff:
                    raise HTTPException(status_code=409, detail="Driver already has a pending patient handoff assignment")

                amb_row = self._conn.execute(
                    "select id from ambulances where driver_id = ? and verification_status = 'verified' limit 1",
                    (actor.user_id,),
                ).fetchone()
                amb_id = amb_row["id"] if amb_row else None

                other_drivers = [
                    r["driver_id"]
                    for r in self._conn.execute(
                        "select driver_id from emergency_offers where request_id = ? and driver_id <> ? and status = 'pending'",
                        (emergency_id, actor.user_id),
                    ).fetchall()
                ]
                offer = self._conn.execute(
                    "select eta_minutes from emergency_offers where request_id = ? and driver_id = ?",
                    (emergency_id, actor.user_id),
                ).fetchone()
                eta = offer["eta_minutes"] if offer else 7

                sel_hosp = self._conn.execute(
                    "select hospital_id from hospital_responses where request_id = ? and is_selected = 1",
                    (emergency_id,),
                ).fetchone()
                pre_hosp_id = sel_hosp["hospital_id"] if sel_hosp else req["receiving_hospital_id"]

                self._conn.execute(
                    """update emergency_requests
                          set driver_id = ?,
                              ambulance_id = ?,
                              request_status = 'assigned',
                              driver_status = 'ACCEPTED',
                              eta_minutes = ?,
                              hospital_id = coalesce(hospital_id, ?),
                              admission_status = case when ? is not null then coalesce(admission_status, 'acknowledged') else admission_status end,
                              updated_at = ?
                        where id = ? and driver_id is null and request_status = 'submitted'""",
                    (actor.user_id, amb_id, eta, pre_hosp_id, pre_hosp_id, now, emergency_id),
                )
                if self._conn.total_changes == 0:
                    raise HTTPException(status_code=409, detail="Emergency already claimed")

                self._conn.execute("update emergency_offers set status = 'accepted' where request_id = ? and driver_id = ?", (emergency_id, actor.user_id))
                self._conn.execute("update emergency_offers set status = 'taken_by_other' where request_id = ? and driver_id <> ?", (emergency_id, actor.user_id))
                self._conn.execute(
                    "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                    (emergency_id, "REQUEST_RECEIVED", "ACCEPTED", actor.user_id, actor.role, "Atomic driver claim", now),
                )
                self._audit(actor.user_id, actor.role, "driver_claimed_emergency", "emergency_request", emergency_id, {"eta_minutes": eta})
                self._conn.commit()
                snap = self.get_emergency_snapshot(actor, emergency_id)
                snap["claimed"] = True
                snap["cancelled_offer_driver_ids"] = other_drivers
                return snap
            except HTTPException:
                self._conn.rollback()
                raise
            except sqlite3.IntegrityError as exc:
                self._conn.rollback()
                raise HTTPException(status_code=409, detail="Atomic lock conflict: request or driver already busy") from exc

    def driver_advance_status(self, actor: Actor, emergency_id: str, payload: DriverAdvanceStatusPayload) -> dict[str, Any]:
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                req = self._conn.execute("select * from emergency_requests where id = ?", (emergency_id,)).fetchone()
                if not req or req["driver_id"] != actor.user_id:
                    raise HTTPException(status_code=404, detail="Assigned emergency not found for driver")

                cur_status = req["driver_status"] or "REQUEST_RECEIVED"
                nxt = payload.next_status
                if nxt not in ALLOWED_TRANSITIONS.get(cur_status, set()):
                    raise HTTPException(status_code=409, detail=f"Invalid transition {cur_status} -> {nxt}")

                if nxt == "CANCELLED":
                    self._conn.execute(
                        """update emergency_requests
                              set driver_id = null, driver_status = null, request_status = 'submitted', updated_at = ?
                            where id = ?""",
                        (now, emergency_id),
                    )
                    self._conn.execute(
                        "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                        (emergency_id, cur_status, "CANCELLED", actor.user_id, actor.role, payload.reason or "Reassignment requested", now),
                    )
                    self._audit(actor.user_id, actor.role, "driver_cancelled_reassign", "emergency_request", emergency_id, {"reason": payload.reason})
                    self._conn.commit()
                    return {"id": emergency_id, "reference": req["reference"], "request_status": "submitted", "driver_status": "CANCELLED", "reassigned_pool": True}

                self._require_eligible_driver(actor.user_id)

                locked_hosp = req["receiving_hospital_id"] or req["hospital_id"]
                if payload.hospital_id and locked_hosp and payload.hospital_id != locked_hosp:
                    raise HTTPException(
                        status_code=409,
                        detail="Destination hospital is locked to the selected receiving hospital and cannot be changed during the trip",
                    )
                target_hosp = payload.hospital_id or locked_hosp
                if nxt == "EN_ROUTE_TO_HOSPITAL" and not target_hosp:
                    raise HTTPException(status_code=400, detail="Destination hospital must be confirmed before travelling to hospital")

                req_status = req["request_status"]
                adm_status = req["admission_status"]
                if nxt == "EN_ROUTE_TO_PATIENT":
                    req_status = "en_route"
                elif nxt in {"ARRIVED_AT_PICKUP", "PATIENT_ONBOARD", "EN_ROUTE_TO_HOSPITAL", "ARRIVED_AT_HOSPITAL"}:
                    req_status = "arrived"
                if nxt == "ARRIVED_AT_HOSPITAL":
                    adm_status = "ambulance_arrived"
                if nxt in {"HANDOFF_COMPLETED", "COMPLETED"}:
                    req_status = "completed"
                    adm_status = "completed"

                self._conn.execute(
                    """update emergency_requests
                          set driver_status = ?, request_status = ?, admission_status = ?,
                              hospital_id = coalesce(?, hospital_id),
                              eta_minutes = coalesce(?, eta_minutes),
                              updated_at = ?
                        where id = ?""",
                    (nxt, req_status, adm_status, target_hosp, payload.eta_minutes, now, emergency_id),
                )
                self._conn.execute(
                    "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                    (emergency_id, cur_status, nxt, actor.user_id, actor.role, payload.reason, now),
                )
                if nxt == "EN_ROUTE_TO_HOSPITAL" and target_hosp:
                    self._notify_hospital_staff(
                        target_hosp,
                        "incoming_patient",
                        "Incoming patient",
                        f"{req['reference']} en route to hospital",
                        emergency_id,
                        now,
                    )
                elif nxt == "ARRIVED_AT_HOSPITAL" and target_hosp:
                    self._notify_hospital_staff(
                        target_hosp,
                        "ambulance_arrived",
                        "Ambulance arrived",
                        f"{req['reference']} has arrived at hospital",
                        emergency_id,
                        now,
                    )
                self._audit(actor.user_id, actor.role, "driver_status_update", "emergency_request", emergency_id, {"from": cur_status, "to": nxt})
                self._conn.commit()
                return self.get_emergency_snapshot(actor, emergency_id)
            except HTTPException:
                self._conn.rollback()
                raise

    def dispatcher_reassign_trip(
        self, actor: Actor, emergency_id: str, reason: str, new_driver_id: str | None = None
    ) -> dict[str, Any]:
        now = _now_iso()
        clean_reason = (reason or "").strip() or "Dispatcher safety reassignment"
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                req = self._conn.execute("select * from emergency_requests where id = ?", (emergency_id,)).fetchone()
                if not req:
                    raise HTTPException(status_code=404, detail="Emergency not found")
                if req["request_status"] in {"completed", "cancelled"} or not req["driver_id"]:
                    raise HTTPException(status_code=409, detail="No active assigned driver trip to reassign")

                existing_handoff = self._conn.execute(
                    "select id from trip_handoffs where request_id = ? and status = 'pending_pickup_handoff'",
                    (emergency_id,),
                ).fetchone()
                if existing_handoff:
                    raise HTTPException(status_code=409, detail="Pending handoff already exists for this trip")

                old_driver_id = req["driver_id"]
                old_amb_id = req["ambulance_id"]
                if not old_amb_id:
                    old_amb_row = self._conn.execute("select id from ambulances where driver_id = ? limit 1", (old_driver_id,)).fetchone()
                    old_amb_id = old_amb_row["id"] if old_amb_row else None
                cur_status = req["driver_status"] or "ACCEPTED"
                new_amb_id: str | None = None
                if new_driver_id is not None:
                    if new_driver_id == old_driver_id:
                        raise HTTPException(status_code=400, detail="Replacement driver must differ from current driver")
                    new_drv = self._require_eligible_driver(new_driver_id)
                    if not new_drv["is_online"]:
                        raise HTTPException(status_code=409, detail="Replacement driver must be online")
                    busy = self._conn.execute(
                        "select id from emergency_requests where driver_id = ? and request_status in ('assigned', 'en_route', 'arrived')",
                        (new_driver_id,),
                    ).fetchone()
                    busy_handoff = self._conn.execute(
                        "select id from trip_handoffs where to_driver_id = ? and status = 'pending_pickup_handoff'",
                        (new_driver_id,),
                    ).fetchone()
                    if busy or busy_handoff:
                        raise HTTPException(status_code=409, detail="Replacement driver already has an active trip or pending handoff")
                    amb_row = self._conn.execute(
                        "select id from ambulances where driver_id = ? and verification_status = 'verified' limit 1",
                        (new_driver_id,),
                    ).fetchone()
                    new_amb_id = amb_row["id"] if amb_row else None

                if cur_status in {"REQUEST_RECEIVED", "ACCEPTED", "EN_ROUTE_TO_PATIENT", "ARRIVED_AT_PICKUP"}:
                    self._notify_hospital_staff(
                        req["hospital_id"],
                        "trip_cancelled" if new_driver_id is None else "trip_reassigned",
                        "Incoming ambulance cancelled prior to pickup" if new_driver_id is None else "Ambulance unit reassigned prior to pickup",
                        f"{req['reference']} previous unit cancelled prior to pickup ({clean_reason})",
                        emergency_id,
                        now,
                    )
                    if new_driver_id is None:
                        mode = "reopened_pool"
                        self._conn.execute(
                            "update emergency_requests set driver_id = null, ambulance_id = null, driver_status = null, request_status = 'submitted', updated_at = ? where id = ?",
                            (now, emergency_id),
                        )
                    else:
                        mode = "pre_pickup_reassigned"
                        self._conn.execute(
                            "update emergency_requests set driver_id = ?, ambulance_id = ?, driver_status = 'REQUEST_RECEIVED', request_status = 'submitted', updated_at = ? where id = ?",
                            (new_driver_id, new_amb_id, now, emergency_id),
                        )

                    self._conn.execute(
                        "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                        (emergency_id, cur_status, "REQUEST_RECEIVED" if new_driver_id else "CANCELLED", actor.user_id, actor.role, f"Dispatcher reassignment ({mode}): {clean_reason}", now),
                    )
                    self._audit(
                        actor.user_id,
                        actor.role,
                        "dispatcher_reassign_active_trip",
                        "emergency_request",
                        emergency_id,
                        {
                            "previous_driver_id": old_driver_id,
                            "previous_ambulance_id": old_amb_id,
                            "new_driver_id": new_driver_id,
                            "new_ambulance_id": new_amb_id,
                            "previous_status": cur_status,
                            "handoff_mode": mode,
                            "reason": clean_reason,
                        },
                    )
                    self._conn.commit()
                    return {
                        "emergency_id": emergency_id,
                        "driver_id": new_driver_id,
                        "ambulance_id": new_amb_id,
                        "handoff_mode": mode,
                        "handoff_id": None,
                        "handoff_status": None,
                        "reassigned_pool": new_driver_id is None,
                        "reason": clean_reason,
                    }

                # Post-pickup physical handoff initiation: keep driver_id and ambulance_id UNCHANGED until explicit confirmation!
                if new_driver_id is None:
                    raise HTTPException(status_code=400, detail="Replacement eligible driver is required for post-pickup active trip handoff")
                hid = str(uuid.uuid4())
                mode = "pending_physical_handoff"
                self._conn.execute(
                    """insert into trip_handoffs
                       (id, request_id, from_driver_id, from_ambulance_id, to_driver_id, to_ambulance_id, status, reason, requested_by, requested_at)
                       values (?,?,?,?,?,?,'pending_pickup_handoff',?,?,?)""",
                    (hid, emergency_id, old_driver_id, old_amb_id, new_driver_id, new_amb_id, clean_reason, actor.user_id, now),
                )
                self._notify_hospital_staff(
                    req["hospital_id"],
                    "handoff_initiated",
                    "Patient ambulance transfer pending",
                    f"Backup ambulance dispatched for {req['reference']}; original unit retains custody until confirmed",
                    emergency_id,
                    now,
                )
                self._audit(
                    actor.user_id,
                    actor.role,
                    "dispatcher_handoff_initiated",
                    "trip_handoff",
                    hid,
                    {
                        "handoff_id": hid,
                        "request_id": emergency_id,
                        "from_driver_id": old_driver_id,
                        "from_ambulance_id": old_amb_id,
                        "to_driver_id": new_driver_id,
                        "to_ambulance_id": new_amb_id,
                        "trip_status": cur_status,
                        "reason": clean_reason,
                    },
                )
                self._conn.commit()
                return {
                    "emergency_id": emergency_id,
                    "driver_id": old_driver_id,
                    "ambulance_id": old_amb_id,
                    "handoff_mode": mode,
                    "handoff_id": hid,
                    "handoff_status": "pending_pickup_handoff",
                    "reassigned_pool": False,
                    "reason": clean_reason,
                }
            except HTTPException:
                self._conn.rollback()
                raise
            except sqlite3.IntegrityError as exc:
                self._conn.rollback()
                raise HTTPException(status_code=409, detail="Conflicting active handoff or assignment") from exc

    def confirm_patient_handoff(self, actor: Actor, handoff_id: str) -> dict[str, Any]:
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                h = self._conn.execute("select * from trip_handoffs where id = ?", (handoff_id,)).fetchone()
                if not h:
                    raise HTTPException(status_code=404, detail="Handoff record not found")

                is_disp = "dispatcher" in set(actor.roles)
                if not is_disp and actor.user_id != h["to_driver_id"]:
                    raise HTTPException(status_code=403, detail="Only dispatcher or assigned incoming driver may confirm physical handoff")
                if h["status"] != "pending_pickup_handoff":
                    raise HTTPException(status_code=409, detail="Handoff is no longer pending confirmation")

                req = self._conn.execute("select * from emergency_requests where id = ?", (h["request_id"],)).fetchone()
                if not req or req["driver_id"] != h["from_driver_id"]:
                    raise HTTPException(status_code=409, detail="Trip ownership changed before handoff confirmation")

                # Re-check incoming driver & ambulance eligibility at confirmation time (fail closed!)
                self._require_eligible_driver(h["to_driver_id"])
                busy = self._conn.execute(
                    "select id from emergency_requests where driver_id = ? and id <> ? and request_status in ('assigned', 'en_route', 'arrived')",
                    (h["to_driver_id"], h["request_id"]),
                ).fetchone()
                if busy:
                    raise HTTPException(status_code=409, detail="Replacement driver already holds another active trip")

                amb_row = self._conn.execute(
                    "select id from ambulances where driver_id = ? and verification_status = 'verified' limit 1",
                    (h["to_driver_id"],),
                ).fetchone()
                to_amb_id = amb_row["id"] if amb_row else None

                self._conn.execute(
                    "update trip_handoffs set status = 'confirmed', to_ambulance_id = ?, confirmed_by = ?, confirmed_at = ? where id = ?",
                    (to_amb_id, actor.user_id, now, handoff_id),
                )
                self._conn.execute(
                    "update emergency_requests set driver_id = ?, ambulance_id = ?, updated_at = ? where id = ?",
                    (h["to_driver_id"], to_amb_id, now, h["request_id"]),
                )
                new_drv = self._conn.execute(
                    "select full_name, ambulance_registration, ambulance_type from drivers where user_id = ?",
                    (h["to_driver_id"],),
                ).fetchone()
                self._notify_hospital_staff(
                    req["hospital_id"],
                    "trip_reassigned",
                    "Incoming ambulance transfer confirmed",
                    f"{req['reference']} confirmed transferred to driver {new_drv['full_name']}, ambulance {new_drv['ambulance_registration']} ({new_drv['ambulance_type']})",
                    h["request_id"],
                    now,
                )
                self._conn.execute(
                    "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                    (h["request_id"], req["driver_status"], req["driver_status"], actor.user_id, actor.role, f"Physical handoff confirmed: {h['from_driver_id']} -> {h['to_driver_id']}", now),
                )
                self._audit(
                    actor.user_id,
                    actor.role,
                    "patient_handoff_confirmed",
                    "trip_handoff",
                    handoff_id,
                    {
                        "handoff_id": handoff_id,
                        "request_id": h["request_id"],
                        "from_driver_id": h["from_driver_id"],
                        "from_ambulance_id": h["from_ambulance_id"],
                        "to_driver_id": h["to_driver_id"],
                        "to_ambulance_id": to_amb_id,
                        "confirmed_by": actor.user_id,
                        "reason": h["reason"],
                    },
                )
                self._conn.commit()
                updated = self._conn.execute("select * from trip_handoffs where id = ?", (handoff_id,)).fetchone()
                return dict(updated)
            except HTTPException:
                self._conn.rollback()
                raise

    def cancel_patient_handoff(self, actor: Actor, handoff_id: str, reason: str) -> dict[str, Any]:
        now = _now_iso()
        clean_reason = (reason or "").strip() or "Dispatcher cancelled pending handoff"
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                h = self._conn.execute("select * from trip_handoffs where id = ?", (handoff_id,)).fetchone()
                if not h:
                    raise HTTPException(status_code=404, detail="Handoff record not found")
                if h["status"] != "pending_pickup_handoff":
                    raise HTTPException(status_code=409, detail="Only pending handoffs can be cancelled")

                req = self._conn.execute("select * from emergency_requests where id = ?", (h["request_id"],)).fetchone()
                self._conn.execute(
                    "update trip_handoffs set status = 'cancelled', cancellation_reason = ?, cancelled_by = ?, cancelled_at = ? where id = ?",
                    (clean_reason, actor.user_id, now, handoff_id),
                )
                if req:
                    self._notify_hospital_staff(
                        req["hospital_id"],
                        "handoff_cancelled",
                        "Pending ambulance transfer cancelled",
                        f"Pending transfer for {req['reference']} cancelled ({clean_reason}); original unit remains inbound",
                        h["request_id"],
                        now,
                    )
                self._audit(
                    actor.user_id,
                    actor.role,
                    "dispatcher_handoff_cancelled",
                    "trip_handoff",
                    handoff_id,
                    {
                        "handoff_id": handoff_id,
                        "request_id": h["request_id"],
                        "from_driver_id": h["from_driver_id"],
                        "to_driver_id": h["to_driver_id"],
                        "reason": clean_reason,
                    },
                )
                self._conn.commit()
                updated = self._conn.execute("select * from trip_handoffs where id = ?", (handoff_id,)).fetchone()
                return dict(updated)
            except HTTPException:
                self._conn.rollback()
                raise

    def record_location(self, actor: Actor, payload: DriverLocationPayload) -> dict[str, Any]:
        now = _now_iso()
        with self._lock:
            req = self._conn.execute("select id, driver_id from emergency_requests where id = ?", (payload.emergency_id,)).fetchone()
            if not req or req["driver_id"] != actor.user_id:
                raise HTTPException(status_code=403, detail="Only assigned driver may stream GPS for this emergency")
            self._conn.execute(
                "insert into driver_locations (emergency_id, driver_id, latitude, longitude, heading, speed_kmh, source, recorded_at) values (?,?,?,?,?,?,?,?)",
                (payload.emergency_id, actor.user_id, payload.latitude, payload.longitude, payload.heading, payload.speed_kmh, payload.source, now),
            )
            self._conn.execute(
                "update drivers set latitude = ?, longitude = ?, location_source = ?, location_updated_at = ? where user_id = ?",
                (payload.latitude, payload.longitude, payload.source, now, actor.user_id),
            )
            self._conn.commit()
            return {"ok": True, "emergency_id": payload.emergency_id, "driver_id": actor.user_id, "latitude": payload.latitude, "longitude": payload.longitude, "heading": payload.heading, "source": payload.source, "recorded_at": now}

    def hospital_respond(self, actor: Actor, emergency_id: str, payload: HospitalResponsePayload) -> dict[str, Any]:
        if not actor.hospital_id:
            raise HTTPException(status_code=403, detail="Hospital staff token must be scoped to a hospital_id")
        if actor.staff_role not in {"hospital_admin", "emergency_coordinator"}:
            raise HTTPException(status_code=403, detail="Only hospital_admin or emergency_coordinator may accept or decline emergencies")
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                req = self._conn.execute("select * from emergency_requests where id = ?", (emergency_id,)).fetchone()
                if not req:
                    raise HTTPException(status_code=404, detail="Emergency not found")

                resp = self._conn.execute(
                    "select * from hospital_responses where request_id = ? and hospital_id = ?",
                    (emergency_id, actor.hospital_id),
                ).fetchone()
                if not resp:
                    raise HTTPException(status_code=403, detail="Emergency was not dispatched/notified to this hospital")
                if resp["status"] not in {"notified", "reviewing"}:
                    raise HTTPException(status_code=409, detail="Hospital response is already finalized")

                if payload.accept:
                    hosp = self._conn.execute("select * from hospitals where id = ?", (actor.hospital_id,)).fetchone()
                    hr = self._conn.execute("select * from hospital_readiness where hospital_id = ?", (actor.hospital_id,)).fetchone()
                    hc = self._conn.execute("select * from hospital_capacity where hospital_id = ?", (actor.hospital_id,)).fetchone()
                    eq_rows = [
                        dict(erow)
                        for erow in self._conn.execute(
                            "select * from hospital_equipment where hospital_id = ?",
                            (actor.hospital_id,),
                        ).fetchall()
                    ]
                    other = self._conn.execute(
                        "select hospital_id from hospital_responses where request_id = ? and is_selected = 1 and hospital_id <> ?",
                        (emergency_id, actor.hospital_id),
                    ).fetchone()
                    if other:
                        raise HTTPException(status_code=409, detail="Another hospital has already been confirmed for this emergency")

                    ok, err_code, err_reason, bed_cat, eq_item = evaluate_hospital_request_fit(
                        emergency_type=req["emergency_type"],
                        priority=req["priority"],
                        hospital=dict(hosp) if hosp else None,
                        readiness=dict(hr) if hr else None,
                        capacity=dict(hc) if hc else None,
                        equipment_rows=eq_rows,
                        require_accepting_toggle=True,
                    )
                    if not ok:
                        raise HTTPException(status_code=err_code, detail=err_reason or "Hospital cannot accept this emergency")

                    # Atomically reserve 1 bed in the selected category (checked against >= 1 inside begin immediate)
                    bed_col_avail = f"{bed_cat}_available"
                    bed_col_occ = f"{bed_cat}_occupied"
                    cur_cap = self._conn.execute(
                        f"""update hospital_capacity
                               set {bed_col_avail} = {bed_col_avail} - 1,
                                   {bed_col_occ} = {bed_col_occ} + 1,
                                   updated_at = ?
                             where hospital_id = ? and {bed_col_avail} >= 1""",
                        (now, actor.hospital_id),
                    )
                    if cur_cap.rowcount == 0:
                        raise HTTPException(status_code=409, detail=f"Unavailable bed: {bed_cat} bed capacity was claimed by another request")

                    # Atomically reserve 1 working equipment unit when matched
                    reserved_eq_id: str | None = None
                    if eq_item and eq_item.get("id"):
                        cur_eq = self._conn.execute(
                            """update hospital_equipment
                                  set available_qty = available_qty - 1,
                                      in_use_qty = in_use_qty + 1,
                                      status = case when available_qty - 1 <= 0 then 'in_use' else status end,
                                      updated_at = ?
                                where id = ? and hospital_id = ? and available_qty >= 1 and status = 'available'""",
                            (now, eq_item["id"], actor.hospital_id),
                        )
                        if cur_eq.rowcount == 0:
                            raise HTTPException(
                                status_code=409,
                                detail=f"Missing required equipment: {eq_item.get('name') or 'equipment'} was claimed by another request",
                            )
                        reserved_eq_id = str(eq_item["id"])

                    self._conn.execute(
                        """update hospital_responses
                              set status='accepted', is_selected=1, decline_reason=null, suggested_hospital_id=null, responded_by=?, responded_at=?
                            where id = ?""",
                        (actor.user_id, now, resp["id"]),
                    )
                    self._conn.execute(
                        """update emergency_requests
                              set hospital_id = ?,
                                  receiving_hospital_id = coalesce(receiving_hospital_id, ?),
                                  reserved_bed_category = ?,
                                  reserved_equipment_id = ?,
                                  reserved_at = ?,
                                  admission_status = coalesce(admission_status, 'acknowledged'),
                                  updated_at = ?
                            where id = ?""",
                        (actor.hospital_id, actor.hospital_id, bed_cat, reserved_eq_id, now, now, emergency_id),
                    )
                else:
                    status_val = "redirected" if payload.suggested_hospital_id else "declined"
                    self._conn.execute(
                        """update hospital_responses
                              set status=?, is_selected=0, suggested_hospital_id=?, decline_reason=?, responded_by=?, responded_at=?
                            where id = ?""",
                        (status_val, payload.suggested_hospital_id, payload.reason, actor.user_id, now, resp["id"]),
                    )
                self._audit(actor.user_id, actor.role, "hospital_respond_emergency", "emergency_request", emergency_id, {"hospital_id": actor.hospital_id, "accept": payload.accept})
                self._conn.commit()
                return self.get_emergency_snapshot(actor, emergency_id)
            except HTTPException:
                self._conn.rollback()
                raise
            except sqlite3.IntegrityError as exc:
                self._conn.rollback()
                raise HTTPException(status_code=409, detail="Single confirmed hospital lock triggered") from exc

    def _require_hospital_staff(self, actor: Actor, hospital_id: str | None, allowed_roles: set[str] | None = None) -> tuple[str, str]:
        target_hid = hospital_id or actor.hospital_id
        if not target_hid or actor.hospital_id != target_hid:
            raise HTTPException(status_code=403, detail="Hospital staff token must be scoped to this hospital")
        staff = self._conn.execute(
            "select * from hospital_staff where user_id = ? and hospital_id = ?",
            (actor.user_id, target_hid),
        ).fetchone()
        if staff:
            if not staff["is_active"]:
                raise HTTPException(status_code=403, detail="Inactive hospital staff account")
            eff_role = str(staff["staff_role"])
        else:
            if not actor.staff_role:
                raise HTTPException(status_code=403, detail="Active hospital_staff membership required")
            eff_role = str(actor.staff_role)
        if allowed_roles and eff_role not in allowed_roles:
            raise HTTPException(status_code=403, detail=f"Staff role '{eff_role}' is not permitted for this operation")
        return target_hid, eff_role

    def hospital_confirm_handoff(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        return self.hospital_advance_admission(actor, emergency_id, "complete")

    def hospital_acknowledge(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        return self.hospital_advance_admission(actor, emergency_id, "acknowledge")

    def hospital_advance_admission(self, actor: Actor, emergency_id: str, action: str) -> dict[str, Any]:
        hid, _ = self._require_hospital_staff(actor, actor.hospital_id, {"hospital_admin", "emergency_coordinator"})
        now = _now_iso()
        with self._lock:
            req = self._conn.execute("select * from emergency_requests where id = ?", (emergency_id,)).fetchone()
            if not req or req["hospital_id"] != hid:
                raise HTTPException(status_code=404, detail="Incoming emergency not assigned to this hospital")

            cur_adm = req["admission_status"] or "incoming"
            cur_drv = req["driver_status"] or "ACCEPTED"

            if action == "acknowledge":
                if cur_adm not in {"incoming", "acknowledged"}:
                    raise HTTPException(status_code=409, detail=f"Cannot acknowledge emergency in admission stage '{cur_adm}'")
                self._conn.execute(
                    "update emergency_requests set admission_status = 'acknowledged', updated_at = ? where id = ?",
                    (now, emergency_id),
                )
                self._audit(actor.user_id, actor.role, "hospital_acknowledged_incoming", "emergency_request", emergency_id, {"hospital_id": hid})
            elif action == "mark_arrived":
                if cur_adm not in {"incoming", "acknowledged", "ambulance_arrived"}:
                    raise HTTPException(status_code=409, detail=f"Invalid arrival transition from '{cur_adm}'")
                self._conn.execute(
                    "update emergency_requests set admission_status = 'ambulance_arrived', request_status = 'arrived', driver_status = case when driver_status in ('EN_ROUTE_TO_HOSPITAL','PATIENT_ONBOARD') then 'ARRIVED_AT_HOSPITAL' else driver_status end, updated_at = ? where id = ?",
                    (now, emergency_id),
                )
                self._audit(actor.user_id, actor.role, "hospital_marked_arrived", "emergency_request", emergency_id, {"hospital_id": hid})
            elif action == "admit":
                if cur_drv not in {"ARRIVED_AT_HOSPITAL", "HANDOFF_COMPLETED", "COMPLETED"} and cur_adm != "ambulance_arrived":
                    raise HTTPException(status_code=409, detail="Ambulance has not arrived at hospital yet")
                if cur_adm not in {"ambulance_arrived", "acknowledged", "incoming"}:
                    raise HTTPException(status_code=409, detail=f"Cannot admit patient from stage '{cur_adm}'")
                self._conn.execute(
                    "update emergency_requests set admission_status = 'admitted', updated_at = ? where id = ?",
                    (now, emergency_id),
                )
                self._audit(actor.user_id, actor.role, "hospital_admitted_patient", "emergency_request", emergency_id, {"hospital_id": hid})
            else:
                if cur_drv not in {"ARRIVED_AT_HOSPITAL", "HANDOFF_COMPLETED", "COMPLETED"} and cur_adm not in {"ambulance_arrived", "admitted"}:
                    raise HTTPException(status_code=409, detail="Ambulance has not arrived at hospital yet")
                self._conn.execute(
                    "update emergency_requests set driver_status = 'COMPLETED', request_status = 'completed', admission_status = 'completed', updated_at = ? where id = ?",
                    (now, emergency_id),
                )
                self._conn.execute(
                    "insert into emergency_status_history (emergency_id, from_status, to_status, actor_id, actor_role, note, created_at) values (?,?,?,?,?,?,?)",
                    (emergency_id, req["driver_status"], "COMPLETED", actor.user_id, actor.role, "Hospital confirmed patient handoff", now),
                )
                self._audit(actor.user_id, actor.role, "hospital_handoff_completed", "emergency_request", emergency_id, {"hospital_id": hid})

            self._conn.commit()
            return self.get_emergency_snapshot(actor, emergency_id)

    def hospital_update_beds(self, actor: Actor, hospital_id: str, payload: HospitalBedUpdatePayload) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "bed_manager", "emergency_coordinator"})
        now = _now_iso()
        with self._lock:
            self._conn.execute(
                """update hospital_capacity
                      set general_total=?, general_available=?, general_occupied=?,
                          emergency_total=?, emergency_available=?, emergency_occupied=?,
                          icu_total=?, icu_available=?, icu_occupied=?,
                          isolation_total=?, isolation_available=?, isolation_occupied=?,
                          pediatric_total=?, pediatric_available=?, pediatric_occupied=?,
                          temporarily_unavailable_beds=?, updated_at=?, updated_by=?, updated_by_name=?
                    where hospital_id=?""",
                (
                    payload.general_total, payload.general_available, payload.general_occupied,
                    payload.emergency_total, payload.emergency_available, payload.emergency_occupied,
                    payload.icu_total, payload.icu_available, payload.icu_occupied,
                    payload.isolation_total, payload.isolation_available, payload.isolation_occupied,
                    payload.pediatric_total, payload.pediatric_available, payload.pediatric_occupied,
                    payload.temporarily_unavailable_beds, now, actor.user_id, actor.full_name, hospital_id,
                ),
            )
            self._audit(actor.user_id, actor.role, "hospital_update_beds", "hospital", hospital_id, payload.model_dump())
            self._conn.commit()
            row = self._conn.execute("select * from hospital_capacity where hospital_id = ?", (hospital_id,)).fetchone()
            return dict(row)

    def hospital_update_equipment(self, actor: Actor, hospital_id: str, payload: HospitalEquipmentUpdatePayload) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "equipment_manager", "emergency_coordinator"})
        now = _now_iso()
        eq_id = payload.id or str(uuid.uuid4())
        with self._lock:
            self._conn.execute(
                """insert into hospital_equipment
                   (id, hospital_id, name, category, total_qty, available_qty, in_use_qty, out_of_service_qty, status, updated_by_name, updated_at)
                   values (?,?,?,?,?,?,?,?,?,?,?)
                   on conflict(id) do update set
                     name=excluded.name, category=excluded.category, total_qty=excluded.total_qty,
                     available_qty=excluded.available_qty, in_use_qty=excluded.in_use_qty,
                     out_of_service_qty=excluded.out_of_service_qty, status=excluded.status,
                     updated_by_name=excluded.updated_by_name, updated_at=excluded.updated_at""",
                (eq_id, hospital_id, payload.name, payload.category, payload.total_qty, payload.available_qty, payload.in_use_qty, payload.out_of_service_qty, payload.status, actor.full_name, now),
            )
            self._audit(actor.user_id, actor.role, "hospital_update_equipment", "hospital_equipment", eq_id, payload.model_dump())
            self._conn.commit()
            row = self._conn.execute("select * from hospital_equipment where id = ?", (eq_id,)).fetchone()
            return dict(row)

    def hospital_delete_or_deactivate_equipment(self, actor: Actor, hospital_id: str, equipment_id: str) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "equipment_manager", "emergency_coordinator"})
        with self._lock:
            eq = self._conn.execute(
                "select * from hospital_equipment where id = ? and hospital_id = ?",
                (equipment_id, hospital_id),
            ).fetchone()
            if not eq:
                raise HTTPException(status_code=404, detail="Equipment item not found for this hospital")
            self._conn.execute("delete from hospital_equipment where id = ? and hospital_id = ?", (equipment_id, hospital_id))
            self._audit(actor.user_id, actor.role, "hospital_delete_equipment", "hospital_equipment", equipment_id, {"name": eq["name"]})
            self._conn.commit()
            return {"deleted": True, "deactivated": False, "id": equipment_id}

    def hospital_upsert_specialist(self, actor: Actor, hospital_id: str, payload: HospitalSpecialistUpdatePayload) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "emergency_coordinator"})
        now = _now_iso()
        avail_date = (payload.availability_date or now[:10])[:10]
        with self._lock:
            sid = payload.id
            if not sid:
                existing = self._conn.execute(
                    "select id from hospital_specialists where hospital_id = ? and lower(doctor_name) = lower(?) and lower(specialization) = lower(?)",
                    (hospital_id, payload.doctor_name.strip(), payload.specialization.strip()),
                ).fetchone()
                sid = existing["id"] if existing else str(uuid.uuid4())
            self._conn.execute(
                """insert into hospital_specialists
                   (id, hospital_id, doctor_name, specialization, is_present, availability_date, attendance_source, biometric_device_ref, updated_by, updated_by_name, updated_at)
                   values (?,?,?,?,?,?,?,?,?,?,?)
                   on conflict(id) do update set
                     doctor_name=excluded.doctor_name, specialization=excluded.specialization,
                     is_present=excluded.is_present, availability_date=excluded.availability_date,
                     attendance_source=excluded.attendance_source, biometric_device_ref=excluded.biometric_device_ref,
                     updated_by=excluded.updated_by, updated_by_name=excluded.updated_by_name, updated_at=excluded.updated_at""",
                (sid, hospital_id, payload.doctor_name.strip(), payload.specialization.strip(), int(payload.is_present), avail_date, payload.attendance_source, payload.biometric_device_ref, actor.user_id, actor.full_name, now),
            )
            self._audit(actor.user_id, actor.role, "hospital_upsert_specialist", "hospital_specialist", sid, payload.model_dump())
            self._conn.commit()
            row = self._conn.execute("select * from hospital_specialists where id = ?", (sid,)).fetchone()
            return {**dict(row), "is_present": bool(row["is_present"])}

    def hospital_delete_specialist(self, actor: Actor, hospital_id: str, specialist_id: str) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "emergency_coordinator"})
        with self._lock:
            row = self._conn.execute("select * from hospital_specialists where id = ? and hospital_id = ?", (specialist_id, hospital_id)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Specialist entry not found for this hospital")
            self._conn.execute("delete from hospital_specialists where id = ? and hospital_id = ?", (specialist_id, hospital_id))
            self._audit(actor.user_id, actor.role, "hospital_delete_specialist", "hospital_specialist", specialist_id, {"doctor_name": row["doctor_name"]})
            self._conn.commit()
            return {"deleted": True, "id": specialist_id}

    def hospital_log_equipment_maintenance(
        self, actor: Actor, hospital_id: str, equipment_id: str, payload: EquipmentMaintenanceCreatePayload
    ) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "equipment_manager", "emergency_coordinator"})
        now = _now_iso()
        with self._lock:
            eq = self._conn.execute(
                "select * from hospital_equipment where id = ? and hospital_id = ?",
                (equipment_id, hospital_id),
            ).fetchone()
            if not eq:
                raise HTTPException(status_code=404, detail="Equipment item not found for this hospital")
            mid = str(uuid.uuid4())
            self._conn.execute(
                "insert into equipment_maintenance_records (id, equipment_id, hospital_id, action, notes, performed_by, performed_at) values (?,?,?,?,?,?,?)",
                (mid, equipment_id, hospital_id, payload.action, payload.notes, actor.user_id, now),
            )
            if payload.action == "marked_out_of_service":
                self._conn.execute(
                    "update hospital_equipment set status = 'under_maintenance', updated_by_name = ?, updated_at = ? where id = ?",
                    (actor.full_name, now, equipment_id),
                )
            elif payload.action in {"repair", "calibration", "restocked"} and eq["status"] in {"under_maintenance", "out_of_service"}:
                self._conn.execute(
                    "update hospital_equipment set status = 'available', updated_by_name = ?, updated_at = ? where id = ?",
                    (actor.full_name, now, equipment_id),
                )
            self._audit(actor.user_id, actor.role, "hospital_log_equipment_maintenance", "hospital_equipment", equipment_id, payload.model_dump())
            self._conn.commit()
            row = self._conn.execute("select * from equipment_maintenance_records where id = ?", (mid,)).fetchone()
            return dict(row)

    def hospital_list_notifications(self, actor: Actor) -> list[dict[str, Any]]:
        self._require_hospital_staff(actor, actor.hospital_id)
        rows = self._conn.execute(
            "select * from notifications where user_id = ? order by created_at desc limit 50",
            (actor.user_id,),
        ).fetchall()
        return [dict(r) for r in rows]

    def hospital_mark_notification_read(self, actor: Actor, notification_id: str) -> dict[str, Any]:
        self._require_hospital_staff(actor, actor.hospital_id)
        now = _now_iso()
        with self._lock:
            row = self._conn.execute(
                "select * from notifications where id = ? and user_id = ?",
                (notification_id, actor.user_id),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Notification not found")
            self._conn.execute(
                "update notifications set read_at = coalesce(read_at, ?) where id = ? and user_id = ?",
                (now, notification_id, actor.user_id),
            )
            self._conn.commit()
            updated = self._conn.execute("select * from notifications where id = ?", (notification_id,)).fetchone()
            return dict(updated)

    def get_hospital_dashboard(self, actor: Actor) -> dict[str, Any]:
        hid, eff_role = self._require_hospital_staff(actor, actor.hospital_id)
        hosp = self._conn.execute("select * from hospitals where id = ?", (hid,)).fetchone()
        if not hosp:
            raise HTTPException(status_code=404, detail="Hospital not found")
        if hosp["verification_status"] != "verified":
            raise HTTPException(status_code=403, detail="Hospital registration is pending verification or suspended")
        staff_row = self._conn.execute("select * from hospital_staff where user_id = ?", (actor.user_id,)).fetchone()
        cap_row = self._conn.execute("select * from hospital_capacity where hospital_id = ?", (hid,)).fetchone()
        read_row = self._conn.execute("select * from hospital_readiness where hospital_id = ?", (hid,)).fetchone()
        eq_rows = self._conn.execute("select * from hospital_equipment where hospital_id = ? order by name asc", (hid,)).fetchall()
        spec_rows = self._conn.execute("select * from hospital_specialists where hospital_id = ? order by is_present desc, specialization asc, doctor_name asc", (hid,)).fetchall()
        maint_rows = self._conn.execute(
            "select * from equipment_maintenance_records where hospital_id = ? order by performed_at desc limit 30",
            (hid,),
        ).fetchall()
        resp_rows = self._conn.execute(
            """select hr.id as response_id, hr.request_id, hr.hospital_id, hr.status as response_status,
                      hr.is_selected, hr.suggested_hospital_id, hr.decline_reason, hr.created_at as resp_created_at, hr.responded_at,
                      er.reference, er.emergency_type, er.priority, er.request_status, er.driver_status, er.admission_status,
                      er.patient_name, er.patient_age, er.notes, er.latitude, er.longitude, er.eta_minutes,
                      er.receiving_hospital_id, er.reserved_bed_category, er.reserved_equipment_id,
                      er.user_id as patient_user_id, er.driver_id, er.created_at, er.updated_at,
                      d.full_name as driver_name, d.ambulance_registration, d.ambulance_type,
                      d.latitude as driver_latitude, d.longitude as driver_longitude,
                      d.location_source as driver_location_source, d.location_updated_at as driver_location_updated_at
                 from hospital_responses hr
                 join emergency_requests er on er.id = hr.request_id
                 left join drivers d on d.user_id = er.driver_id
                where hr.hospital_id = ?
                order by coalesce(hr.created_at, er.created_at) desc limit 50""",
            (hid,),
        ).fetchall()
        trip_rows = self._conn.execute(
            """select er.*, d.full_name as driver_name, d.ambulance_registration, d.ambulance_type,
                      d.latitude as driver_latitude, d.longitude as driver_longitude,
                      d.location_source as driver_location_source, d.location_updated_at as driver_location_updated_at
                 from emergency_requests er
                 left join drivers d on d.user_id = er.driver_id
                where er.hospital_id = ?
                order by er.updated_at desc limit 50""",
            (hid,),
        ).fetchall()
        notif_rows = self._conn.execute(
            "select * from notifications where user_id = ? order by created_at desc limit 50",
            (actor.user_id,),
        ).fetchall()
        redirect_rows = self._conn.execute(
            "select id, name, city, is_accepting_emergencies, is_demo from hospitals where verification_status = 'verified' and id <> ? order by name asc",
            (hid,),
        ).fetchall()

        hosp_dict = dict(hosp)
        try:
            hosp_dict["departments"] = json.loads(hosp_dict.get("departments_json") or "[]")
        except Exception:
            hosp_dict["departments"] = []
        hosp_dict["is_accepting_emergencies"] = bool(hosp_dict.get("is_accepting_emergencies"))
        hosp_dict["is_demo"] = bool(hosp_dict.get("is_demo"))

        staff_dict = dict(staff_row) if staff_row else {
            "user_id": actor.user_id,
            "hospital_id": hid,
            "full_name": actor.full_name or "Hospital Staff",
            "mobile": None,
            "designation": eff_role.replace("_", " ").title(),
            "department": "Emergency Operations",
            "staff_role": eff_role,
            "is_active": True,
            "can_manage_availability": eff_role == "hospital_admin",
        }
        staff_dict["is_active"] = bool(staff_dict.get("is_active", True))
        staff_dict["can_manage_availability"] = bool(staff_dict.get("can_manage_availability", False))

        cap = dict(cap_row) if cap_row else {"hospital_id": hid}
        cap["trauma_available"] = bool(cap.get("trauma_available", False))

        readiness = dict(read_row) if read_row else {"hospital_id": hid, "acceptance_status": "unconfirmed"}
        for bcol in ("ed_available", "icu_ready", "oxygen_ready", "equipment_ready", "temporary_overload"):
            readiness[bcol] = bool(readiness.get(bcol, False))

        requests_out: list[dict[str, Any]] = []
        for r in resp_rows:
            loc = self._conn.execute(
                "select latitude, longitude, heading, speed_kmh, source, recorded_at from driver_locations where emergency_id = ? order by id desc limit 1",
                (r["request_id"],),
            ).fetchone()
            contacts = [
                {
                    "id": ec["id"],
                    "name": ec["name"],
                    "relationship": ec["relationship"],
                    "phone": ec["phone"],
                    "priority_order": int(ec["priority_order"] or 1),
                }
                for ec in self._conn.execute(
                    "select id, name, relationship, phone, priority_order from emergency_contacts where user_id = ? order by priority_order asc, created_at asc",
                    (r["patient_user_id"],),
                ).fetchall()
            ]
            prep = self._conn.execute(
                "select preparation_status, updated_at from hospital_patient_preparations where request_id = ? and hospital_id = ?",
                (r["request_id"], hid),
            ).fetchone()
            requests_out.append({
                "response_id": r["response_id"],
                "emergency_id": r["request_id"],
                "reference": r["reference"],
                "response_status": r["response_status"],
                "is_selected": bool(r["is_selected"]),
                "receiving_hospital_id": r["receiving_hospital_id"],
                "preparation_status": prep["preparation_status"] if prep else None,
                "preparation_updated_at": prep["updated_at"] if prep else None,
                "suggested_hospital_id": r["suggested_hospital_id"],
                "decline_reason": r["decline_reason"],
                "notified_at": r["resp_created_at"] or r["created_at"],
                "responded_at": r["responded_at"],
                "emergency_type": r["emergency_type"],
                "priority": r["priority"],
                "request_status": r["request_status"],
                "driver_status": r["driver_status"],
                "admission_status": r["admission_status"],
                "pickup_address": "Area Redacted (Hospital View)",
                "latitude": r["latitude"],
                "longitude": r["longitude"],
                "patient_name": r["patient_name"],
                "patient_age": r["patient_age"],
                "patient_emergency_contacts": contacts,
                "notes": r["notes"],
                "eta_minutes": r["eta_minutes"],
                "driver_first_name": r["driver_name"].split(" ")[0] if r["driver_name"] else None,
                "ambulance_registration": r["ambulance_registration"],
                "ambulance_type": r["ambulance_type"],
                "last_known_location": dict(loc) if loc else (
                    {
                        "latitude": r["driver_latitude"],
                        "longitude": r["driver_longitude"],
                        "source": r["driver_location_source"] or "demo",
                        "recorded_at": r["driver_location_updated_at"],
                    } if r["driver_latitude"] is not None else None
                ),
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            })

        trips_out: list[dict[str, Any]] = []
        for t in trip_rows:
            loc = self._conn.execute(
                "select latitude, longitude, heading, speed_kmh, source, recorded_at from driver_locations where emergency_id = ? order by id desc limit 1",
                (t["id"],),
            ).fetchone()
            trips_out.append({
                "trip_id": t["id"],
                "request_id": t["id"],
                "emergency_id": t["id"],
                "reference": t["reference"],
                "emergency_type": t["emergency_type"],
                "priority": t["priority"],
                "patient_name": t["patient_name"],
                "patient_age": t["patient_age"],
                "notes": t["notes"],
                "pickup_address": "Area Redacted (Hospital View)",
                "patient_latitude": t["latitude"],
                "patient_longitude": t["longitude"],
                "driver_first_name": t["driver_name"].split(" ")[0] if t["driver_name"] else None,
                "ambulance_registration": t["ambulance_registration"],
                "ambulance_type": t["ambulance_type"],
                "request_status": t["request_status"],
                "driver_status": t["driver_status"],
                "admission_status": t["admission_status"] or "incoming",
                "eta_minutes": t["eta_minutes"],
                "last_known_location": dict(loc) if loc else (
                    {
                        "latitude": t["driver_latitude"],
                        "longitude": t["driver_longitude"],
                        "source": t["driver_location_source"] or "demo",
                        "recorded_at": t["driver_location_updated_at"],
                    } if t["driver_latitude"] is not None else None
                ),
                "created_at": t["created_at"],
                "updated_at": t["updated_at"],
            })

        equipment_out = [dict(e) for e in eq_rows]
        specialists_out = [{**dict(sp), "is_present": bool(sp["is_present"])} for sp in spec_rows]
        maint_out = [dict(m) for m in maint_rows]
        notifs_out = [dict(n) for n in notif_rows]
        redirects_out = [{**dict(rh), "is_accepting_emergencies": bool(rh["is_accepting_emergencies"]), "is_demo": bool(rh["is_demo"])} for rh in redirect_rows]

        return {
            "hospital": hosp_dict,
            "staff": staff_dict,
            "staff_roster": [staff_dict],
            "capacity": cap,
            "readiness": readiness,
            "equipment": equipment_out,
            "specialists": specialists_out,
            "maintenance_records": maint_out,
            "requests": requests_out,
            "incoming_trips": trips_out,
            "notifications": notifs_out,
            "redirect_hospitals": redirects_out,
            "stats": _compute_hospital_stats(cap, readiness, equipment_out, requests_out, trips_out),
            "capabilities": {
                "staff_roster_scope": "self_only_rls",
                "bed_model": "aggregate_category_counts",
                "realtime_mode": "websocket_with_polling_fallback",
                "privacy_redaction": "hospital_get_emergency",
                "specialists_enabled": True,
            },
        }

    def hospital_update_readiness(self, actor: Actor, hospital_id: str, payload: HospitalReadinessUpdatePayload) -> dict[str, Any]:
        self._require_hospital_staff(actor, hospital_id, {"hospital_admin", "emergency_coordinator"})
        now = _now_iso()
        with self._lock:
            self._conn.execute(
                """update hospital_readiness
                      set ed_available=?, doctors_available=?, nurses_available=?, icu_ready=?, oxygen_ready=?,
                          equipment_ready=?, temporary_overload=?, acceptance_status=?, notes=?, updated_by=?, updated_at=?
                    where hospital_id=?""",
                (
                    int(payload.ed_available), payload.doctors_available, payload.nurses_available,
                    int(payload.icu_ready), int(payload.oxygen_ready), int(payload.equipment_ready),
                    int(payload.temporary_overload), payload.acceptance_status, payload.notes,
                    actor.user_id, now, hospital_id,
                ),
            )
            self._audit(actor.user_id, actor.role, "hospital_update_readiness", "hospital", hospital_id, payload.model_dump())
            self._conn.commit()
            row = self._conn.execute("select * from hospital_readiness where hospital_id = ?", (hospital_id,)).fetchone()
            return dict(row)

    def hospital_set_availability(self, actor: Actor, hospital_id: str, payload: HospitalAvailabilityUpdatePayload) -> dict[str, Any]:
        if actor.hospital_id != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot modify another hospital's availability")
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                staff = self._conn.execute(
                    "select * from hospital_staff where user_id = ? and hospital_id = ?",
                    (actor.user_id, hospital_id),
                ).fetchone()
                staff_role = staff["staff_role"] if staff else actor.staff_role
                is_active = bool(staff["is_active"]) if staff else True
                can_coord_manage = bool(staff["can_manage_availability"]) if staff else False
                if not is_active:
                    raise HTTPException(status_code=403, detail="Inactive hospital staff account")
                if staff_role != "hospital_admin" and not (staff_role == "emergency_coordinator" and can_coord_manage):
                    raise HTTPException(status_code=403, detail="Only hospital_admin or an authorized emergency_coordinator may change hospital availability")

                hosp = self._conn.execute("select * from hospitals where id = ?", (hospital_id,)).fetchone()
                if not hosp:
                    raise HTTPException(status_code=404, detail="Hospital not found")
                if payload.is_accepting_emergencies:
                    if hosp["verification_status"] != "verified":
                        raise HTTPException(status_code=403, detail="Hospital registration is not verified")
                    hr = self._conn.execute("select * from hospital_readiness where hospital_id = ?", (hospital_id,)).fetchone()
                    missing: list[str] = []
                    if not hr:
                        missing.append("Confirm and save Clinical Readiness in the Readiness tab")
                    else:
                        if not hr["updated_at"]:
                            missing.append("Save Readiness at least once in the Readiness tab")
                        if (hr["acceptance_status"] or "unconfirmed") not in {"accepting", "limited"}:
                            missing.append("Select Acceptance Mode (Accepting Emergencies or Limited Capacity)")
                        if not hr["ed_available"]:
                            missing.append("Turn ON Emergency Department (ED) Open")
                        if hr["temporary_overload"]:
                            missing.append("Turn OFF Temporary Overload Mode")
                        if int(hr["doctors_available"] or 0) < 1:
                            missing.append("Set Doctors On Duty to at least 1")
                    if missing:
                        raise HTTPException(
                            status_code=409,
                            detail=f"Cannot enable Ready to Receive: {'; '.join(missing)}.",
                        )

                prev = bool(hosp["is_accepting_emergencies"])
                reason = payload.reason.strip() if payload.reason and payload.reason.strip() else None
                self._conn.execute(
                    """update hospitals
                          set is_accepting_emergencies = ?,
                              availability_updated_by = ?,
                              availability_updated_at = ?,
                              availability_reason = ?
                        where id = ?""",
                    (1 if payload.is_accepting_emergencies else 0, actor.user_id, now, reason, hospital_id),
                )
                self._audit(
                    actor.user_id,
                    staff_role or actor.role,
                    "hospital_availability_changed",
                    "hospital",
                    hospital_id,
                    {"previous_accepting": prev, "new_accepting": payload.is_accepting_emergencies, "reason": reason},
                )
                self._conn.commit()
                updated = self._conn.execute("select * from hospitals where id = ?", (hospital_id,)).fetchone()
                out = dict(updated)
                out["is_accepting_emergencies"] = bool(out["is_accepting_emergencies"])
                return out
            except HTTPException:
                self._conn.rollback()
                raise

    def driver_submit_equipment_check(self, actor: Actor, payload: EquipmentChecklistPayload) -> dict[str, Any]:
        cid = str(uuid.uuid4())
        now = _now_iso()
        with self._lock:
            self._conn.execute(
                """insert into ambulance_equipment_checks
                   (id, driver_id, oxygen_ready, defibrillator_ready, stretcher_ready, first_aid_ready, suction_ready, monitor_ready, notes, checked_at)
                   values (?,?,?,?,?,?,?,?,?,?)""",
                (cid, actor.user_id, int(payload.oxygen_ready), int(payload.defibrillator_ready), int(payload.stretcher_ready), int(payload.first_aid_ready), int(payload.suction_ready), int(payload.monitor_ready), payload.notes, now),
            )
            self._conn.commit()
            return {"id": cid, "driver_id": actor.user_id, "checked_at": now, **payload.model_dump()}

    def driver_report_issue(self, actor: Actor, payload: VehicleIssuePayload) -> dict[str, Any]:
        iid = str(uuid.uuid4())
        now = _now_iso()
        with self._lock:
            self._conn.execute(
                "insert into vehicle_issue_reports (id, driver_id, category, severity, description, status, created_at) values (?,?,?,?,?,'open',?)",
                (iid, actor.user_id, payload.category, payload.severity, payload.description.strip(), now),
            )
            self._audit(actor.user_id, actor.role, "driver_reported_issue", "vehicle_issue", iid, payload.model_dump())
            self._conn.commit()
            return {"id": iid, "driver_id": actor.user_id, "status": "open", "created_at": now, **payload.model_dump()}

    def register_hospital(self, payload: HospitalRegistrationPayload, existing_user_id: str | None = None) -> dict[str, Any]:
        now = _now_iso()
        norm_name = payload.hospital_name.strip()
        norm_reg = payload.registration_number.strip().upper()
        norm_email = payload.admin_email.strip().lower()
        norm_official_email = payload.official_email.strip().lower()

        with self._lock:
            self._conn.execute("begin immediate")
            try:
                dup_name = self._conn.execute(
                    "select id from hospitals where lower(trim(name)) = lower(?)",
                    (norm_name,),
                ).fetchone()
                if dup_name:
                    raise HTTPException(status_code=409, detail="A hospital with this official name is already registered")

                dup_reg = self._conn.execute(
                    "select id from hospitals where upper(trim(coalesce(registration_number, ''))) = ?",
                    (norm_reg,),
                ).fetchone()
                if dup_reg:
                    raise HTTPException(status_code=409, detail="A hospital with this registration/license number is already registered")

                dup_email = self._conn.execute(
                    "select user_id from app_users where lower(email) = ?",
                    (norm_email,),
                ).fetchone()
                if dup_email:
                    raise HTTPException(status_code=409, detail="An account with this administrator email already exists")

                uid = existing_user_id or f"hosp-app-{uuid.uuid4().hex[:12]}"
                hid = str(uuid.uuid4())
                aid = str(uuid.uuid4())
                vid = str(uuid.uuid4())
                app_ref = f"HOSP-{hid[:8].upper()}"

                self._conn.execute(
                    "insert into app_users (user_id, full_name, email, phone, created_at) values (?,?,?,?,?)",
                    (uid, payload.admin_full_name.strip(), norm_email, payload.admin_mobile.strip(), now),
                )
                # Registration ONLY creates citizen role; never hospital_staff or hospital_admin!
                self._conn.execute(
                    "insert or ignore into user_roles (user_id, role, created_at) values (?,?,?)",
                    (uid, "citizen", now),
                )
                self._conn.execute(
                    """insert into hospitals
                       (id, name, hospital_type, address, city, state, pin_code, phone, official_email, website,
                        latitude, longitude, registration_number, issuing_authority, registration_valid_until,
                        verification_status, is_accepting_emergencies, is_demo)
                       values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',0,0)""",
                    (
                        hid,
                        norm_name,
                        payload.hospital_type,
                        payload.address.strip(),
                        payload.city.strip(),
                        payload.state.strip(),
                        payload.pin_code.strip(),
                        payload.official_phone.strip(),
                        norm_official_email,
                        payload.website,
                        payload.latitude,
                        payload.longitude,
                        norm_reg,
                        payload.issuing_authority.strip(),
                        payload.registration_valid_until,
                    ),
                )
                self._conn.execute("insert into hospital_capacity (hospital_id) values (?)", (hid,))
                self._conn.execute(
                    "insert into hospital_readiness (hospital_id, acceptance_status) values (?,'unconfirmed')",
                    (hid,),
                )
                self._conn.execute(
                    """insert into role_applications
                       (id, user_id, requested_role, status, full_name, mobile, designation, department, hospital_id, created_at)
                       values (?,?,'hospital_staff','pending',?,?,?,?,?,?)""",
                    (aid, uid, payload.admin_full_name.strip(), payload.admin_mobile.strip(), "Hospital Administrator", "Hospital Administration", hid, now),
                )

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
                    "application_reference": app_ref,
                    "official_registry_verified": False,
                }
                regs = {r["registration_number"] for r in self._conn.execute("select registration_number from hospitals where id <> ? and registration_number is not null", (hid,)).fetchall()}
                eval_res = evaluate_application_verification("hospital", extracted, regs)
                outcome = "needs_review" if eval_res["outcome"] == "verified" else eval_res["outcome"]
                self._conn.execute(
                    """insert into verification_records
                       (id, subject_type, subject_id, application_id, submitted_by, extracted_data_json, checks_json, ai_confidence, outcome, created_at)
                       values (?,'hospital',?,?,?,?,?,?,?,?)""",
                    (vid, hid, aid, uid, json.dumps(extracted), json.dumps(eval_res["checks"]), eval_res["ai_confidence"], outcome, now),
                )
                self._audit(
                    uid,
                    "applicant",
                    "hospital_registration_submitted",
                    "hospital",
                    hid,
                    {"application_id": aid, "application_reference": app_ref, "registration_number": norm_reg},
                )
                self._conn.commit()
                return {
                    "user_id": uid,
                    "application_id": aid,
                    "application_reference": app_ref,
                    "verification_record_id": vid,
                    "hospital_id": hid,
                    "hospital_name": norm_name,
                    "admin_email": norm_email,
                    "email_confirmation_required": False,
                    "application_status": "pending",
                    "hospital_verification_status": "pending",
                    "verification_outcome": outcome,
                    "is_accepting_emergencies": False,
                    "created_at": now,
                }
            except HTTPException:
                self._conn.rollback()
                raise

    def get_hospital_registration_status(self, actor: Actor) -> dict[str, Any]:
        ra = self._conn.execute(
            "select * from role_applications where user_id = ? and requested_role = 'hospital_staff' order by created_at desc limit 1",
            (actor.user_id,),
        ).fetchone()
        if not ra:
            raise HTTPException(status_code=404, detail="No hospital registration application found for this account")
        hosp = self._conn.execute("select * from hospitals where id = ?", (ra["hospital_id"],)).fetchone() if ra["hospital_id"] else None
        vr = self._conn.execute(
            "select * from verification_records where application_id = ? order by created_at desc limit 1",
            (ra["id"],),
        ).fetchone()
        extracted = json.loads(vr["extracted_data_json"] or "{}") if vr else {}
        hosp_ver = hosp["verification_status"] if hosp else "pending"
        staff_row = self._conn.execute(
            "select is_active, staff_role from hospital_staff where user_id = ? and hospital_id = ?",
            (actor.user_id, ra["hospital_id"]),
        ).fetchone() if ra["hospital_id"] else None
        can_access = bool("hospital_staff" in actor.roles and hosp and hosp_ver == "verified" and staff_row and staff_row["is_active"])
        return {
            "application_id": ra["id"],
            "application_reference": extracted.get("application_reference") or (f"HOSP-{str(ra['hospital_id'])[:8].upper()}" if ra["hospital_id"] else ra["id"][:8].upper()),
            "hospital_id": ra["hospital_id"],
            "hospital_name": hosp["name"] if hosp else extracted.get("hospital_name") or "Hospital Applicant",
            "application_status": ra["status"],
            "hospital_verification_status": hosp_ver,
            "verification_outcome": vr["outcome"] if vr else "needs_review",
            "reviewer_note": (vr["reviewer_note"] if vr and vr["reviewer_note"] else ra["review_note"]),
            "is_accepting_emergencies": bool(hosp["is_accepting_emergencies"]) if hosp else False,
            "can_access_dashboard": can_access,
            "created_at": ra["created_at"],
        }

    def submit_verification_application(self, actor: Actor, subject_type: str, subject_id: str | None, application_id: str, extracted_data: dict[str, Any]) -> dict[str, Any]:
        vid = str(uuid.uuid4())
        now = _now_iso()
        with self._lock:
            if not application_id:
                raise HTTPException(status_code=400, detail="application_id is required to submit verification evidence")
            ra = self._conn.execute("select * from role_applications where id = ?", (application_id,)).fetchone()
            if not ra or ra["user_id"] != actor.user_id or ra["status"] == "rejected":
                raise HTTPException(status_code=403, detail="Valid role_application owned by applicant is required")

            if subject_type in {"driver", "ambulance"} and ra["requested_role"] != "driver":
                raise HTTPException(status_code=403, detail="role_application requested_role must match driver verification")
            if subject_type in {"hospital", "equipment"} and ra["requested_role"] != "hospital_staff":
                raise HTTPException(status_code=403, detail="role_application requested_role must match hospital verification")

            resolved_subject_id = subject_id
            if subject_type == "driver":
                if resolved_subject_id is not None and resolved_subject_id != actor.user_id:
                    raise HTTPException(status_code=403, detail="Cannot submit driver verification for another user")
                resolved_subject_id = actor.user_id
            elif subject_type == "ambulance":
                if not resolved_subject_id:
                    raise HTTPException(status_code=400, detail="subject_id is required for ambulance verification")
                amb = self._conn.execute("select * from ambulances where id = ? and driver_id = ?", (resolved_subject_id, actor.user_id)).fetchone()
                if not amb:
                    raise HTTPException(status_code=403, detail="Ambulance does not belong to applicant")
            elif subject_type == "hospital":
                if not ra["hospital_id"]:
                    raise HTTPException(status_code=400, detail="role_application must reference hospital_id")
                if resolved_subject_id is not None and resolved_subject_id != ra["hospital_id"]:
                    raise HTTPException(status_code=403, detail="subject_id must match linked role_application.hospital_id")
                resolved_subject_id = ra["hospital_id"]
            elif subject_type == "equipment":
                if not ra["hospital_id"]:
                    raise HTTPException(status_code=400, detail="role_application must reference hospital_id")
                if not resolved_subject_id:
                    raise HTTPException(status_code=400, detail="subject_id is required for equipment verification")
                eq = self._conn.execute(
                    "select id from hospital_equipment where id = ? and hospital_id = ?",
                    (resolved_subject_id, ra["hospital_id"]),
                ).fetchone()
                if not eq:
                    raise HTTPException(status_code=403, detail="Equipment item does not belong to applicant hospital")

            self._conn.execute(
                """insert into verification_records
                   (id, subject_type, subject_id, application_id, submitted_by, extracted_data_json, checks_json, ai_confidence, outcome, created_at)
                   values (?,?,?,?,?,?,?,?,?,?)""",
                (vid, subject_type, resolved_subject_id, application_id, actor.user_id, json.dumps(extracted_data), "[]", None, "needs_review", now),
            )
            self._audit(actor.user_id, actor.role, "verification_submitted", "verification_record", vid, {"subject_type": subject_type, "subject_id": resolved_subject_id, "application_id": application_id})
            self._conn.commit()
            return {"id": vid, "subject_type": subject_type, "subject_id": resolved_subject_id, "application_id": application_id, "submitted_by": actor.user_id, "outcome": "needs_review", "reviewer_decision": None, "created_at": now}

    def appeal_verification(self, actor: Actor, record_id: str, appeal_note: str) -> dict[str, Any]:
        with self._lock:
            rec = self._conn.execute("select * from verification_records where id = ?", (record_id,)).fetchone()
            if not rec or rec["submitted_by"] != actor.user_id:
                raise HTTPException(status_code=404, detail="Verification record not found")
            if rec["outcome"] != "failed":
                raise HTTPException(status_code=409, detail="Only failed verification records can be appealed")
            self._conn.execute(
                "update verification_records set outcome='needs_review', reviewer_decision='appeal_requested', reviewer_note=? where id=?",
                (appeal_note.strip(), record_id),
            )
            self._audit(actor.user_id, actor.role, "verification_appealed", "verification_record", record_id, {"appeal_note": appeal_note.strip()})
            self._conn.commit()
            return {"id": record_id, "outcome": "needs_review", "reviewer_decision": "appeal_requested", "appeal_note": appeal_note.strip()}

    def list_public_hospital_availability(self, hospital_id: str | None = None) -> list[dict[str, Any]]:
        query = """
            select h.id as hospital_id, hr.ed_available, hr.icu_ready, hr.oxygen_ready, hr.equipment_ready,
                   hr.temporary_overload, hr.acceptance_status, hr.updated_at as readiness_updated_at
              from hospitals h
              left join hospital_readiness hr on hr.hospital_id = h.id
             where h.verification_status = 'verified'
        """
        params: tuple[Any, ...] = ()
        if hospital_id:
            query += " and h.id = ?"
            params = (hospital_id,)
        rows = self._conn.execute(query, params).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            cats = [
                er["category"]
                for er in self._conn.execute(
                    "select distinct category from hospital_equipment where hospital_id = ? and status = 'available' and available_qty > 0 and verification_status = 'verified' order by category",
                    (r["hospital_id"],),
                ).fetchall()
            ]
            out.append({
                "hospital_id": r["hospital_id"],
                "is_readiness_confirmed": bool(r["readiness_updated_at"] and r["acceptance_status"] != "unconfirmed"),
                "acceptance_status": r["acceptance_status"] or "unconfirmed",
                "ed_available": bool(r["ed_available"]),
                "icu_ready": bool(r["icu_ready"]),
                "oxygen_ready": bool(r["oxygen_ready"]),
                "equipment_ready": bool(r["equipment_ready"]),
                "temporary_overload": bool(r["temporary_overload"]),
                "readiness_updated_at": r["readiness_updated_at"],
                "available_equipment_categories": cats,
            })
        return out

    def evaluate_verification(self, actor: Actor, subject_type: str, subject_id: str | None, application_id: str | None, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            regs = set()
            for r in self._conn.execute("select ambulance_registration from drivers").fetchall():
                regs.add(r["ambulance_registration"])
            for r in self._conn.execute("select registration_number from hospitals where registration_number is not null").fetchall():
                regs.add(r["registration_number"])
            result = evaluate_application_verification(subject_type, fields, regs)
            vid = str(uuid.uuid4())
            now = _now_iso()
            self._conn.execute(
                """insert into verification_records
                   (id, subject_type, subject_id, application_id, submitted_by, extracted_data_json, checks_json, ai_confidence, outcome, created_at)
                   values (?,?,?,?,?,?,?,?,?,?)""",
                (vid, subject_type, subject_id, application_id, actor.user_id, json.dumps(result["extracted_data"]), json.dumps(result["checks"]), result["ai_confidence"], result["outcome"], now),
            )
            self._audit(actor.user_id, actor.role, "ai_verification_evaluated", "verification_record", vid, {"outcome": result["outcome"], "ai_confidence": result["ai_confidence"]})
            self._conn.commit()
            return {"id": vid, "subject_type": subject_type, "subject_id": subject_id, "application_id": application_id, **result, "reviewer_decision": None, "reviewer_note": None, "created_at": now}

    def admin_list_verifications(self, outcome_filter: str | None = None) -> list[dict[str, Any]]:
        where = " where vr.outcome = ?" if outcome_filter else ""
        params: tuple[Any, ...] = (outcome_filter,) if outcome_filter else ()
        rows = self._conn.execute(
            f"""select vr.*, ra.user_id as app_user_id, ra.requested_role, ra.status as app_status, ra.hospital_id as app_hospital_id,
                       ra.full_name as ra_full_name, ra.mobile as ra_mobile, ra.review_note as ra_review_note,
                       d.full_name as drv_name, d.mobile as drv_mobile, d.licence_number as drv_licence,
                       d.ambulance_registration as drv_amb_reg, d.ambulance_type as drv_amb_type,
                       d.verification_status as drv_ver_status, d.is_suspended as drv_suspended,
                       h.name as hosp_name, h.hospital_type as hosp_type, h.address as hosp_address, h.city as hosp_city,
                       h.state as hosp_state, h.pin_code as hosp_pin_code, h.phone as hosp_phone,
                       h.official_email as hosp_email, h.website as hosp_website, h.operating_hours as hosp_operating_hours,
                       h.registration_number as hosp_reg_no, h.issuing_authority as hosp_authority,
                       h.registration_valid_until as hosp_valid_until, h.verification_status as hosp_ver_status
                  from verification_records vr
                  left join role_applications ra on ra.id = vr.application_id
                  left join drivers d on d.user_id = coalesce(vr.subject_id, vr.submitted_by, ra.user_id)
                  left join hospitals h on h.id = coalesce(vr.subject_id, ra.hospital_id)
                  {where}
                 order by vr.created_at desc""",
            params,
        ).fetchall()

        seen_app_ids: set[str] = set()
        items: list[dict[str, Any]] = []
        for r in rows:
            if r["application_id"]:
                seen_app_ids.add(str(r["application_id"]))
            extracted = json.loads(r["extracted_data_json"] or "{}")
            checks = json.loads(r["checks_json"] or "[]")
            eval_fields = {
                **extracted,
                "full_name": extracted.get("full_name") or r["drv_name"] or r["ra_full_name"],
                "hospital_name": extracted.get("hospital_name") or r["hosp_name"],
                "registration_number": extracted.get("registration_number") or r["hosp_reg_no"],
                "address": extracted.get("address") or r["hosp_address"],
                "licence_number": extracted.get("licence_number") or r["drv_licence"],
                "ambulance_registration": extracted.get("ambulance_registration") or r["drv_amb_reg"],
            }
            advisory = evaluate_application_verification(r["subject_type"], eval_fields)
            display_name = (
                (extracted.get("hospital_name") or r["hosp_name"])
                if r["subject_type"] == "hospital"
                else (extracted.get("full_name") or r["drv_name"] or r["ra_full_name"] or "Applicant")
            )
            items.append({
                "record_id": r["id"],
                "subject_type": r["subject_type"],
                "subject_id": r["subject_id"],
                "application_id": r["application_id"],
                "submitted_by": r["submitted_by"] or r["app_user_id"],
                "applicant_name": display_name or "Applicant",
                "applicant_mobile": extracted.get("admin_mobile") or extracted.get("mobile") or r["drv_mobile"] or r["ra_mobile"] or r["hosp_phone"],
                "requested_role": r["requested_role"] or r["subject_type"],
                "application_status": r["app_status"] or ("approved" if (r["drv_ver_status"] == "verified" or r["hosp_ver_status"] == "verified") else "pending"),
                "driver_verification_status": r["drv_ver_status"],
                "driver_suspended": bool(r["drv_suspended"]),
                "hospital_verification_status": r["hosp_ver_status"],
                "hospital_name": extracted.get("hospital_name") or r["hosp_name"],
                "hospital_type": extracted.get("hospital_type") or r["hosp_type"],
                "operating_hours": extracted.get("operating_hours") or r["hosp_operating_hours"] or "24x7",
                "registration_number": extracted.get("registration_number") or r["hosp_reg_no"],
                "issuing_authority": extracted.get("issuing_authority") or r["hosp_authority"],
                "official_email": extracted.get("official_email") or r["hosp_email"],
                "admin_full_name": extracted.get("admin_full_name") or r["ra_full_name"],
                "admin_email": extracted.get("admin_email"),
                "licence_number": extracted.get("licence_number") or r["drv_licence"],
                "ambulance_registration": extracted.get("ambulance_registration") or r["drv_amb_reg"],
                "ambulance_type": extracted.get("ambulance_type") or r["drv_amb_type"],
                "extracted_data": extracted,
                "checks": checks or advisory["checks"],
                "advisory_checks": advisory["checks"],
                "advisory_note": "Advisory completeness check only; verify hospital registration documents or transport records before approving."
                if r["subject_type"] == "hospital"
                else "Advisory completeness check only; external RTO/transport verification is unconfigured.",
                "ai_confidence": r["ai_confidence"] if r["ai_confidence"] is not None else advisory["ai_confidence"],
                "outcome": r["outcome"],
                "reviewer_decision": r["reviewer_decision"],
                "reviewer_note": r["reviewer_note"] or r["ra_review_note"],
                "appeal_note": None,
                "reviewed_at": r["reviewed_at"],
                "created_at": r["created_at"],
                "verification_sync_missing": False,
            })

        if not outcome_filter or outcome_filter == "needs_review":
            pending_apps = self._conn.execute(
                """select ra.*, h.name as hosp_name, h.registration_number as hosp_reg_no, h.verification_status as hosp_ver_status
                     from role_applications ra
                     left join hospitals h on h.id = ra.hospital_id
                    where ra.status = 'pending' order by ra.created_at desc"""
            ).fetchall()
            for a in pending_apps:
                if str(a["id"]) in seen_app_ids:
                    continue
                is_hosp = a["requested_role"] == "hospital_staff"
                items.append({
                    "record_id": None,
                    "subject_type": "hospital" if is_hosp else "driver",
                    "subject_id": a["hospital_id"] if is_hosp else a["user_id"],
                    "application_id": a["id"],
                    "submitted_by": a["user_id"],
                    "applicant_name": (a["hosp_name"] if is_hosp else a["full_name"]) or "Pending Applicant",
                    "applicant_mobile": a["mobile"],
                    "requested_role": a["requested_role"],
                    "application_status": a["status"],
                    "driver_verification_status": None,
                    "driver_suspended": False,
                    "hospital_verification_status": a["hosp_ver_status"],
                    "hospital_name": a["hosp_name"],
                    "registration_number": a["hosp_reg_no"],
                    "admin_full_name": a["full_name"],
                    "licence_number": None,
                    "ambulance_registration": None,
                    "ambulance_type": None,
                    "extracted_data": {},
                    "checks": [],
                    "advisory_checks": [],
                    "advisory_note": "Verification document payload not synced yet (`verification_records` missing).",
                    "ai_confidence": None,
                    "outcome": "needs_review",
                    "reviewer_decision": None,
                    "reviewer_note": a["review_note"],
                    "appeal_note": None,
                    "reviewed_at": None,
                    "created_at": a["created_at"],
                    "verification_sync_missing": True,
                })
        return items

    def _activate_approved_role_application(self, ra: sqlite3.Row, extracted: dict[str, Any], now: str) -> None:
        self._conn.execute(
            "insert or ignore into user_roles (user_id, role, created_at) values (?,?,?)",
            (ra["user_id"], ra["requested_role"], now),
        )
        if ra["requested_role"] == "driver":
            existing_drv = self._conn.execute("select user_id from drivers where user_id=?", (ra["user_id"],)).fetchone()
            if not existing_drv:
                self._conn.execute(
                    """insert into drivers (user_id, full_name, mobile, licence_number, ambulance_registration, ambulance_type, verification_status)
                       values (?,?,?,?,?,?,?)""",
                    (
                        ra["user_id"],
                        str(extracted.get("full_name") or ra["full_name"] or "Approved Driver"),
                        str(extracted.get("mobile") or ra["mobile"] or "+919000000000"),
                        str(extracted.get("licence_number") or f"LIC-{ra['user_id'][:6].upper()}"),
                        str(extracted.get("ambulance_registration") or f"AMB-{ra['user_id'][:6].upper()}"),
                        str(extracted.get("ambulance_type") or "BLS"),
                        "pending",
                    ),
                )
        elif ra["requested_role"] == "hospital_staff" and ra["hospital_id"]:
            is_founding_admin = (ra["designation"] or "") == "Hospital Administrator" or bool(extracted.get("admin_email"))
            staff_role = "hospital_admin" if is_founding_admin else "emergency_coordinator"
            can_avail = 1 if is_founding_admin else 0
            self._conn.execute(
                """insert into hospital_staff
                   (user_id, hospital_id, full_name, mobile, designation, department, staff_role, is_active, can_manage_availability)
                   values (?,?,?,?,?,?,?,1,?)
                   on conflict(user_id) do update set
                     hospital_id=excluded.hospital_id,
                     full_name=excluded.full_name,
                     mobile=excluded.mobile,
                     staff_role=excluded.staff_role,
                     is_active=1,
                     can_manage_availability=excluded.can_manage_availability""",
                (
                    ra["user_id"],
                    ra["hospital_id"],
                    str(extracted.get("admin_full_name") or ra["full_name"] or "Hospital Administrator"),
                    str(extracted.get("admin_mobile") or ra["mobile"] or "+918000000000"),
                    str(ra["designation"] or "Hospital Administrator"),
                    str(ra["department"] or "Hospital Administration"),
                    staff_role,
                    can_avail,
                ),
            )
            self._conn.execute(
                "update hospitals set verification_status = 'verified' where id = ?",
                (ra["hospital_id"],),
            )

    def admin_decide_application(self, actor: Actor, application_id: str, approve: bool, note: str | None) -> dict[str, Any]:
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                ra = self._conn.execute("select * from role_applications where id = ?", (application_id,)).fetchone()
                if not ra:
                    raise HTTPException(status_code=404, detail="Role application not found")
                if ra["status"] != "pending":
                    raise HTTPException(status_code=409, detail="Application already reviewed")
                next_status = "approved" if approve else "rejected"
                self._conn.execute(
                    "update role_applications set status=?, review_note=?, reviewed_at=? where id=?",
                    (next_status, note, now, application_id),
                )
                if approve:
                    self._activate_approved_role_application(ra, {}, now)
                elif ra["requested_role"] == "hospital_staff" and ra["hospital_id"]:
                    self._conn.execute(
                        "update hospitals set verification_status='failed', is_accepting_emergencies=0 where id=?",
                        (ra["hospital_id"],),
                    )
                self._audit(actor.user_id, actor.role, "role_application_reviewed", "role_application", application_id, {"approve": approve, "note": note})
                self._conn.commit()
                return {"id": application_id, "user_id": ra["user_id"], "requested_role": ra["requested_role"], "status": next_status, "review_note": note, "reviewed_at": now}
            except HTTPException:
                self._conn.rollback()
                raise

    def admin_decide_verification(self, actor: Actor, record_id: str, decision: str, note: str | None) -> dict[str, Any]:
        now = _now_iso()
        with self._lock:
            self._conn.execute("begin immediate")
            try:
                rec = self._conn.execute("select * from verification_records where id = ?", (record_id,)).fetchone()
                if not rec:
                    raise HTTPException(status_code=404, detail="Verification record not found")
                extracted = json.loads(rec["extracted_data_json"] or "{}")
                if rec["application_id"] and decision in {"approved", "rejected"}:
                    ra = self._conn.execute("select * from role_applications where id = ?", (rec["application_id"],)).fetchone()
                    if ra:
                        if ra["status"] == "pending":
                            self._conn.execute(
                                "update role_applications set status=?, review_note=?, reviewed_at=? where id=?",
                                ("approved" if decision == "approved" else "rejected", note, now, ra["id"]),
                            )
                            if decision == "approved":
                                self._activate_approved_role_application(ra, extracted, now)
                        elif decision == "approved" and ra["status"] == "rejected":
                            raise HTTPException(
                                status_code=409,
                                detail="Linked role application is already rejected. Have the applicant submit a revised application first.",
                            )
                new_outcome = "verified" if decision == "approved" else ("failed" if decision == "rejected" else "needs_review")
                self._conn.execute(
                    "update verification_records set reviewer_decision=?, reviewer_note=?, outcome=?, reviewed_by=?, reviewed_at=? where id=?",
                    (decision, note, new_outcome, actor.user_id, now, record_id),
                )
                entity_status = "verified" if decision == "approved" else ("failed" if decision == "rejected" else "needs_review")
                target_uid = rec["subject_id"] or rec["submitted_by"]
                if target_uid:
                    if rec["subject_type"] == "driver":
                        self._conn.execute(
                            "update drivers set verification_status=? where user_id=?",
                            (entity_status, target_uid),
                        )
                    elif rec["subject_type"] == "ambulance":
                        self._conn.execute(
                            "update ambulances set verification_status=? where id=?",
                            (entity_status, target_uid),
                        )
                    elif rec["subject_type"] == "hospital":
                        # Deliberately does NOT alter hospital_readiness.acceptance_status or is_accepting_emergencies.
                        if entity_status == "failed":
                            self._conn.execute(
                                "update hospitals set verification_status=?, is_accepting_emergencies=0 where id=?",
                                (entity_status, target_uid),
                            )
                        else:
                            self._conn.execute(
                                "update hospitals set verification_status=? where id=?",
                                (entity_status, target_uid),
                            )
                    elif rec["subject_type"] == "equipment":
                        ver_by = actor.user_id if decision in {"approved", "rejected"} else None
                        ver_at = now if decision in {"approved", "rejected"} else None
                        self._conn.execute(
                            "update hospital_equipment set verification_status=?, verified_by=?, verified_at=? where id=?",
                            (entity_status, ver_by, ver_at, target_uid),
                        )
                self._audit(
                    actor.user_id,
                    actor.role,
                    "admin_verification_decision",
                    "verification_record",
                    record_id,
                    {"decision": decision, "note": note, "subject_type": rec["subject_type"], "subject_id": rec["subject_id"]},
                )
                self._conn.commit()
                row = self._conn.execute("select * from verification_records where id = ?", (record_id,)).fetchone()
                return {
                    "id": row["id"],
                    "subject_type": row["subject_type"],
                    "subject_id": row["subject_id"],
                    "outcome": row["outcome"],
                    "reviewer_decision": row["reviewer_decision"],
                    "reviewer_note": row["reviewer_note"],
                    "reviewed_at": row["reviewed_at"],
                }
            except HTTPException:
                self._conn.rollback()
                raise

    def list_audit_logs(self) -> list[dict[str, Any]]:
        rows = self._conn.execute("select * from audit_logs order by id desc limit 100").fetchall()
        return [
            {
                "id": r["id"],
                "actor_id": r["actor_id"],
                "actor_role": r["actor_role"],
                "action": r["action"],
                "resource_type": r["resource_type"],
                "resource_id": r["resource_id"],
                "details": json.loads(r["details_json"]),
                "created_at": r["created_at"],
            }
            for r in rows
        ]

    def get_emergency_snapshot(self, actor: Actor, emergency_id: str) -> dict[str, Any]:
        row = self._conn.execute(
            """select er.*, d.full_name as driver_name, d.ambulance_registration, d.ambulance_type,
                      h.name as hospital_name,
                      rh.name as receiving_hospital_name,
                      hr.status as hospital_response_status
                 from emergency_requests er
                 left join drivers d on d.user_id = er.driver_id
                 left join hospitals h on h.id = er.hospital_id
                 left join hospitals rh on rh.id = er.receiving_hospital_id
                 left join hospital_responses hr on hr.request_id = er.id and hr.hospital_id = coalesce(er.hospital_id, er.receiving_hospital_id)
                where er.id = ?""",
            (emergency_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Emergency not found")

        roles = set(actor.roles)
        allowed = False
        if "admin" in roles or "dispatcher" in roles:
            allowed = True
        elif "citizen" in roles and row["user_id"] == actor.user_id:
            allowed = True
        elif "driver" in roles and row["driver_id"] == actor.user_id:
            allowed = True
        elif "hospital_staff" in roles and actor.hospital_id:
            hosp_ok = row["hospital_id"] == actor.hospital_id or bool(
                self._conn.execute(
                    "select 1 from hospital_responses where request_id = ? and hospital_id = ?",
                    (emergency_id, actor.hospital_id),
                ).fetchone()
            )
            allowed = hosp_ok

        if not allowed:
            raise HTTPException(status_code=403, detail="Not authorized to access this emergency")

        loc = self._conn.execute(
            "select latitude, longitude, heading, speed_kmh, source, recorded_at from driver_locations where emergency_id = ? order by id desc limit 1",
            (emergency_id,),
        ).fetchone()

        is_active_trip = row["request_status"] in {"assigned", "en_route", "arrived"}
        include_phone = ("admin" in roles or "citizen" in roles or ("driver" in roles and row["driver_id"] == actor.user_id and is_active_trip))
        pending_handoff = self._conn.execute(
            "select id, status, to_driver_id, to_ambulance_id, requested_at from trip_handoffs where request_id = ? and status = 'pending_pickup_handoff' limit 1",
            (emergency_id,),
        ).fetchone()

        return {
            "id": row["id"],
            "reference": row["reference"],
            "user_id": row["user_id"],
            "driver_id": row["driver_id"],
            "ambulance_id": row["ambulance_id"],
            "ambulance_registration": row["ambulance_registration"],
            "ambulance_type": row["ambulance_type"],
            "driver_first_name": row["driver_name"].split(" ")[0] if row["driver_name"] else None,
            "hospital_id": row["hospital_id"],
            "hospital_name": row["hospital_name"],
            "receiving_hospital_id": row["receiving_hospital_id"],
            "receiving_hospital_name": row["receiving_hospital_name"] or row["hospital_name"],
            "hospital_acceptance_status": row["hospital_response_status"] or ("accepted" if row["hospital_id"] else ("pending" if row["receiving_hospital_id"] else None)),
            "reserved_bed_category": row["reserved_bed_category"],
            "reserved_equipment_id": row["reserved_equipment_id"],
            "emergency_type": row["emergency_type"],
            "priority": row["priority"],
            "request_status": row["request_status"],
            "driver_status": row["driver_status"],
            "admission_status": row["admission_status"],
            "pickup_address": row["pickup_address"] if "hospital_staff" not in roles else "Area Redacted (Hospital View)",
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "eta_minutes": row["eta_minutes"],
            "last_known_location": dict(loc) if loc else None,
            "pending_handoff": dict(pending_handoff) if pending_handoff else None,
            "patient_name": row["patient_name"],
            "contact_phone": row["contact_phone"] if include_phone else None,
            "patient_emergency_contacts": [
                {
                    "id": ec["id"],
                    "name": ec["name"],
                    "relationship": ec["relationship"],
                    "phone": ec["phone"],
                    "priority_order": int(ec["priority_order"] or 1),
                }
                for ec in self._conn.execute(
                    "select id, name, relationship, phone, priority_order from emergency_contacts where user_id = ? order by priority_order asc, created_at asc",
                    (row["user_id"],),
                ).fetchall()
            ] if ("hospital_staff" in roles or "admin" in roles or ("citizen" in roles and row["user_id"] == actor.user_id)) else [],
            "notes": row["notes"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }


_store: Any | None = None

# Append Admin overview & moderation helpers on CoordinationStore cleanly
def _admin_get_operations_overview(self: CoordinationStore, actor: Actor) -> dict[str, Any]:
    hospitals = self._conn.execute(
        """select h.id, h.name, h.city, h.phone, h.verification_status, h.is_accepting_emergencies, h.is_demo,
                  c.general_available, c.emergency_available, c.icu_available, c.isolation_available, c.pediatric_available,
                  hr.acceptance_status, hr.doctors_available, hr.nurses_available, hr.updated_at as readiness_updated_at
             from hospitals h
             left join hospital_capacity c on c.hospital_id = h.id
             left join hospital_readiness hr on hr.hospital_id = h.id
            order by h.name asc"""
    ).fetchall()
    drivers = self._conn.execute(
        "select user_id, full_name, mobile, licence_number, ambulance_registration, ambulance_type, verification_status, is_suspended, suspended_reason, is_online, latitude, longitude, location_source, location_updated_at from drivers order by full_name asc"
    ).fetchall()
    requests = self._conn.execute(
        """select er.*, h.name as hospital_name, d.full_name as driver_name
             from emergency_requests er
             left join hospitals h on h.id = er.hospital_id
             left join drivers d on d.user_id = er.driver_id
            order by er.created_at desc limit 50"""
    ).fetchall()
    pending_ver = self._conn.execute("select count(*) as cnt from verification_records where outcome = 'needs_review'").fetchone()["cnt"]

    hosp_out = [
        {
            "id": h["id"],
            "name": h["name"],
            "city": h["city"],
            "phone": h["phone"],
            "verification_status": h["verification_status"],
            "is_accepting_emergencies": bool(h["is_accepting_emergencies"]),
            "is_demo": bool(h["is_demo"]),
            "acceptance_status": h["acceptance_status"] or "unconfirmed",
            "doctors_available": int(h["doctors_available"] or 0),
            "nurses_available": int(h["nurses_available"] or 0),
            "total_available_beds": int(h["general_available"] or 0) + int(h["emergency_available"] or 0) + int(h["icu_available"] or 0) + int(h["isolation_available"] or 0) + int(h["pediatric_available"] or 0),
            "readiness_updated_at": h["readiness_updated_at"],
        }
        for h in hospitals
    ]
    drv_out = [{**dict(d), "is_suspended": bool(d["is_suspended"]), "is_online": bool(d["is_online"])} for d in drivers]
    req_out = [
        {
            "id": r["id"],
            "reference": r["reference"],
            "emergency_type": r["emergency_type"],
            "priority": r["priority"],
            "status": r["request_status"],
            "pickup_address": r["pickup_address"],
            "trip_status": r["driver_status"],
            "admission_status": r["admission_status"],
            "driver_name": r["driver_name"],
            "hospital_name": r["hospital_name"],
            "eta_minutes": r["eta_minutes"],
            "created_at": r["created_at"],
        }
        for r in requests
    ]
    return {
        "summary": {
            "pending_verifications": int(pending_ver),
            "verified_hospitals": sum(1 for h in hosp_out if h["verification_status"] == "verified"),
            "accepting_hospitals": sum(1 for h in hosp_out if h["verification_status"] == "verified" and h["is_accepting_emergencies"]),
            "total_drivers": len(drv_out),
            "online_drivers": sum(1 for d in drv_out if d["is_online"] and not d["is_suspended"]),
            "suspended_drivers": sum(1 for d in drv_out if d["is_suspended"]),
            "active_emergencies": sum(1 for r in req_out if r["status"] not in {"completed", "cancelled"}),
            "active_trips": sum(1 for r in req_out if r["trip_status"] and r["trip_status"] not in {"COMPLETED", "CANCELLED", "AVAILABLE"}),
        },
        "hospitals": hosp_out,
        "drivers": drv_out,
        "emergencies": req_out,
    }


def _admin_set_driver_suspension(self: CoordinationStore, actor: Actor, driver_id: str, is_suspended: bool, reason: str | None) -> dict[str, Any]:
    if is_suspended and not (reason and len(reason.strip()) >= 3):
        raise HTTPException(status_code=400, detail="Provide a suspension reason (at least 3 characters)")
    with self._lock:
        row = self._conn.execute("select * from drivers where user_id = ?", (driver_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Driver record not found")
        self._conn.execute(
            "update drivers set is_suspended = ?, suspended_reason = ?, is_online = case when ? = 1 then 0 else is_online end where user_id = ?",
            (int(is_suspended), reason.strip() if (is_suspended and reason) else None, int(is_suspended), driver_id),
        )
        self._audit(actor.user_id, actor.role, "driver_suspended" if is_suspended else "driver_reactivated", "driver", driver_id, {"is_suspended": is_suspended, "reason": reason})
        self._conn.commit()
        updated = self._conn.execute("select * from drivers where user_id = ?", (driver_id,)).fetchone()
        return {**dict(updated), "is_suspended": bool(updated["is_suspended"]), "is_online": bool(updated["is_online"])}


CoordinationStore.admin_get_operations_overview = _admin_get_operations_overview  # type: ignore[attr-defined]
CoordinationStore.admin_set_driver_suspension = _admin_set_driver_suspension  # type: ignore[attr-defined]


def _citizen_get_profile(self: CoordinationStore, actor: Actor) -> dict[str, Any]:
    row = self._conn.execute("select * from app_users where user_id = ?", (actor.user_id,)).fetchone()
    if not row:
        return {
            "id": actor.user_id,
            "full_name": actor.full_name or "LifeSaver Citizen",
            "email": f"{actor.user_id}@lifesaver.local",
            "phone": None,
            "home_address": None,
            "city": None,
            "state": None,
            "pin_code": None,
        }
    return {
        "id": row["user_id"],
        "full_name": row["full_name"],
        "email": row["email"],
        "phone": row["phone"],
        "home_address": row["home_address"],
        "city": row["city"],
        "state": row["state"],
        "pin_code": row["pin_code"],
    }


def _citizen_update_profile(self: CoordinationStore, actor: Actor, payload: CitizenPersonalProfilePayload) -> dict[str, Any]:
    now = _now_iso()
    with self._lock:
        existing = self._conn.execute("select * from app_users where user_id = ?", (actor.user_id,)).fetchone()
        if existing:
            self._conn.execute(
                """update app_users
                      set full_name = ?, phone = ?, home_address = ?, city = ?, state = ?, pin_code = ?,
                          date_of_birth = ?, gender = ?
                    where user_id = ?""",
                (
                    payload.full_name.strip(),
                    payload.phone,
                    payload.home_address,
                    payload.city,
                    payload.state,
                    payload.pin_code,
                    payload.date_of_birth,
                    payload.gender,
                    actor.user_id,
                ),
            )
        else:
            self._conn.execute(
                """insert into app_users
                   (user_id, full_name, email, phone, home_address, city, state, pin_code, date_of_birth, gender, created_at)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    actor.user_id,
                    payload.full_name.strip(),
                    f"{actor.user_id}@lifesaver.local",
                    payload.phone,
                    payload.home_address,
                    payload.city,
                    payload.state,
                    payload.pin_code,
                    payload.date_of_birth,
                    payload.gender,
                    now,
                ),
            )
        self._conn.commit()
    return self.citizen_get_profile(actor)


def _citizen_list_emergency_contacts(self: CoordinationStore, actor: Actor) -> list[dict[str, Any]]:
    rows = self._conn.execute(
        "select id, user_id, name, relationship, phone, priority_order, created_at from emergency_contacts where user_id = ? order by priority_order asc, created_at asc",
        (actor.user_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def _citizen_add_emergency_contact(self: CoordinationStore, actor: Actor, payload: EmergencyContactUpsertPayload) -> dict[str, Any]:
    cid = str(uuid.uuid4())
    now = _now_iso()
    with self._lock:
        self._conn.execute(
            """insert into emergency_contacts
               (id, user_id, name, relationship, phone, priority_order, created_at)
               values (?, ?, ?, ?, ?, ?, ?)""",
            (cid, actor.user_id, payload.name.strip(), payload.relationship.strip(), payload.phone, int(payload.priority_order), now),
        )
        self._conn.commit()
        row = self._conn.execute("select * from emergency_contacts where id = ?", (cid,)).fetchone()
        return dict(row)


def _citizen_update_emergency_contact(
    self: CoordinationStore, actor: Actor, contact_id: str, payload: EmergencyContactUpsertPayload
) -> dict[str, Any]:
    with self._lock:
        try:
            cur = self._conn.execute(
                """update emergency_contacts
                      set name = ?, relationship = ?, phone = ?, priority_order = ?
                    where id = ? and user_id = ?""",
                (payload.name.strip(), payload.relationship.strip(), payload.phone, int(payload.priority_order), contact_id, actor.user_id),
            )
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Emergency contact not found")
            self._conn.commit()
            row = self._conn.execute("select * from emergency_contacts where id = ?", (contact_id,)).fetchone()
            return dict(row)
        except Exception:
            self._conn.rollback()
            raise


def _citizen_delete_emergency_contact(self: CoordinationStore, actor: Actor, contact_id: str) -> dict[str, Any]:
    with self._lock:
        try:
            cur = self._conn.execute("delete from emergency_contacts where id = ? and user_id = ?", (contact_id, actor.user_id))
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Emergency contact not found")
            self._conn.commit()
            return {"deleted": True, "id": contact_id}
        except Exception:
            self._conn.rollback()
            raise


CoordinationStore.citizen_get_profile = _citizen_get_profile  # type: ignore[attr-defined]
CoordinationStore.citizen_update_profile = _citizen_update_profile  # type: ignore[attr-defined]
CoordinationStore.citizen_list_emergency_contacts = _citizen_list_emergency_contacts  # type: ignore[attr-defined]
CoordinationStore.citizen_add_emergency_contact = _citizen_add_emergency_contact  # type: ignore[attr-defined]
CoordinationStore.citizen_update_emergency_contact = _citizen_update_emergency_contact  # type: ignore[attr-defined]
CoordinationStore.citizen_delete_emergency_contact = _citizen_delete_emergency_contact  # type: ignore[attr-defined]


def _citizen_get_medical_profile(self: CoordinationStore, actor: Actor) -> dict[str, Any]:
    row = self._conn.execute("select * from app_users where user_id = ?", (actor.user_id,)).fetchone()
    if not row:
        return {
            "id": actor.user_id,
            "blood_group": None,
            "height_cm": None,
            "weight_kg": None,
            "resting_heart_rate": None,
            "allergies": None,
            "chronic_conditions": None,
            "current_medications": None,
            "medical_notes": None,
            "medical_profile_updated_at": None,
            "heart_rate_source": "manual",
        }
    return {
        "id": row["user_id"],
        "blood_group": row["blood_group"],
        "height_cm": row["height_cm"],
        "weight_kg": row["weight_kg"],
        "resting_heart_rate": row["resting_heart_rate"],
        "allergies": row["allergies"],
        "chronic_conditions": row["chronic_conditions"],
        "current_medications": row["current_medications"],
        "medical_notes": row["medical_notes"],
        "medical_profile_updated_at": row["medical_profile_updated_at"],
        "heart_rate_source": "manual",
    }


def _citizen_update_medical_profile(
    self: CoordinationStore, actor: Actor, payload: CitizenMedicalProfilePayload
) -> dict[str, Any]:
    now = _now_iso()
    with self._lock:
        existing = self._conn.execute("select * from app_users where user_id = ?", (actor.user_id,)).fetchone()
        if existing:
            self._conn.execute(
                """update app_users
                      set blood_group = ?, height_cm = ?, weight_kg = ?, resting_heart_rate = ?,
                          allergies = ?, chronic_conditions = ?, current_medications = ?, medical_notes = ?,
                          medical_profile_updated_at = ?
                    where user_id = ?""",
                (
                    payload.blood_group,
                    payload.height_cm,
                    payload.weight_kg,
                    payload.resting_heart_rate,
                    payload.allergies,
                    payload.chronic_conditions,
                    payload.current_medications,
                    payload.medical_notes,
                    now,
                    actor.user_id,
                ),
            )
        else:
            self._conn.execute(
                """insert into app_users
                   (user_id, full_name, email, blood_group, height_cm, weight_kg, resting_heart_rate,
                    allergies, chronic_conditions, current_medications, medical_notes, medical_profile_updated_at, created_at)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    actor.user_id,
                    actor.full_name or "LifeSaver Citizen",
                    f"{actor.user_id}@lifesaver.local",
                    payload.blood_group,
                    payload.height_cm,
                    payload.weight_kg,
                    payload.resting_heart_rate,
                    payload.allergies,
                    payload.chronic_conditions,
                    payload.current_medications,
                    payload.medical_notes,
                    now,
                    now,
                ),
            )
        self._conn.commit()
    return self.citizen_get_medical_profile(actor)


def _hospital_get_patient_intake(self: CoordinationStore, actor: Actor, emergency_id: str) -> dict[str, Any]:
    hid, eff_role = self._require_hospital_staff(actor, actor.hospital_id, {"hospital_admin", "emergency_coordinator"})
    with self._lock:
        er = self._conn.execute("select * from emergency_requests where id = ?", (emergency_id,)).fetchone()
        if not er:
            raise HTTPException(status_code=404, detail="Emergency request not found")
        if er["request_status"] == "cancelled":
            raise HTTPException(
                status_code=403,
                detail="Emergency request was cancelled; patient intake access is closed.",
            )
        hr = self._conn.execute(
            "select * from hospital_responses where request_id = ? and hospital_id = ?",
            (emergency_id, hid),
        ).fetchone()
        if not hr or (not hr["is_selected"] and hr["status"] != "accepted"):
            raise HTTPException(
                status_code=403,
                detail="Patient intake details unlock only after your hospital accepts this emergency case.",
            )
        other_selected = self._conn.execute(
            "select hospital_id from hospital_responses where request_id = ? and is_selected = 1 and hospital_id <> ?",
            (emergency_id, hid),
        ).fetchone()
        if other_selected or (er["hospital_id"] and er["hospital_id"] != hid):
            raise HTTPException(status_code=403, detail="Another hospital owns acceptance for this emergency request.")

        u = self._conn.execute("select * from app_users where user_id = ?", (er["user_id"],)).fetchone()
        u_dict = dict(u) if u else {}
        hosp = self._conn.execute("select id, name, city, latitude, longitude from hospitals where id = ?", (hid,)).fetchone()
        drv = (
            self._conn.execute(
                "select user_id, full_name, ambulance_registration, ambulance_type, latitude, longitude, location_source, location_updated_at from drivers where user_id = ?",
                (er["driver_id"],),
            ).fetchone()
            if er["driver_id"]
            else None
        )
        loc = self._conn.execute(
            "select latitude, longitude, heading, speed_kmh, source, recorded_at from driver_locations where emergency_id = ? order by id desc limit 1",
            (emergency_id,),
        ).fetchone()
        prep_row = self._conn.execute(
            "select * from hospital_patient_preparations where request_id = ? and hospital_id = ?",
            (emergency_id, hid),
        ).fetchone()
        contacts = [
            {
                "id": ec["id"],
                "name": ec["name"],
                "relationship": ec["relationship"] or "Emergency Contact",
                "phone": ec["phone"],
                "priority_order": int(ec["priority_order"] or idx),
            }
            for idx, ec in enumerate(
                self._conn.execute(
                    "select id, name, relationship, phone, priority_order from emergency_contacts where user_id = ? order by priority_order asc, created_at asc",
                    (er["user_id"],),
                ).fetchall(),
                start=1,
            )
        ]

        for_self = bool(er["for_self"])
        addr_parts = [u_dict.get(k) for k in ("home_address", "city", "state", "pin_code") if u_dict.get(k)]
        full_address = ", ".join(str(x).strip() for x in addr_parts if str(x).strip()) if for_self and addr_parts else (er["pickup_address"] if not for_self else None)
        medical_out = normalize_medical_for_hospital_intake(u_dict, for_self=for_self)

        prep_out = None
        if prep_row:
            prep_out = dict(prep_row)
            try:
                prep_out["missing_fields"] = json.loads(prep_out.pop("missing_fields_json", "[]") or "[]")
            except Exception:
                prep_out["missing_fields"] = []

        self._audit(
            actor.user_id,
            eff_role,
            "hospital_viewed_patient_intake",
            "emergency_request",
            emergency_id,
            {"hospital_id": hid, "for_self": for_self},
        )
        self._conn.commit()

        last_loc = dict(loc) if loc else (
            {
                "latitude": drv["latitude"],
                "longitude": drv["longitude"],
                "source": drv["location_source"] or "demo",
                "recorded_at": drv["location_updated_at"],
            }
            if drv and drv["latitude"] is not None
            else None
        )

        return {
            "request_id": er["id"],
            "emergency_id": er["id"],
            "reference": er["reference"],
            "for_self": for_self,
            "emergency_type": er["emergency_type"],
            "priority": er["priority"],
            "request_status": er["request_status"],
            "driver_status": er["driver_status"],
            "admission_status": er["admission_status"] or "acknowledged",
            "response_status": hr["status"],
            "is_selected": bool(hr["is_selected"]),
            "hospital_id": hid,
            "hospital_name": hosp["name"] if hosp else None,
            "incident_address": er["pickup_address"],
            "incident_notes": er["notes"],
            "latitude": er["latitude"],
            "longitude": er["longitude"],
            "eta_minutes": er["eta_minutes"],
            "ambulance_registration": drv["ambulance_registration"] if drv else None,
            "ambulance_type": drv["ambulance_type"] if drv else None,
            "driver_first_name": drv["full_name"].split(" ")[0] if drv and drv["full_name"] else None,
            "last_known_location": last_loc,
            "created_at": er["created_at"],
            "updated_at": er["updated_at"],
            "patient": {
                "full_name": resolve_intake_patient_name(for_self, er["patient_name"], u_dict.get("full_name")),
                "mobile": er["contact_phone"] or (u_dict.get("phone") if for_self else None),
                "age": er["patient_age"],
                "date_of_birth": u_dict.get("date_of_birth") if for_self else None,
                "gender": u_dict.get("gender") if for_self else None,
                "avatar_url": u_dict.get("avatar_url") if for_self else None,
                "address": full_address,
            },
            "medical": medical_out,
            "emergency_contacts": contacts,
            "preparation": prep_out,
            "migration_011_ready": True,
        }


def _hospital_save_patient_preparation(
    self: CoordinationStore,
    actor: Actor,
    emergency_id: str,
    payload: HospitalPatientPreparationPayload,
) -> dict[str, Any]:
    hid, eff_role = self._require_hospital_staff(actor, actor.hospital_id, {"hospital_admin", "emergency_coordinator"})
    now = _now_iso()
    with self._lock:
        er = self._conn.execute("select request_status, hospital_id from emergency_requests where id = ?", (emergency_id,)).fetchone()
        if not er:
            raise HTTPException(status_code=404, detail="Emergency request not found")
        if er["request_status"] == "cancelled":
            raise HTTPException(status_code=409, detail="Cancelled emergencies cannot modify patient pre-registration records.")
        hr = self._conn.execute(
            "select * from hospital_responses where request_id = ? and hospital_id = ?",
            (emergency_id, hid),
        ).fetchone()
        if not hr or (not hr["is_selected"] and hr["status"] != "accepted"):
            raise HTTPException(
                status_code=403,
                detail="Only the hospital that accepted this emergency may save patient pre-registration details.",
            )
        other_selected = self._conn.execute(
            "select hospital_id from hospital_responses where request_id = ? and is_selected = 1 and hospital_id <> ?",
            (emergency_id, hid),
        ).fetchone()
        if other_selected or (er["hospital_id"] and er["hospital_id"] != hid):
            raise HTTPException(
                status_code=403,
                detail="Another hospital owns acceptance for this emergency request.",
            )
        staff_row = self._conn.execute(
            "select full_name from hospital_staff where user_id = ? and hospital_id = ?",
            (actor.user_id, hid),
        ).fetchone()
        prep_name = staff_row["full_name"] if staff_row else (actor.full_name or "Hospital Staff")
        existing = self._conn.execute(
            "select id from hospital_patient_preparations where request_id = ? and hospital_id = ?",
            (emergency_id, hid),
        ).fetchone()
        prep_id = existing["id"] if existing else f"prep-{uuid.uuid4().hex[:10]}"
        missing_json = json.dumps(payload.missing_fields or [])
        if existing:
            self._conn.execute(
                """update hospital_patient_preparations
                      set preparation_status=?, patient_full_name=?, patient_mobile=?, patient_dob=?, patient_age=?,
                          patient_gender=?, patient_address=?, blood_group=?, allergies=?, chronic_conditions=?,
                          current_medications=?, hospital_case_ref=?, intake_notes=?, missing_fields_json=?,
                          prepared_by=?, prepared_by_name=?, updated_at=?
                    where id = ?""",
                (
                    payload.preparation_status,
                    payload.patient_full_name,
                    payload.patient_mobile,
                    payload.patient_dob,
                    payload.patient_age,
                    payload.patient_gender,
                    payload.patient_address,
                    payload.blood_group,
                    payload.allergies,
                    payload.chronic_conditions,
                    payload.current_medications,
                    payload.hospital_case_ref,
                    payload.intake_notes,
                    missing_json,
                    actor.user_id,
                    prep_name,
                    now,
                    prep_id,
                ),
            )
        else:
            self._conn.execute(
                """insert into hospital_patient_preparations
                   (id, request_id, hospital_id, preparation_status, patient_full_name, patient_mobile, patient_dob,
                    patient_age, patient_gender, patient_address, blood_group, allergies, chronic_conditions,
                    current_medications, hospital_case_ref, intake_notes, missing_fields_json,
                    prepared_by, prepared_by_name, created_at, updated_at)
                   values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    prep_id,
                    emergency_id,
                    hid,
                    payload.preparation_status,
                    payload.patient_full_name,
                    payload.patient_mobile,
                    payload.patient_dob,
                    payload.patient_age,
                    payload.patient_gender,
                    payload.patient_address,
                    payload.blood_group,
                    payload.allergies,
                    payload.chronic_conditions,
                    payload.current_medications,
                    payload.hospital_case_ref,
                    payload.intake_notes,
                    missing_json,
                    actor.user_id,
                    prep_name,
                    now,
                    now,
                ),
            )
        self._audit(
            actor.user_id,
            eff_role,
            "hospital_saved_patient_preparation",
            "hospital_patient_preparation",
            prep_id,
            {"request_id": emergency_id, "hospital_id": hid, "preparation_status": payload.preparation_status},
        )
        self._conn.commit()
        saved = self._conn.execute("select * from hospital_patient_preparations where id = ?", (prep_id,)).fetchone()
        out = dict(saved)
        out["missing_fields"] = list(payload.missing_fields or [])
        out.pop("missing_fields_json", None)
        return {"persisted": True, "migration_required": False, "preparation": out}


CoordinationStore.citizen_get_medical_profile = _citizen_get_medical_profile  # type: ignore[attr-defined]
CoordinationStore.citizen_update_medical_profile = _citizen_update_medical_profile  # type: ignore[attr-defined]
CoordinationStore.hospital_get_patient_intake = _hospital_get_patient_intake  # type: ignore[attr-defined]
CoordinationStore.hospital_save_patient_preparation = _hospital_save_patient_preparation  # type: ignore[attr-defined]

SqliteTestStore = CoordinationStore


def get_store() -> Any:
    """
    Returns the active coordination repository:
      - Production / Supabase mode (`storage_backend == 'supabase'`): ALWAYS returns SupabasePostgresRepository
        and NEVER falls back silently to SQLite.
      - Isolated local test mode (`storage_backend == 'sqlite_test'`): allowed strictly outside production.
    """
    global _store
    if _store is not None:
        return _store

    settings = get_settings()
    if settings.storage_backend == "supabase":
        from app.services.supabase_repo import SupabasePostgresRepository

        _store = SupabasePostgresRepository(
            supabase_url=settings.supabase_url,
            anon_key=settings.supabase_anon_key,
            service_role_key=settings.supabase_service_role_key,
        )
        return _store

    if settings.env == "production":
        raise RuntimeError("SQLite test store is forbidden when LIFESAVER_ENV=production")

    _store = SqliteTestStore()
    return _store


def reset_store_for_tests(db_path: str = ":memory:") -> CoordinationStore:
    global _store
    _store = SqliteTestStore(db_path=db_path)
    return _store


def set_store_for_tests(repo: Any) -> Any:
    global _store
    _store = repo
    return _store
