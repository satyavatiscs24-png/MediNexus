-- Rollback for LifeSaver migration 007
-- Restores 003 policies cleanly after removing all 007 triggers, functions, tables, and columns.

drop trigger if exists role_applications_audit_review on public.role_applications;
drop function if exists public.ls_audit_role_application_review();

drop trigger if exists emergency_requests_notify_hospitals on public.emergency_requests;
drop function if exists public.ls_notify_eligible_hospitals_on_request();

drop trigger if exists trips_after_attach_notify on public.trips;
drop function if exists public.ls_notify_attached_hospital_on_trip();

drop trigger if exists trips_01_ensure_hospital_response on public.trips;
drop function if exists public.ls_ensure_trip_hospital_response();

drop trigger if exists trips_00_attach_confirmed_hospital on public.trips;
drop function if exists public.ls_attach_confirmed_hospital();

drop function if exists public.admin_decide_verification(uuid, text, text);
drop function if exists public.driver_cancel_trip_reassign(uuid, text);
drop function if exists public.hospital_get_emergency(uuid);
drop function if exists public.dispatcher_notify_hospital(uuid, uuid);
drop function if exists public.hospital_set_emergency_acceptance(boolean, text);
drop function if exists public.hospital_respond_emergency(uuid, boolean, text, uuid);
drop function if exists public.applicant_appeal_verification(uuid, text);
drop function if exists public.submit_verification_application(text, uuid, uuid, jsonb);
drop function if exists public.list_hospital_public_availability(uuid);

drop trigger if exists hospitals_readiness_row on public.hospitals;
drop function if exists public.ls_hospital_readiness_row();

drop table if exists public.audit_logs cascade;
drop table if exists public.reviews cascade;
drop table if exists public.verification_records cascade;
drop table if exists public.hospital_responses cascade;
drop table if exists public.hospital_readiness cascade;
drop table if exists public.equipment_maintenance_records cascade;
drop table if exists public.hospital_equipment cascade;
drop table if exists public.vehicle_issue_reports cascade;
drop table if exists public.ambulance_equipment_checks cascade;
drop table if exists public.ambulances cascade;

drop policy if exists "capacity update own hospital" on public.hospital_capacity;
create policy "capacity update own hospital" on public.hospital_capacity for update to authenticated
  using (exists (select 1 from public.hospital_staff s where s.user_id = auth.uid() and s.hospital_id = hospital_capacity.hospital_id))
  with check (exists (select 1 from public.hospital_staff s where s.user_id = auth.uid() and s.hospital_id = hospital_capacity.hospital_id));

alter table public.trips drop column if exists confirmed_hospital_at;
alter table public.trips drop column if exists offer_expires_at;
alter table public.trips drop column if exists reassignment_requested;
alter table public.trips drop column if exists cancellation_reason;
alter table public.trips drop column if exists cancelled_by;
alter table public.trips drop column if exists handoff_completed_at;

alter table public.hospital_capacity drop constraint if exists hospital_capacity_core_occupied_bounds;
alter table public.hospital_capacity drop constraint if exists hospital_capacity_pediatric_bounds;
alter table public.hospital_capacity drop constraint if exists hospital_capacity_isolation_bounds;
alter table public.hospital_capacity drop column if exists updated_by_name;
alter table public.hospital_capacity drop column if exists temporarily_unavailable_beds;
alter table public.hospital_capacity drop column if exists pediatric_occupied;
alter table public.hospital_capacity drop column if exists pediatric_available;
alter table public.hospital_capacity drop column if exists pediatric_total;
alter table public.hospital_capacity drop column if exists isolation_occupied;
alter table public.hospital_capacity drop column if exists isolation_available;
alter table public.hospital_capacity drop column if exists isolation_total;
alter table public.hospital_capacity drop column if exists icu_occupied;
alter table public.hospital_capacity drop column if exists emergency_occupied;
alter table public.hospital_capacity drop column if exists general_occupied;

alter table public.hospital_staff drop column if exists can_manage_availability;
alter table public.hospital_staff drop column if exists is_active;
alter table public.hospital_staff drop column if exists staff_role;

alter table public.hospitals drop column if exists availability_reason;
alter table public.hospitals drop column if exists availability_updated_at;
alter table public.hospitals drop column if exists availability_updated_by;
alter table public.hospitals drop column if exists is_accepting_emergencies;
alter table public.hospitals drop column if exists receiving_capacity;
alter table public.hospitals drop column if exists departments;
alter table public.hospitals drop column if exists operating_hours;
alter table public.hospitals drop column if exists verification_status;
alter table public.hospitals drop column if exists registration_number;

alter table public.drivers drop column if exists suspended_reason;
alter table public.drivers drop column if exists is_suspended;
alter table public.drivers drop column if exists verification_status;
alter table public.drivers drop column if exists insurance_expiry;
alter table public.drivers drop column if exists fitness_cert_expiry;
alter table public.drivers drop column if exists licence_expiry;

drop function if exists public.ls_is_dispatcher(uuid);
drop function if exists public.ls_is_admin(uuid);
