from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field, model_validator


class AmbulanceCandidate(BaseModel):
    driver_id: str
    driver_name: str
    ambulance_registration: str
    ambulance_type: str = Field(pattern="^(ALS|BLS)$")
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    is_online: bool = True
    has_active_trip: bool = False


class NearestDispatchRequest(BaseModel):
    pickup_latitude: float = Field(ge=-90, le=90)
    pickup_longitude: float = Field(ge=-180, le=180)
    priority: str = Field(default="high", pattern="^(critical|high|medium)$")
    candidates: list[AmbulanceCandidate] = Field(default_factory=list)


class RankedAmbulance(BaseModel):
    driver_id: str
    driver_name: str
    ambulance_registration: str
    ambulance_type: str
    distance_km: float
    eta_minutes: int
    score: float
    reason: str


class NearestDispatchResponse(BaseModel):
    recommended: RankedAmbulance | None
    ranked: list[RankedAmbulance]
    is_demo: bool = True


class AuditEntry(BaseModel):
    id: str
    actor_role: str
    action: str
    target: str
    timestamp: str


class AnalyticsSummary(BaseModel):
    total_demo_requests: int
    active_trips: int
    avg_simulated_eta_minutes: float
    signal_preemptions_logged: int
    model_mae: float
    model_rmse: float
    recent_audit: list[AuditEntry]
    is_demo: bool = True


# --- Phase 2 Multi-App Shared Contracts (/api/v1) ---------------------------------------------

DriverEmergencyStatus = Literal[
    "AVAILABLE",
    "REQUEST_RECEIVED",
    "ACCEPTED",
    "EN_ROUTE_TO_PATIENT",
    "ARRIVED_AT_PICKUP",
    "PATIENT_ONBOARD",
    "EN_ROUTE_TO_HOSPITAL",
    "ARRIVED_AT_HOSPITAL",
    "HANDOFF_COMPLETED",
    "COMPLETED",
    "CANCELLED",
]

EmergencyType = Literal["accident_injury", "heart_breathing", "pregnancy", "burns_fire", "other_medical"]
EmergencyPriority = Literal["critical", "high", "medium"]


class EmergencyCreateRequest(BaseModel):
    emergency_type: EmergencyType
    for_self: bool = True
    patient_name: str = Field(min_length=2, max_length=100)
    patient_age: int | None = Field(default=None, ge=0, le=120)
    contact_phone: str = Field(pattern=r"^\+[0-9]{8,15}$")
    pickup_address: str = Field(min_length=5, max_length=300)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    notes: str | None = Field(default=None, max_length=500)
    receiving_hospital_id: str | None = None
    preferred_hospital_id: str | None = None


class EmergencySnapshot(BaseModel):
    id: str
    reference: str
    user_id: str
    driver_id: str | None = None
    ambulance_registration: str | None = None
    ambulance_type: str | None = None
    driver_first_name: str | None = None
    hospital_id: str | None = None
    hospital_name: str | None = None
    emergency_type: str
    priority: str
    request_status: str
    driver_status: DriverEmergencyStatus | None = None
    admission_status: str | None = None
    pickup_address: str
    latitude: float | None = None
    longitude: float | None = None
    eta_minutes: int | None = None
    last_known_location: dict[str, Any] | None = None
    patient_name: str | None = None
    contact_phone: str | None = None
    notes: str | None = None
    created_at: str
    updated_at: str


class DriverOnlinePayload(BaseModel):
    is_online: bool
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    source: Literal["gps", "demo"] = "gps"


class DriverRespondPayload(BaseModel):
    accept: bool
    reason: str | None = Field(default=None, max_length=250)


class DriverAdvanceStatusPayload(BaseModel):
    next_status: DriverEmergencyStatus
    hospital_id: str | None = None
    eta_minutes: int | None = Field(default=None, ge=1, le=600)
    reason: str | None = Field(default=None, max_length=300)


class DriverLocationPayload(BaseModel):
    emergency_id: str
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    heading: float | None = Field(default=None, ge=0, le=360)
    speed_kmh: float | None = Field(default=None, ge=0, le=220)
    source: Literal["gps", "demo"] = "demo"


class EquipmentChecklistPayload(BaseModel):
    oxygen_ready: bool = True
    defibrillator_ready: bool = True
    stretcher_ready: bool = True
    first_aid_ready: bool = True
    suction_ready: bool = True
    monitor_ready: bool = True
    notes: str | None = Field(default=None, max_length=300)


class VehicleIssuePayload(BaseModel):
    category: Literal["engine", "tires", "oxygen_system", "electrical", "medical_gear", "other"]
    severity: Literal["low", "medium", "high", "critical"] = "medium"
    description: str = Field(min_length=5, max_length=500)


class HospitalBedUpdatePayload(BaseModel):
    general_total: int = Field(ge=0)
    general_available: int = Field(ge=0)
    general_occupied: int = Field(ge=0)
    emergency_total: int = Field(ge=0)
    emergency_available: int = Field(ge=0)
    emergency_occupied: int = Field(ge=0)
    icu_total: int = Field(ge=0)
    icu_available: int = Field(ge=0)
    icu_occupied: int = Field(ge=0)
    isolation_total: int = Field(default=0, ge=0)
    isolation_available: int = Field(default=0, ge=0)
    isolation_occupied: int = Field(default=0, ge=0)
    pediatric_total: int = Field(default=0, ge=0)
    pediatric_available: int = Field(default=0, ge=0)
    pediatric_occupied: int = Field(default=0, ge=0)
    temporarily_unavailable_beds: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def check_bounds(self) -> "HospitalBedUpdatePayload":
        for cat in ("general", "emergency", "icu", "isolation", "pediatric"):
            tot = getattr(self, f"{cat}_total")
            avail = getattr(self, f"{cat}_available")
            occ = getattr(self, f"{cat}_occupied")
            if avail + occ > tot:
                raise ValueError(f"{cat}: available ({avail}) + occupied ({occ}) exceeds total ({tot})")
        return self


class HospitalEquipmentUpdatePayload(BaseModel):
    id: str | None = None
    name: str = Field(min_length=2, max_length=100)
    category: Literal[
        "ventilator",
        "oxygen",
        "cardiac_monitor",
        "defibrillator",
        "stretcher",
        "wheelchair",
        "emergency_kit",
        "other",
    ]
    total_qty: int = Field(ge=0)
    available_qty: int = Field(ge=0)
    in_use_qty: int = Field(ge=0)
    out_of_service_qty: int = Field(ge=0)
    status: Literal["available", "in_use", "under_maintenance", "out_of_service"] = "available"

    @model_validator(mode="after")
    def check_qty(self) -> "HospitalEquipmentUpdatePayload":
        if self.available_qty + self.in_use_qty + self.out_of_service_qty > self.total_qty:
            raise ValueError("available + in_use + out_of_service cannot exceed total_qty")
        return self


class HospitalReadinessUpdatePayload(BaseModel):
    ed_available: bool = True
    doctors_available: int = Field(ge=0)
    nurses_available: int = Field(ge=0)
    icu_ready: bool = True
    oxygen_ready: bool = True
    equipment_ready: bool = True
    temporary_overload: bool = False
    acceptance_status: Literal["accepting", "limited", "diverting"] = "accepting"
    notes: str | None = Field(default=None, max_length=300)


class HospitalAvailabilityUpdatePayload(BaseModel):
    is_accepting_emergencies: bool
    reason: str | None = Field(default=None, max_length=300)


class HospitalSpecialistUpdatePayload(BaseModel):
    id: str | None = None
    doctor_name: str = Field(min_length=2, max_length=100)
    specialization: str = Field(min_length=2, max_length=80)
    is_present: bool = True
    availability_date: str | None = Field(default=None, max_length=20)
    attendance_source: Literal["manual", "biometric"] = "manual"
    biometric_device_ref: str | None = Field(default=None, max_length=120)


class AdminDriverSuspensionPayload(BaseModel):
    is_suspended: bool
    reason: str | None = Field(default=None, max_length=300)


class HospitalResponsePayload(BaseModel):
    accept: bool
    reason: str | None = Field(default=None, max_length=300)
    suggested_hospital_id: str | None = None


class EquipmentMaintenanceCreatePayload(BaseModel):
    action: Literal["inspection", "repair", "calibration", "restocked", "marked_out_of_service"]
    notes: str | None = Field(default=None, max_length=300)


class HospitalAdmissionAdvancePayload(BaseModel):
    action: Literal["acknowledge", "mark_arrived", "admit", "complete", "admit_and_complete"] = "complete"


class HospitalRegistrationPayload(BaseModel):
    hospital_name: str = Field(min_length=2, max_length=120)
    hospital_type: Literal[
        "multi_specialty",
        "trauma_center",
        "cardiac_specialty",
        "general_hospital",
        "clinic_er",
        "maternity_pediatric",
        "other",
    ] = "multi_specialty"
    address: str = Field(min_length=5, max_length=240)
    city: str = Field(min_length=2, max_length=80)
    state: str = Field(min_length=2, max_length=80)
    pin_code: str = Field(pattern=r"^[A-Za-z0-9 -]{4,12}$")
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    official_phone: str = Field(pattern=r"^\+[0-9]{8,15}$")
    official_email: str = Field(min_length=5, max_length=150)
    website: str | None = Field(default=None, max_length=200)
    registration_number: str = Field(min_length=4, max_length=40)
    issuing_authority: str = Field(min_length=2, max_length=120)
    registration_valid_until: str | None = Field(default=None, max_length=32)
    certificate_doc_ref: str = Field(min_length=3, max_length=300)
    authority_letter_doc_ref: str | None = Field(default=None, max_length=300)
    admin_full_name: str = Field(min_length=2, max_length=100)
    admin_email: str = Field(min_length=5, max_length=150)
    admin_mobile: str = Field(pattern=r"^\+[0-9]{8,15}$")
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)
    confirmed_accurate: bool = False

    @model_validator(mode="after")
    def validate_onboarding_fields(self) -> "HospitalRegistrationPayload":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Provide both latitude and longitude, or omit both.")
        for label, email_val in (("official_email", self.official_email), ("admin_email", self.admin_email)):
            cleaned = email_val.strip().lower()
            if "@" not in cleaned or "." not in cleaned.split("@", 1)[1]:
                raise ValueError(f"{label} must be a valid email address.")
        if self.website and self.website.strip():
            w = self.website.strip()
            if not (w.startswith("http://") or w.startswith("https://")):
                raise ValueError("website must start with http:// or https://")
            self.website = w
        else:
            self.website = None
        if self.password != self.confirm_password:
            raise ValueError("Administrator password and confirm_password must match.")
        if not self.confirmed_accurate:
            raise ValueError("Applicant must confirm that all registration details are accurate.")
        return self


class EquipmentMaintenanceCreatePayload(BaseModel):
    action: Literal["inspection", "repair", "calibration", "restocked", "marked_out_of_service"]
    notes: str | None = Field(default=None, max_length=300)


class HospitalAdmissionAdvancePayload(BaseModel):
    action: Literal["acknowledge", "mark_arrived", "admit", "complete", "admit_and_complete"] = "complete"


class HospitalRegistrationPayload(BaseModel):
    hospital_name: str = Field(min_length=2, max_length=120)
    hospital_type: Literal[
        "multi_specialty",
        "trauma_center",
        "cardiac_specialty",
        "general_hospital",
        "clinic_er",
        "maternity_pediatric",
        "other",
    ] = "multi_specialty"
    address: str = Field(min_length=5, max_length=240)
    city: str = Field(min_length=2, max_length=80)
    state: str = Field(min_length=2, max_length=80)
    pin_code: str = Field(pattern=r"^[A-Za-z0-9 -]{4,12}$")
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    official_phone: str = Field(pattern=r"^\+[0-9]{8,15}$")
    official_email: str = Field(min_length=5, max_length=150)
    website: str | None = Field(default=None, max_length=200)
    registration_number: str = Field(min_length=4, max_length=40)
    issuing_authority: str = Field(min_length=2, max_length=120)
    registration_valid_until: str | None = Field(default=None, max_length=32)
    certificate_doc_ref: str = Field(min_length=3, max_length=300)
    authority_letter_doc_ref: str | None = Field(default=None, max_length=300)
    admin_full_name: str = Field(min_length=2, max_length=100)
    admin_email: str = Field(min_length=5, max_length=150)
    admin_mobile: str = Field(pattern=r"^\+[0-9]{8,15}$")
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)
    confirmed_accurate: bool = False

    @model_validator(mode="after")
    def validate_onboarding_fields(self) -> "HospitalRegistrationPayload":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Provide both latitude and longitude, or omit both.")
        for label, email_val in (("official_email", self.official_email), ("admin_email", self.admin_email)):
            cleaned = email_val.strip().lower()
            if "@" not in cleaned or "." not in cleaned.split("@", 1)[1]:
                raise ValueError(f"{label} must be a valid email address.")
        if self.website and self.website.strip():
            w = self.website.strip()
            if not (w.startswith("http://") or w.startswith("https://")):
                raise ValueError("website must start with http:// or https://")
            self.website = w
        else:
            self.website = None
        if self.password != self.confirm_password:
            raise ValueError("Administrator password and confirm_password must match.")
        if not self.confirmed_accurate:
            raise ValueError("Applicant must confirm that all registration details are accurate.")
        return self


class EquipmentMaintenanceCreatePayload(BaseModel):
    action: Literal["inspection", "repair", "calibration", "restocked", "marked_out_of_service"]
    notes: str | None = Field(default=None, max_length=300)


class HospitalAdmissionAdvancePayload(BaseModel):
    action: Literal["acknowledge", "mark_arrived", "admit", "complete", "admit_and_complete"] = "complete"


class HospitalRegistrationPayload(BaseModel):
    hospital_name: str = Field(min_length=2, max_length=120)
    hospital_type: Literal[
        "multi_specialty",
        "trauma_center",
        "cardiac_specialty",
        "general_hospital",
        "clinic_er",
        "maternity_pediatric",
        "other",
    ] = "multi_specialty"
    address: str = Field(min_length=5, max_length=240)
    city: str = Field(min_length=2, max_length=80)
    state: str = Field(min_length=2, max_length=80)
    pin_code: str = Field(pattern=r"^[A-Za-z0-9 -]{4,12}$")
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    official_phone: str = Field(pattern=r"^\+[0-9]{8,15}$")
    official_email: str = Field(min_length=5, max_length=150)
    website: str | None = Field(default=None, max_length=200)
    registration_number: str = Field(min_length=4, max_length=40)
    issuing_authority: str = Field(min_length=2, max_length=120)
    registration_valid_until: str | None = Field(default=None, max_length=32)
    certificate_doc_ref: str = Field(min_length=3, max_length=300)
    authority_letter_doc_ref: str | None = Field(default=None, max_length=300)
    admin_full_name: str = Field(min_length=2, max_length=100)
    admin_email: str = Field(min_length=5, max_length=150)
    admin_mobile: str = Field(pattern=r"^\+[0-9]{8,15}$")
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)
    confirmed_accurate: bool = False

    @model_validator(mode="after")
    def validate_onboarding_fields(self) -> "HospitalRegistrationPayload":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Provide both latitude and longitude, or omit both.")
        for label, email_val in (("official_email", self.official_email), ("admin_email", self.admin_email)):
            cleaned = email_val.strip().lower()
            if "@" not in cleaned or "." not in cleaned.split("@", 1)[1]:
                raise ValueError(f"{label} must be a valid email address.")
        if self.website and self.website.strip():
            w = self.website.strip()
            if not (w.startswith("http://") or w.startswith("https://")):
                raise ValueError("website must start with http:// or https://")
            self.website = w
        else:
            self.website = None
        if self.password != self.confirm_password:
            raise ValueError("Administrator password and confirm_password must match.")
        if not self.confirmed_accurate:
            raise ValueError("Applicant must confirm that all registration details are accurate.")
        return self


class VerificationEvaluatePayload(BaseModel):
    subject_type: Literal["hospital", "driver", "ambulance", "equipment"]
    subject_id: str | None = None
    application_id: str | None = None
    submitted_fields: dict[str, Any] = Field(default_factory=dict)


class VerificationDecisionPayload(BaseModel):
    decision: Literal["approved", "rejected", "appeal_requested"]
    note: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def require_reason_for_rejection_or_appeal(self) -> "VerificationDecisionPayload":
        if self.decision in {"rejected", "appeal_requested"}:
            cleaned = (self.note or "").strip()
            if len(cleaned) < 3:
                raise ValueError("A clear reason (at least 3 characters) is required when rejecting or requesting appeal.")
            self.note = cleaned
        elif self.note is not None:
            self.note = self.note.strip() or None
        return self


class VerificationSubmitPayload(BaseModel):
    subject_type: Literal["hospital", "driver", "ambulance", "equipment"]
    subject_id: str | None = None
    application_id: str = Field(min_length=1)
    extracted_data: dict[str, Any] = Field(default_factory=dict)


class VerificationAppealPayload(BaseModel):
    appeal_note: str = Field(min_length=5, max_length=500)


class DispatcherReassignTripPayload(BaseModel):
    reason: str = Field(default="Dispatcher safety reassignment", min_length=3, max_length=300)
    new_driver_id: str | None = None


class HandoffCancelPayload(BaseModel):
    reason: str = Field(default="Dispatcher cancelled pending handoff", min_length=3, max_length=300)


class ReviewCreatePayload(BaseModel):
    request_id: str
    target_type: Literal["driver", "hospital"]
    target_id: str
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=500)


class CitizenPersonalProfilePayload(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str | None = Field(default=None, pattern=r"^\+[0-9]{8,15}$")
    home_address: str | None = Field(default=None, max_length=300)
    city: str | None = Field(default=None, max_length=80)
    state: str | None = Field(default=None, max_length=80)
    pin_code: str | None = Field(default=None, pattern=r"^[0-9]{4,10}$")
    date_of_birth: str | None = Field(default=None, max_length=20)
    gender: Literal["female", "male", "other", "prefer_not_to_say"] | None = None

    @model_validator(mode="before")
    @classmethod
    def normalize_blank_optionals(cls, data: Any) -> Any:
        if isinstance(data, dict):
            cleaned = dict(data)
            for k in ("phone", "home_address", "city", "state", "pin_code", "date_of_birth", "gender"):
                if k in cleaned and isinstance(cleaned[k], str):
                    v = cleaned[k].strip()
                    cleaned[k] = v if v else None
            return cleaned
        return data


class EmergencyContactUpsertPayload(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    relationship: str = Field(default="Emergency Contact", min_length=1, max_length=60)
    phone: str = Field(pattern=r"^\+[0-9]{8,15}$")
    priority_order: int = Field(default=1, ge=1, le=20)


class CitizenMedicalProfilePayload(BaseModel):
    blood_group: str | None = Field(default=None, max_length=10)
    height_cm: float | None = Field(default=None, ge=30, le=260)
    weight_kg: float | None = Field(default=None, ge=2, le=350)
    resting_heart_rate: int | None = Field(default=None, ge=25, le=240)
    allergies: str | None = Field(default=None, max_length=300)
    chronic_conditions: str | None = Field(default=None, max_length=300)
    current_medications: str | None = Field(default=None, max_length=500)
    medical_notes: str | None = Field(default=None, max_length=600)

    @model_validator(mode="before")
    @classmethod
    def normalize_medical_fields(cls, data: Any) -> Any:
        if isinstance(data, dict):
            cleaned = dict(data)
            for k in ("blood_group", "allergies", "chronic_conditions", "current_medications", "medical_notes"):
                if k in cleaned and isinstance(cleaned[k], str):
                    cleaned[k] = cleaned[k].strip() or None
            for k in ("height_cm", "weight_kg", "resting_heart_rate"):
                if k in cleaned and cleaned[k] == "":
                    cleaned[k] = None
            return cleaned
        return data


class HospitalPatientPreparationPayload(BaseModel):
    preparation_status: Literal["draft", "ready_for_arrival", "handed_over"] = "draft"
    patient_full_name: str | None = Field(default=None, max_length=100)
    patient_mobile: str | None = Field(default=None, max_length=30)
    patient_dob: str | None = Field(default=None, max_length=20)
    patient_age: int | None = Field(default=None, ge=0, le=120)
    patient_gender: Literal["female", "male", "other", "prefer_not_to_say"] | None = None
    patient_address: str | None = Field(default=None, max_length=400)
    blood_group: str | None = Field(default=None, max_length=12)
    allergies: str | None = Field(default=None, max_length=400)
    chronic_conditions: str | None = Field(default=None, max_length=400)
    current_medications: str | None = Field(default=None, max_length=500)
    hospital_case_ref: str | None = Field(default=None, max_length=60)
    intake_notes: str | None = Field(default=None, max_length=800)
    missing_fields: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def normalize_preparation_fields(cls, data: Any) -> Any:
        if isinstance(data, dict):
            cleaned = dict(data)
            for k in (
                "patient_full_name",
                "patient_mobile",
                "patient_dob",
                "patient_gender",
                "patient_address",
                "blood_group",
                "allergies",
                "chronic_conditions",
                "current_medications",
                "hospital_case_ref",
                "intake_notes",
            ):
                if k in cleaned and isinstance(cleaned[k], str):
                    cleaned[k] = cleaned[k].strip() or None
            if "patient_age" in cleaned and cleaned["patient_age"] == "":
                cleaned["patient_age"] = None
            return cleaned
        return data
