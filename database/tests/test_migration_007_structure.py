from __future__ import annotations

import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = REPO_ROOT / "database" / "migrations"
ROLLBACK = REPO_ROOT / "database" / "rollback"


def test_migrations_001_to_006_untouched_and_007_hardened() -> None:
    res = subprocess.run(
        ["git", "-C", str(REPO_ROOT), "status", "--porcelain", "database/migrations"],
        capture_output=True,
        text=True,
        check=True,
    )
    dirty_lines = [ln for ln in res.stdout.splitlines() if ln.strip()]
    for ln in dirty_lines:
        assert (
            "007_multi_app_coordination.sql" in ln
            or "008_driver_eligibility_hardening.sql" in ln
            or "009_hospital_specialists_and_directory.sql" in ln
            or "010_emergency_hospital_selection_and_profiles.sql" in ln
        ), f"Unexpected change in earlier migration: {ln}"

    up_sql = (MIGRATIONS / "007_multi_app_coordination.sql").read_text(encoding="utf-8")
    down_sql = (ROLLBACK / "007_multi_app_coordination.down.sql").read_text(encoding="utf-8")

    created_tables = re.findall(r"create table if not exists public\.([a-z_]+)", up_sql)
    assert len(created_tables) == 10
    for tbl in created_tables:
        assert f"drop table if exists public.{tbl}" in down_sql, f"Missing rollback drop for {tbl}"

    # Verify strict security defaults & restrictions in 007
    assert "verification_status text not null default 'pending'" in up_sql
    assert "is_demo              boolean not null default false" in up_sql
    assert "acceptance_status  text not null default 'unconfirmed'" in up_sql
    assert "drop policy if exists \"hospital equipment read\" on public.hospital_equipment;" in up_sql
    assert "create policy \"hospital equipment read own staff or admin\"" in up_sql
    assert "list_hospital_public_availability" in up_sql
    assert "submit_verification_application" in up_sql
    assert "p_application_id uuid," in up_sql
    assert "applicant_appeal_verification" in up_sql
    assert "ls_is_admin" in up_sql and "ls_is_dispatcher" in up_sql
    assert "hosp_resp_one_selected_uidx" in up_sql
    assert "trips_00_attach_confirmed_hospital" in up_sql
    assert "trips_01_ensure_hospital_response" in up_sql
    assert "emergency_requests_notify_hospitals" in up_sql
    assert "hospital_set_emergency_acceptance" in up_sql
    assert "dispatcher_notify_hospital" in up_sql
    assert "hospital_get_emergency" in up_sql
    assert "ls_hospital_not_notified" in up_sql
    assert "can_manage_availability" in up_sql
    assert "availability_updated_by" in up_sql
    assert "availability_updated_at" in up_sql
    assert "and he.verification_status = 'verified'" in up_sql
    assert "role_applications_audit_review" in up_sql

    # Verify rollback cleans up new functions & triggers
    for fn in (
        "ls_audit_role_application_review",
        "ls_notify_eligible_hospitals_on_request",
        "ls_ensure_trip_hospital_response",
        "ls_notify_attached_hospital_on_trip",
        "ls_attach_confirmed_hospital",
        "admin_decide_verification",
        "driver_cancel_trip_reassign",
        "hospital_get_emergency",
        "dispatcher_notify_hospital",
        "hospital_set_emergency_acceptance",
        "hospital_respond_emergency",
        "applicant_appeal_verification",
        "submit_verification_application",
        "list_hospital_public_availability",
        "ls_hospital_readiness_row",
        "ls_is_dispatcher",
        "ls_is_admin",
    ):
        assert f"drop function if exists public.{fn}" in down_sql

    for trg in (
        "role_applications_audit_review",
        "emergency_requests_notify_hospitals",
        "trips_after_attach_notify",
        "trips_01_ensure_hospital_response",
        "trips_00_attach_confirmed_hospital",
        "hospitals_readiness_row",
    ):
        assert f"drop trigger if exists {trg}" in down_sql


def test_migrations_001_to_007_untouched_and_008_hardened() -> None:
    res = subprocess.run(
        ["git", "-C", str(REPO_ROOT), "status", "--porcelain", "database/migrations"],
        capture_output=True,
        text=True,
        check=True,
    )
    dirty_lines = [ln for ln in res.stdout.splitlines() if ln.strip()]
    for ln in dirty_lines:
        assert not any(f"00{n}_" in ln for n in range(1, 7)), f"Unexpected modification in earlier migration 001-006: {ln}"
        assert (
            "007_multi_app_coordination.sql" in ln
            or "008_driver_eligibility_hardening.sql" in ln
            or "009_hospital_specialists_and_directory.sql" in ln
            or "010_emergency_hospital_selection_and_profiles.sql" in ln
        ), f"Unexpected migration file status: {ln}"

    up_sql = (MIGRATIONS / "008_driver_eligibility_hardening.sql").read_text(encoding="utf-8")
    down_sql = (ROLLBACK / "008_driver_eligibility_hardening.down.sql").read_text(encoding="utf-8")
    verify_sql = (REPO_ROOT / "database" / "tests" / "verify_008_supabase.sql").read_text(encoding="utf-8")

    # Verify Migration 008 helper, triggers, hardened RPCs, and strict privilege restrictions
    for token in (
        "ls_sync_driver_ambulance_row",
        "drivers_sync_ambulance_row",
        "ls_sync_trip_ambulance_id",
        "trips_sync_ambulance_id",
        "create table if not exists public.trip_handoffs",
        "trip_handoffs_one_pending_per_trip_uidx",
        "trip_handoffs_one_pending_per_incoming_uidx",
        "confirm_patient_handoff",
        "dispatcher_cancel_patient_handoff",
        "dispatcher_handoff_initiated",
        "patient_handoff_confirmed",
        "dispatcher_handoff_cancelled",
        "ls_force_driver_offline_on_ineligible",
        "drivers_force_offline_on_ineligible",
        "ls_force_driver_offline_on_ambulance_ineligible",
        "ambulances_force_offline_on_ineligible",
        "ls_force_driver_offline_on_role_revoke",
        "user_roles_force_offline_on_driver_revoke",
        "ls_require_eligible_driver",
        "ls_driver_suspended",
        "ls_driver_not_verified",
        "ls_ambulance_not_verified",
        "ls_hospital_incoming(t.id)",
        "dispatcher_reassign_active_trip",
        "public.ls_is_dispatcher(auth.uid())",
        "public.ambulances",
        "public.ls_require_eligible_driver(uuid, boolean)\n  from public, anon, authenticated",
    ):
        assert token in up_sql, f"Missing expected Migration 008 hardening token: {token}"

    # Canonical lock ordering: emergency_requests locked before drivers in claim & assign
    claim_body = up_sql[up_sql.index("function public.driver_claim_request"):up_sql.index("function public.dispatcher_assign")]
    assert claim_body.index("from public.emergency_requests where id = p_request for update") < claim_body.index("ls_require_eligible_driver(")
    assign_body = up_sql[up_sql.index("function public.dispatcher_assign"):up_sql.index("function public.driver_respond")]
    assert assign_body.index("from public.emergency_requests where id = p_request for update") < assign_body.index("ls_require_eligible_driver(")

    grant_block = up_sql[up_sql.index("grant execute on function"):]
    for rpc in (
        "driver_set_online",
        "driver_update_location",
        "driver_list_open_requests",
        "driver_claim_request",
        "dispatcher_assign",
        "driver_respond",
        "driver_set_destination",
        "driver_advance_trip",
        "dispatcher_reassign_active_trip",
        "confirm_patient_handoff",
        "dispatcher_cancel_patient_handoff",
    ):
        assert f"public.{rpc}(" in up_sql
        assert f"public.{rpc}(" in grant_block
        if rpc not in {"dispatcher_reassign_active_trip", "confirm_patient_handoff", "dispatcher_cancel_patient_handoff"}:
            assert f"create or replace function public.{rpc}" in down_sql
        assert f"'{rpc}'" in verify_sql

    assert "ls_hospital_incoming(t.id)" in down_sql
    assert "drop function if exists public.dispatcher_reassign_active_trip(uuid, text, uuid)" in down_sql
    assert "drop function if exists public.confirm_patient_handoff(uuid)" in down_sql
    assert "drop function if exists public.dispatcher_cancel_patient_handoff(uuid, text)" in down_sql
    assert "drop table if exists public.trip_handoffs" in down_sql
    assert "alter table public.trips drop column if exists ambulance_id" in down_sql
    assert "pg_get_functiondef(p.oid)" in verify_sql
    assert "pg_get_triggerdef(t.oid)" in verify_sql
    assert "drivers_missing_ambulance" in verify_sql
    assert "trips_missing_ambulance_id" in verify_sql
    assert "create trigger ambulances_force_offline_on_ineligible\n" in up_sql

    for trg in (
        "drivers_sync_ambulance_row",
        "drivers_force_offline_on_ineligible",
        "ambulances_force_offline_on_ineligible",
        "user_roles_force_offline_on_driver_revoke",
        "trips_sync_ambulance_id",
        "trip_handoffs_set_updated_at",
    ):
        assert f"drop trigger if exists {trg}" in down_sql

    for fn in (
        "ls_require_eligible_driver",
        "ls_sync_driver_ambulance_row",
        "ls_force_driver_offline_on_ineligible",
        "ls_force_driver_offline_on_ambulance_ineligible",
        "ls_force_driver_offline_on_role_revoke",
    ):
        assert f"drop function if exists public.{fn}" in down_sql
