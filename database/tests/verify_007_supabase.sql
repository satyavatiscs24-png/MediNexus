-- LifeSaver Migration 007 Verification Queries
-- Run in Supabase Dashboard -> SQL Editor AFTER executing database/migrations/007_multi_app_coordination.sql.

-- 1. Confirm all 10 new tables exist in public schema
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'ambulances',
    'ambulance_equipment_checks',
    'vehicle_issue_reports',
    'hospital_equipment',
    'equipment_maintenance_records',
    'hospital_readiness',
    'hospital_responses',
    'verification_records',
    'reviews',
    'audit_logs'
  )
order by table_name;

-- 2. Confirm safe column defaults (pending verification, is_demo = false, unconfirmed hospital readiness)
select table_name, column_name, column_default, is_nullable
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'drivers' and column_name = 'verification_status')
    or (table_name = 'hospitals' and column_name in ('verification_status', 'is_accepting_emergencies', 'receiving_capacity', 'availability_updated_by', 'availability_updated_at'))
    or (table_name = 'hospital_staff' and column_name in ('staff_role', 'is_active', 'can_manage_availability'))
    or (table_name = 'hospital_equipment' and column_name in ('verification_status', 'verified_by', 'verified_at'))
    or (table_name = 'ambulances' and column_name in ('verification_status', 'is_demo'))
    or (table_name = 'hospital_readiness' and column_name in ('acceptance_status', 'ed_available', 'doctors_available'))
    or (table_name = 'verification_records' and column_name = 'application_id')
  )
order by table_name, column_name;

-- 3. Confirm all Migration 007 triggers exist cleanly
select trigger_name, event_object_table, action_timing, event_manipulation
from information_schema.triggers
where trigger_schema = 'public'
  and trigger_name in (
    'emergency_requests_notify_hospitals',
    'trips_00_attach_confirmed_hospital',
    'trips_01_ensure_hospital_response',
    'trips_after_attach_notify',
    'role_applications_audit_review',
    'hospitals_readiness_row',
    'hospital_equipment_set_updated_at',
    'hospital_readiness_set_updated_at',
    'ambulances_set_updated_at',
    'vehicle_issues_set_updated_at',
    'verification_records_updated_at'
  )
order by trigger_name;

-- 4. Confirm all Migration 007 helper & Security-Definer RPC functions exist
select proname as function_name, prosecdef as is_security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname in (
    'ls_is_admin',
    'ls_is_dispatcher',
    'ls_hospital_readiness_row',
    'ls_notify_eligible_hospitals_on_request',
    'ls_ensure_trip_hospital_response',
    'ls_attach_confirmed_hospital',
    'ls_notify_attached_hospital_on_trip',
    'ls_audit_role_application_review',
    'list_hospital_public_availability',
    'submit_verification_application',
    'applicant_appeal_verification',
    'hospital_respond_emergency',
    'hospital_set_emergency_acceptance',
    'dispatcher_notify_hospital',
    'hospital_get_emergency',
    'driver_cancel_trip_reassign',
    'admin_decide_verification'
  )
order by proname;

-- 5. Confirm RLS is enabled on all 10 new tables
select relname as table_name, relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and relname in (
    'ambulances',
    'ambulance_equipment_checks',
    'vehicle_issue_reports',
    'hospital_equipment',
    'equipment_maintenance_records',
    'hospital_readiness',
    'hospital_responses',
    'verification_records',
    'reviews',
    'audit_logs'
  )
order by relname;

-- 6. Confirm unique partial indexes (1 confirmed receiving hospital, unique pending verification, unique ambulance reg)
select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and indexname in ('hosp_resp_one_selected_uidx', 'ambulances_reg_uidx', 'verif_one_pending_per_app_subj_uidx')
order by indexname;

-- 7. Confirm readiness & verified equipment seeded ONLY for is_demo = true hospitals
select h.name, h.is_demo, h.verification_status, h.is_accepting_emergencies, hr.acceptance_status,
       count(he.id) as equipment_rows,
       count(he.id) filter (where he.verification_status = 'verified') as verified_equipment_rows
from public.hospitals h
left join public.hospital_readiness hr on hr.hospital_id = h.id
left join public.hospital_equipment he on he.hospital_id = h.id
group by h.name, h.is_demo, h.verification_status, h.is_accepting_emergencies, hr.acceptance_status
order by h.name;
