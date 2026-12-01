from pydantic import BaseModel, Field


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
