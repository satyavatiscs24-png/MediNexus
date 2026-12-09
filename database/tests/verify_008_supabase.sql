-- LifeSaver Migration 008 Verification Queries (Read-Only)
-- Run in Supabase Dashboard -> SQL Editor AFTER applying database/migrations/008_driver_eligibility_hardening.sql.

-- 1. Confirm trip_handoffs table, RLS policy, trips.ambulance_id column, and partial unique indexes exist
select to_regclass('public.trip_handoffs') as trip_handoffs_table,
       exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'trips' and column_name = 'ambulance_id'
       ) as trips_has_ambulance_id,
       exists (
         select 1 from pg_tables
          where schemaname = 'public' and tablename = 'trip_handoffs' and rowsecurity = true
       ) as trip_handoffs_rls_enabled,
       exists (
         select 1 from pg_policies
          where schemaname = 'public' and tablename = 'trip_handoffs' and policyname = 'trip_handoffs read stakeholders'
       ) as trip_handoffs_read_policy_exists;

select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename = 'trip_handoffs'
  and indexname in (
    'trip_handoffs_one_pending_per_trip_uidx',
    'trip_handoffs_one_pending_per_incoming_uidx',
    'trip_handoffs_trip_idx'
  )
order by indexname;

-- 2. Confirm all 008 triggers exist with exact table bindings and trigger definitions
select t.tgname as trigger_name,
       c.relname as table_name,
       pg_get_triggerdef(t.oid) as trigger_definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and not t.tgisinternal
  and t.tgname in (
    'drivers_sync_ambulance_row',
    'drivers_force_offline_on_ineligible',
    'ambulances_force_offline_on_ineligible',
    'user_roles_force_offline_on_driver_revoke',
    'trips_sync_ambulance_id',
    'trip_handoffs_set_updated_at'
  )
order by t.tgname;

-- 3. Inspect SECURITY DEFINER, locked search_path='', and critical guard clauses in actual function definitions
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as signature_args,
       p.prosecdef as is_security_definer,
       coalesce('search_path=' = any(p.proconfig), false) as has_locked_search_path,
       (
         case
           when p.proname in (
             'driver_set_online', 'driver_update_location', 'driver_list_open_requests',
             'driver_claim_request', 'dispatcher_assign', 'driver_respond',
             'driver_set_destination', 'driver_advance_trip', 'dispatcher_reassign_active_trip',
             'confirm_patient_handoff'
           ) then pg_get_functiondef(p.oid) ilike '%ls_require_eligible_driver%'
           else true
         end
       ) as invokes_eligibility_guard,
       (
         case
           when p.proname = 'driver_advance_trip' then pg_get_functiondef(p.oid) ilike '%ls_hospital_incoming%'
           when p.proname = 'dispatcher_reassign_active_trip' then
             pg_get_functiondef(p.oid) ilike '%ls_is_dispatcher%'
             and pg_get_functiondef(p.oid) ilike '%trip_handoffs%'
             and pg_get_functiondef(p.oid) ilike '%dispatcher_handoff_initiated%'
           when p.proname = 'confirm_patient_handoff' then
             pg_get_functiondef(p.oid) ilike '%patient_handoff_confirmed%'
             and pg_get_functiondef(p.oid) ilike '%ambulance_id%'
           when p.proname = 'dispatcher_cancel_patient_handoff' then
             pg_get_functiondef(p.oid) ilike '%ls_is_dispatcher%'
             and pg_get_functiondef(p.oid) ilike '%dispatcher_handoff_cancelled%'
           else true
         end
       ) as workflow_hook_present
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'ls_require_eligible_driver',
    'ls_sync_driver_ambulance_row',
    'ls_sync_trip_ambulance_id',
    'ls_force_driver_offline_on_ineligible',
    'ls_force_driver_offline_on_ambulance_ineligible',
    'ls_force_driver_offline_on_role_revoke',
    'driver_set_online',
    'driver_update_location',
    'driver_list_open_requests',
    'driver_claim_request',
    'dispatcher_assign',
    'driver_respond',
    'driver_set_destination',
    'driver_advance_trip',
    'dispatcher_reassign_active_trip',
    'confirm_patient_handoff',
    'dispatcher_cancel_patient_handoff'
  )
order by p.proname;

-- 4. Complete Execute Privilege Audit across all 008 helpers, triggers, and RPCs
--    Expected:
--      - Internal helper & triggers: public=false, anon=false, authenticated=false
--      - Callable RPCs:            public=false, anon=false, authenticated=true
select p.proname as function_name,
       has_function_privilege('public', p.oid, 'EXECUTE') as public_can_exec,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_can_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'ls_require_eligible_driver',
    'ls_sync_driver_ambulance_row',
    'ls_sync_trip_ambulance_id',
    'ls_force_driver_offline_on_ineligible',
    'ls_force_driver_offline_on_ambulance_ineligible',
    'ls_force_driver_offline_on_role_revoke',
    'driver_set_online',
    'driver_update_location',
    'driver_list_open_requests',
    'driver_claim_request',
    'dispatcher_assign',
    'driver_respond',
    'driver_set_destination',
    'driver_advance_trip',
    'dispatcher_reassign_active_trip',
    'confirm_patient_handoff',
    'dispatcher_cancel_patient_handoff'
  )
order by p.proname;

-- 5. Backfill & Eligibility Consistency Integrity Audit (all counts MUST equal 0)
select
  (select count(*)
     from public.drivers d
    where not exists (select 1 from public.ambulances a where a.driver_id = d.user_id)) as drivers_missing_ambulance,
  (select count(*)
     from public.drivers d
    where d.is_online = true and d.verification_status <> 'verified') as online_unverified_drivers,
  (select count(*)
     from public.drivers d
    where d.is_online = true and d.is_suspended = true) as online_suspended_drivers,
  (select count(*)
     from public.drivers d
    where d.is_online = true
      and not exists (
        select 1 from public.ambulances a
         where a.driver_id = d.user_id and a.verification_status = 'verified'
      )) as online_without_verified_ambulance,
  (select count(*)
     from public.drivers d
    where d.is_online = true
      and not exists (
        select 1 from public.user_roles ur
         where ur.user_id = d.user_id and ur.role = 'driver'
      )) as online_without_driver_role,
  (select count(*)
     from public.trips t
    where t.ambulance_id is null
      and exists (select 1 from public.ambulances a where a.driver_id = t.driver_id)) as trips_missing_ambulance_id;
