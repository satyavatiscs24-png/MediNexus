-- Undo migration 003. WARNING: deletes all drivers, trips, notifications, applications, hospitals and capacity data,
-- and removes the driver / hospital_staff roles from users. Citizen data (users, emergency_requests) is kept.
drop trigger if exists emergency_requests_on_create on public.emergency_requests;
drop trigger if exists emergency_requests_on_cancel on public.emergency_requests;
drop trigger if exists emergency_requests_priority on public.emergency_requests;
drop policy if exists "requests read ops" on public.emergency_requests;
drop index if exists public.emergency_requests_open_idx;
alter table public.emergency_requests drop column if exists priority;

drop table if exists public.notifications cascade;
drop table if exists public.trip_status_history cascade;
drop table if exists public.trips cascade;
drop table if exists public.hospital_staff cascade;
drop table if exists public.drivers cascade;
drop table if exists public.role_applications cascade;
drop table if exists public.hospital_capacity cascade;
drop table if exists public.hospitals cascade;

delete from public.user_roles where role in ('driver', 'hospital_staff');

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'ls\_%' or p.proname in (
              'has_role', 'review_role_application', 'driver_set_online', 'driver_update_location', 'driver_list_open_requests',
              'driver_claim_request', 'dispatcher_assign', 'driver_respond', 'driver_set_destination', 'driver_advance_trip',
              'driver_trips', 'hospital_trips', 'hospital_acknowledge', 'hospital_advance_admission', 'get_trip_for_request'))
  loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;

drop type if exists public.trip_status, public.admission_status, public.ambulance_type, public.application_status, public.emergency_priority;
