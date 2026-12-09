-- LifeSaver migration 008: Driver Eligibility Hardening, Direct RPC Protection & Explicit Patient Handoffs
-- ADDITIVE ONLY: Requires 001-007 applied first. Does NOT modify 001-007 files.
-- Undo cleanly with: database/rollback/008_driver_eligibility_hardening.down.sql
--
-- Security & clinical safety guarantees:
--   1. Prevents pending, failed/rejected, suspended, role-revoked, or ambulance-unverified drivers
--      from going online, reading open offers, claiming requests, accepting dispatcher offers,
--      or posting unauthorized trip updates via DIRECT Supabase PostgREST RPC calls.
--   2. Uses canonical lock ordering (emergency_requests -> trips -> trip_handoffs -> drivers)
--      across write RPCs to eliminate AB-BA deadlocks and protect against duplicate claims/assignments.
--   3. Preserves original driver/ambulance custody during post-pickup emergencies until an explicit
--      confirm_patient_handoff() verifies incoming unit eligibility and switches custody atomically.
--   4. Restores ls_hospital_incoming() on en_route_hospital and sends hospital cancellation/handoff alerts.

-- 1. Automatic Driver -> Ambulance Sync, Complete Backfill & Fail-Closed Offline Triggers ----------------
create or replace function public.ls_sync_driver_ambulance_row()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.ambulances (
    driver_id, registration, ambulance_type, fitness_expiry, insurance_expiry, verification_status, is_demo
  )
  values (
    new.user_id,
    new.ambulance_registration,
    new.ambulance_type,
    new.fitness_cert_expiry,
    new.insurance_expiry,
    'pending',
    false
  )
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists drivers_sync_ambulance_row on public.drivers;
create trigger drivers_sync_ambulance_row after insert on public.drivers
  for each row execute function public.ls_sync_driver_ambulance_row();

-- Backfill verified ambulance rows ONLY for drivers already legitimately verified & approved prior to 008.
insert into public.ambulances (
  driver_id, registration, ambulance_type, fitness_expiry, insurance_expiry, verification_status, is_demo
)
select d.user_id, d.ambulance_registration, d.ambulance_type, d.fitness_cert_expiry, d.insurance_expiry, 'verified', false
  from public.drivers d
 where d.verification_status = 'verified'
   and d.approved_at is not null
   and not d.is_suspended
   and exists (select 1 from public.user_roles ur where ur.user_id = d.user_id and ur.role = 'driver')
   and exists (select 1 from public.role_applications ra where ra.user_id = d.user_id and ra.requested_role = 'driver' and ra.status = 'approved')
on conflict do nothing;

-- Backfill pending ambulance rows for any remaining drivers lacking an ambulance assignment.
insert into public.ambulances (
  driver_id, registration, ambulance_type, fitness_expiry, insurance_expiry, verification_status, is_demo
)
select d.user_id, d.ambulance_registration, d.ambulance_type, d.fitness_cert_expiry, d.insurance_expiry, 'pending', false
  from public.drivers d
 where not exists (select 1 from public.ambulances a where a.driver_id = d.user_id)
on conflict do nothing;

create or replace function public.ls_force_driver_offline_on_ineligible()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (new.is_suspended or new.verification_status <> 'verified') and new.is_online then
    new.is_online := false;
  end if;
  return new;
end;
$$;
drop trigger if exists drivers_force_offline_on_ineligible on public.drivers;
create trigger drivers_force_offline_on_ineligible
  before insert or update of verification_status, is_suspended, is_online on public.drivers
  for each row execute function public.ls_force_driver_offline_on_ineligible();

create or replace function public.ls_force_driver_offline_on_ambulance_ineligible()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.driver_id is not null and new.verification_status <> 'verified' then
    update public.drivers set is_online = false where user_id = new.driver_id and is_online = true;
  end if;
  return null;
end;
$$;
drop trigger if exists ambulances_force_offline_on_ambulance_ineligible on public.ambulances;
drop trigger if exists ambulances_force_offline_on_ineligible on public.ambulances;
create trigger ambulances_force_offline_on_ineligible
  after update of verification_status on public.ambulances
  for each row execute function public.ls_force_driver_offline_on_ambulance_ineligible();

create or replace function public.ls_force_driver_offline_on_role_revoke()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.role = 'driver' and (tg_op = 'DELETE' or new.role <> 'driver') then
    update public.drivers set is_online = false where user_id = old.user_id and is_online = true;
  end if;
  return null;
end;
$$;
drop trigger if exists user_roles_force_offline_on_driver_revoke on public.user_roles;
create trigger user_roles_force_offline_on_driver_revoke
  after delete or update of role on public.user_roles
  for each row execute function public.ls_force_driver_offline_on_role_revoke();

-- 2. Trips Ambulance Linkage & Explicit Physical Patient Handoffs Table -------------------------------
alter table public.trips add column if not exists ambulance_id uuid references public.ambulances (id) on delete set null;

create or replace function public.ls_sync_trip_ambulance_id()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare v_amb_id uuid;
begin
  if (tg_op = 'INSERT' and new.ambulance_id is null)
     or (tg_op = 'UPDATE' and new.driver_id is distinct from old.driver_id) then
    select a.id into v_amb_id from public.ambulances a where a.driver_id = new.driver_id limit 1;
    if v_amb_id is not null and (tg_op = 'INSERT' or new.ambulance_id is null or new.ambulance_id is not distinct from old.ambulance_id) then
      new.ambulance_id := v_amb_id;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trips_sync_ambulance_id on public.trips;
create trigger trips_sync_ambulance_id
  before insert or update of driver_id on public.trips
  for each row execute function public.ls_sync_trip_ambulance_id();

update public.trips t
   set ambulance_id = a.id
  from public.ambulances a
 where a.driver_id = t.driver_id
   and t.ambulance_id is null;

create table if not exists public.trip_handoffs (
  id                  uuid primary key default gen_random_uuid(),
  trip_id             uuid not null references public.trips (id) on delete cascade,
  request_id          uuid not null references public.emergency_requests (id) on delete cascade,
  from_driver_id      uuid not null references public.drivers (user_id),
  from_ambulance_id   uuid references public.ambulances (id) on delete set null,
  to_driver_id        uuid not null references public.drivers (user_id),
  to_ambulance_id     uuid references public.ambulances (id) on delete set null,
  status              text not null default 'pending_pickup_handoff'
                        check (status in ('pending_pickup_handoff', 'confirmed', 'cancelled')),
  reason              text not null check (char_length(trim(reason)) between 3 and 300),
  cancellation_reason text check (cancellation_reason is null or char_length(cancellation_reason) <= 300),
  requested_by        uuid not null references public.users (id),
  confirmed_by        uuid references public.users (id),
  cancelled_by        uuid references public.users (id),
  requested_at        timestamptz not null default now(),
  confirmed_at        timestamptz,
  cancelled_at        timestamptz,
  updated_at          timestamptz not null default now(),
  check (from_driver_id <> to_driver_id)
);

-- At most one active unconfirmed handoff per trip AND per replacement driver:
create unique index if not exists trip_handoffs_one_pending_per_trip_uidx
  on public.trip_handoffs (trip_id) where status = 'pending_pickup_handoff';
create unique index if not exists trip_handoffs_one_pending_per_incoming_uidx
  on public.trip_handoffs (to_driver_id) where status = 'pending_pickup_handoff';
create index if not exists trip_handoffs_trip_idx on public.trip_handoffs (trip_id, requested_at desc);

drop trigger if exists trip_handoffs_set_updated_at on public.trip_handoffs;
create trigger trip_handoffs_set_updated_at before update on public.trip_handoffs
  for each row execute function public.set_updated_at();

alter table public.trip_handoffs enable row level security;
revoke all on public.trip_handoffs from anon, authenticated;
grant select on public.trip_handoffs to authenticated;

drop policy if exists "trip_handoffs read stakeholders" on public.trip_handoffs;
create policy "trip_handoffs read stakeholders" on public.trip_handoffs for select to authenticated
  using (
    public.ls_is_dispatcher(auth.uid())
    or public.ls_is_admin(auth.uid())
    or from_driver_id = auth.uid()
    or to_driver_id = auth.uid()
    or exists (select 1 from public.emergency_requests r where r.id = trip_handoffs.request_id and r.user_id = auth.uid())
    or exists (
      select 1 from public.trips t
      join public.hospital_staff hs on hs.hospital_id = t.hospital_id
      where t.id = trip_handoffs.trip_id
        and t.hospital_notified_at is not null
        and hs.user_id = auth.uid()
        and hs.is_active
    )
  );

-- 3. Central Internal Eligibility Helper (Never Directly Callable) --------------------------------------
create or replace function public.ls_require_eligible_driver(p_user uuid, p_lock_driver boolean default false)
returns public.drivers
language plpgsql security definer
set search_path = ''
as $$
declare
  d public.drivers;
  has_verified_ambulance boolean;
  has_ineligible_ambulance boolean;
begin
  if p_user is null then
    raise exception 'ls_unauthorized' using errcode = 'P0001';
  end if;

  if not exists (select 1 from public.user_roles ur where ur.user_id = p_user and ur.role = 'driver') then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  if p_lock_driver then
    select * into d from public.drivers where user_id = p_user for update;
  else
    select * into d from public.drivers where user_id = p_user;
  end if;
  if not found then
    raise exception 'ls_not_driver' using errcode = 'P0001';
  end if;

  if d.is_suspended or d.verification_status = 'suspended' then
    raise exception 'ls_driver_suspended' using errcode = 'P0001';
  end if;

  if d.verification_status <> 'verified' then
    raise exception 'ls_driver_not_verified' using errcode = 'P0001';
  end if;

  select exists (
           select 1 from public.ambulances a
            where a.driver_id = p_user
              and a.verification_status = 'verified'
         ),
         exists (
           select 1 from public.ambulances a
            where a.driver_id = p_user
              and a.verification_status <> 'verified'
         )
    into has_verified_ambulance, has_ineligible_ambulance;

  if not coalesce(has_verified_ambulance, false) or coalesce(has_ineligible_ambulance, false) then
    raise exception 'ls_ambulance_not_verified' using errcode = 'P0001';
  end if;

  return d;
end;
$$;

-- 4. Hardened Driver & Dispatch RPCs (Canonical Lock Order: emergency_requests -> trips -> trip_handoffs -> drivers)
create or replace function public.driver_set_online(p_online boolean)
returns public.drivers
language plpgsql security definer
set search_path = ''
as $$
declare d public.drivers;
begin
  if p_online then
    d := public.ls_require_eligible_driver(auth.uid(), true);
  else
    select * into d from public.drivers where user_id = auth.uid() for update;
    if not found then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
    if exists (select 1 from public.trips where driver_id = d.user_id
          and status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')) then
      raise exception 'ls_busy' using errcode = 'P0001';
    end if;
  end if;

  update public.drivers set is_online = p_online where user_id = d.user_id returning * into d;
  return d;
end;
$$;

create or replace function public.driver_update_location(p_lat double precision, p_lon double precision, p_source text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare d public.drivers;
begin
  if p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180
     or p_source not in ('gps', 'demo') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;
  d := public.ls_require_eligible_driver(auth.uid(), false);
  update public.drivers set latitude = p_lat, longitude = p_lon, location_source = p_source, location_updated_at = now()
   where user_id = d.user_id;
end;
$$;

create or replace function public.driver_list_open_requests()
returns table (id uuid, reference text, emergency_type public.emergency_type, priority public.emergency_priority,
               pickup_address text, latitude double precision, longitude double precision, created_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
declare d public.drivers;
begin
  d := public.ls_require_eligible_driver(auth.uid(), false);
  if not d.is_online then return; end if;
  return query
    select r.id, r.reference, r.emergency_type, r.priority, r.pickup_address, r.latitude, r.longitude, r.created_at
      from public.emergency_requests r
     where r.status = 'submitted'
       and not exists (select 1 from public.trips t where t.request_id = r.id and t.status not in ('rejected', 'cancelled'))
       and not exists (select 1 from public.trips t where t.request_id = r.id and t.driver_id = d.user_id)
     order by case r.priority when 'critical' then 0 when 'high' then 1 else 2 end, r.created_at
     limit 25;
end;
$$;

create or replace function public.driver_claim_request(p_request uuid)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare d public.drivers; r public.emergency_requests; t public.trips; v_amb_id uuid;
begin
  -- Tier 1 lock first (emergency_requests) -> Tier 4 lock (drivers)
  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status <> 'submitted' or exists (select 1 from public.trips where request_id = r.id and status not in ('rejected', 'cancelled')) then
    raise exception 'ls_taken' using errcode = 'P0001';
  end if;

  d := public.ls_require_eligible_driver(auth.uid(), true);
  if not d.is_online then raise exception 'ls_not_online' using errcode = 'P0001'; end if;
  if exists (select 1 from public.trips where driver_id = d.user_id
        and status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')) then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.trip_handoffs th where th.to_driver_id = d.user_id and th.status = 'pending_pickup_handoff') then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;

  select a.id into v_amb_id from public.ambulances a where a.driver_id = d.user_id and a.verification_status = 'verified' limit 1;
  insert into public.trips (request_id, driver_id, ambulance_id, status, assignment_source)
  values (r.id, d.user_id, v_amb_id, 'accepted', 'driver_claim') returning * into t;
  perform public.ls_set_request_status(r.id, 'assigned');
  perform public.ls_notify(r.user_id, 'assignment_accepted', 'Ambulance assigned',
    format('Driver %s accepted your request %s. Ambulance %s (%s).', split_part(d.full_name, ' ', 1), r.reference, d.ambulance_registration, d.ambulance_type), r.id, t.id);
  perform public.ls_notify_role('dispatcher', 'assignment_accepted', 'Request accepted by a driver',
    format('%s accepted %s (%s).', d.full_name, r.reference, d.ambulance_registration), r.id, t.id);
  return t;
exception when unique_violation then
  raise exception 'ls_taken' using errcode = 'P0001';
end;
$$;

create or replace function public.dispatcher_assign(p_request uuid, p_driver uuid, p_hospital uuid default null, p_eta integer default null)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare d public.drivers; r public.emergency_requests; t public.trips; v_amb_id uuid;
begin
  if auth.uid() is null or not public.ls_is_ops(auth.uid()) then raise exception 'ls_forbidden' using errcode = 'P0001'; end if;
  if p_hospital is not null and not exists (select 1 from public.hospitals where id = p_hospital) then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  -- Tier 1 lock (emergency_requests) -> Tier 4 lock (drivers)
  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status <> 'submitted' or exists (select 1 from public.trips where request_id = r.id and status not in ('rejected', 'cancelled')) then
    raise exception 'ls_taken' using errcode = 'P0001';
  end if;

  d := public.ls_require_eligible_driver(p_driver, true);
  if not d.is_online then raise exception 'ls_not_online' using errcode = 'P0001'; end if;
  if exists (select 1 from public.trips where driver_id = d.user_id
        and status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')) then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.trip_handoffs th where th.to_driver_id = d.user_id and th.status = 'pending_pickup_handoff') then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;

  select a.id into v_amb_id from public.ambulances a where a.driver_id = d.user_id and a.verification_status = 'verified' limit 1;
  insert into public.trips (request_id, driver_id, ambulance_id, hospital_id, status, assignment_source, assigned_by, eta_minutes,
                            admission_status)
  values (r.id, d.user_id, v_amb_id, p_hospital, 'assigned', 'dispatcher', auth.uid(), p_eta,
          case when p_hospital is null then null else 'incoming'::public.admission_status end)
  returning * into t;
  perform public.ls_notify(d.user_id, 'assignment_offered', 'New assignment',
    format('%s · %s priority · %s. Accept or reject in the app.', public.ls_label(r.emergency_type::text), r.priority, r.reference), r.id, t.id);
  return t;
exception when unique_violation then
  raise exception 'ls_taken' using errcode = 'P0001';
end;
$$;

create or replace function public.driver_respond(p_trip uuid, p_accept boolean, p_reason text default null)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare t public.trips; r public.emergency_requests; d public.drivers; v_req_id uuid; v_amb_id uuid;
begin
  select request_id into v_req_id from public.trips where id = p_trip;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;

  -- Tier 1 -> Tier 2 -> Tier 4 lock order
  select * into r from public.emergency_requests where id = v_req_id for update;
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if t.status <> 'assigned' then raise exception 'ls_conflict' using errcode = 'P0001'; end if;

  if p_accept then
    d := public.ls_require_eligible_driver(auth.uid(), true);
    select a.id into v_amb_id from public.ambulances a where a.driver_id = d.user_id and a.verification_status = 'verified' limit 1;
    update public.trips set status = 'accepted', ambulance_id = coalesce(ambulance_id, v_amb_id) where id = t.id returning * into t;
    perform public.ls_set_request_status(r.id, 'assigned');
    perform public.ls_notify(r.user_id, 'assignment_accepted', 'Ambulance assigned',
      format('Driver %s accepted your request %s. Ambulance %s (%s).', split_part(d.full_name, ' ', 1), r.reference, d.ambulance_registration, d.ambulance_type), r.id, t.id);
    perform public.ls_notify_role('dispatcher', 'assignment_accepted', 'Assignment accepted',
      format('%s accepted %s (%s).', d.full_name, r.reference, d.ambulance_registration), r.id, t.id);
    perform public.ls_hospital_incoming(t.id);
    select * into t from public.trips where id = t.id;
  else
    select * into d from public.drivers where user_id = t.driver_id;
    update public.trips set status = 'rejected', reject_reason = nullif(left(trim(coalesce(p_reason, '')), 200), '') where id = t.id returning * into t;
    perform public.ls_notify_role('dispatcher', 'assignment_rejected', 'Assignment rejected',
      format('%s rejected %s. Please assign another driver.', d.full_name, r.reference), r.id, t.id);
  end if;
  return t;
end;
$$;

create or replace function public.driver_set_destination(p_trip uuid, p_hospital uuid, p_eta integer default null)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare t public.trips; d public.drivers;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  d := public.ls_require_eligible_driver(auth.uid(), false);
  if t.status in ('assigned', 'rejected', 'cancelled', 'completed') then raise exception 'ls_bad_transition' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.hospitals where id = p_hospital) then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if p_eta is not null and p_eta not between 1 and 600 then raise exception 'ls_invalid' using errcode = 'P0001'; end if;
  if t.hospital_id is distinct from p_hospital then
    if t.hospital_ack_at is not null or t.admission_status in ('ambulance_arrived', 'admitted', 'completed') then
      raise exception 'ls_conflict' using errcode = 'P0001';
    end if;
    if t.hospital_notified_at is not null then
      perform public.ls_notify_hospital(t.hospital_id, 'trip_cancelled', 'Incoming patient redirected',
        'The ambulance chose a different hospital. No action needed.', t.request_id, t.id);
    end if;
    update public.trips set hospital_id = p_hospital, admission_status = 'incoming', hospital_notified_at = null, eta_minutes = coalesce(p_eta, eta_minutes)
     where id = t.id returning * into t;
  elsif p_eta is not null then
    update public.trips set eta_minutes = p_eta where id = t.id returning * into t;
  end if;
  perform public.ls_hospital_incoming(t.id);
  select * into t from public.trips where id = t.id;
  return t;
end;
$$;

create or replace function public.driver_advance_trip(p_trip uuid, p_expected public.trip_status, p_next public.trip_status)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare t public.trips; r public.emergency_requests; req_status public.request_status; msg text; d public.drivers; v_req_id uuid;
begin
  select request_id into v_req_id from public.trips where id = p_trip;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;

  select * into r from public.emergency_requests where id = v_req_id for update;
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  d := public.ls_require_eligible_driver(auth.uid(), false);
  if t.status <> p_expected then raise exception 'ls_conflict' using errcode = 'P0001'; end if;
  if p_next in ('assigned', 'accepted', 'rejected', 'cancelled') or not public.ls_trip_step_ok(t.status, p_next) then
    raise exception 'ls_bad_transition' using errcode = 'P0001';
  end if;
  if p_next = 'en_route_hospital' and t.hospital_id is null then raise exception 'ls_no_hospital' using errcode = 'P0001'; end if;

  update public.trips
     set status = p_next,
         admission_status = case when p_next = 'arrived_hospital' and admission_status in ('incoming', 'acknowledged')
                                 then 'ambulance_arrived'::public.admission_status else admission_status end
   where id = t.id returning * into t;

  req_status := case p_next
    when 'en_route_pickup' then 'en_route'::public.request_status
    when 'arrived_pickup' then 'arrived'
    when 'patient_onboard' then 'arrived'
    when 'en_route_hospital' then 'arrived'
    when 'arrived_hospital' then 'arrived'
    when 'completed' then 'completed'
    else r.status end;
  perform public.ls_set_request_status(r.id, req_status);

  msg := case p_next
    when 'en_route_pickup' then 'The ambulance is on its way to you.'
    when 'arrived_pickup' then 'The ambulance has reached the pickup location.'
    when 'patient_onboard' then 'The patient is on board.'
    when 'en_route_hospital' then 'The ambulance is travelling to the hospital.'
    when 'arrived_hospital' then 'The ambulance has arrived at the hospital.'
    when 'completed' then 'The trip is complete.'
    else '' end;
  perform public.ls_notify(r.user_id, 'trip_update', 'Trip update · ' || r.reference, msg, r.id, t.id);

  if p_next = 'arrived_hospital' and t.hospital_id is not null then
    perform public.ls_notify_hospital(t.hospital_id, 'ambulance_arrived', 'Ambulance arrived', format('%s has arrived.', r.reference), r.id, t.id);
  end if;
  if p_next = 'en_route_hospital' then
    perform public.ls_hospital_incoming(t.id);
    select * into t from public.trips where id = t.id;
  end if;
  return t;
end;
$$;

-- 5. Explicit Dispatcher-Controlled Reassignment & Two-Step Physical Patient Handoff Workflow ------------
drop function if exists public.dispatcher_reassign_active_trip(uuid, text, uuid);
create or replace function public.dispatcher_reassign_active_trip(
  p_trip uuid,
  p_reason text default 'Dispatcher safety reassignment',
  p_new_driver uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req_id uuid;
  old_trip public.trips;
  new_trip public.trips;
  req public.emergency_requests;
  new_drv public.drivers;
  handoff_row public.trip_handoffs;
  v_reason text;
  v_old_driver uuid;
  v_old_amb_id uuid;
  v_new_amb_id uuid;
  v_old_status public.trip_status;
  v_mode text;
begin
  if auth.uid() is null or not public.ls_is_dispatcher(auth.uid()) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  v_reason := coalesce(nullif(left(trim(coalesce(p_reason, '')), 300), ''), 'Dispatcher safety reassignment');

  select request_id into v_req_id from public.trips where id = p_trip;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  -- Canonical lock order: Tier 1 (emergency_requests) -> Tier 2 (trips) -> Tier 3 (trip_handoffs) -> Tier 4 (drivers)
  select * into req from public.emergency_requests where id = v_req_id for update;
  select * into old_trip from public.trips where id = p_trip for update;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  if old_trip.status not in (
    'assigned', 'accepted', 'en_route_pickup', 'arrived_pickup',
    'patient_onboard', 'en_route_hospital', 'arrived_hospital'
  ) then
    raise exception 'ls_bad_transition' using errcode = 'P0001';
  end if;

  -- Block parallel pending handoff on the same trip
  if exists (
    select 1 from public.trip_handoffs th
     where th.trip_id = old_trip.id and th.status = 'pending_pickup_handoff'
       for update
  ) then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  v_old_driver := old_trip.driver_id;
  v_old_amb_id := coalesce(
    old_trip.ambulance_id,
    (select a.id from public.ambulances a where a.driver_id = v_old_driver limit 1)
  );
  v_old_status := old_trip.status;

  if p_new_driver is not null then
    if p_new_driver = v_old_driver then
      raise exception 'ls_invalid' using errcode = 'P0001';
    end if;
    new_drv := public.ls_require_eligible_driver(p_new_driver, true);
    if not new_drv.is_online then
      raise exception 'ls_not_online' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.trips
       where driver_id = new_drv.user_id
         and status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')
    ) or exists (
      select 1 from public.trip_handoffs th
       where th.to_driver_id = new_drv.user_id and th.status = 'pending_pickup_handoff'
    ) then
      raise exception 'ls_busy' using errcode = 'P0001';
    end if;

    select a.id into v_new_amb_id
      from public.ambulances a
     where a.driver_id = new_drv.user_id and a.verification_status = 'verified'
     limit 1;
  end if;

  if v_old_status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup') then
    -- Pre-pickup atomic cancel & replacement: patient is NOT yet onboard any ambulance.
    v_mode := case when p_new_driver is null then 'reopened_pool' else 'pre_pickup_reassigned' end;

    if old_trip.hospital_notified_at is not null and old_trip.hospital_id is not null then
      perform public.ls_notify_hospital(
        old_trip.hospital_id,
        case when p_new_driver is null then 'trip_cancelled' else 'trip_reassigned' end,
        case when p_new_driver is null then 'Incoming ambulance cancelled prior to pickup'
             else 'Ambulance unit reassigned prior to pickup' end,
        format('%s previous unit cancelled prior to pickup (%s).', req.reference, v_reason),
        req.id,
        old_trip.id
      );
    end if;

    update public.trips
       set status = 'cancelled',
           cancelled_by = auth.uid(),
           cancellation_reason = v_reason,
           reassignment_requested = true
     where id = old_trip.id
     returning * into old_trip;

    perform public.ls_notify(
      v_old_driver,
      'trip_cancelled',
      'Trip reassigned by dispatcher',
      format('Dispatcher reassigned %s (%s).', req.reference, v_reason),
      req.id,
      old_trip.id
    );

    if p_new_driver is not null then
      insert into public.trips (
        request_id, driver_id, ambulance_id, hospital_id, status, assignment_source, assigned_by, eta_minutes, admission_status
      )
      values (
        req.id, new_drv.user_id, v_new_amb_id, old_trip.hospital_id, 'assigned', 'dispatcher', auth.uid(), old_trip.eta_minutes,
        case when old_trip.hospital_id is null then null else coalesce(old_trip.admission_status, 'incoming'::public.admission_status) end
      )
      returning * into new_trip;

      perform public.ls_set_request_status(req.id, 'submitted');
      perform public.ls_notify(
        new_drv.user_id,
        'assignment_offered',
        'Priority reassignment',
        format('Dispatcher offered %s (%s). Accept in Driver App.', req.reference, v_reason),
        req.id,
        new_trip.id
      );
      perform public.ls_notify(
        req.user_id,
        'trip_cancelled',
        'Reassigning ambulance',
        format('Dispatcher offered a replacement ambulance for %s while unit responds.', req.reference),
        req.id,
        new_trip.id
      );
    else
      new_trip := old_trip;
      perform public.ls_set_request_status(req.id, 'submitted');
      perform public.ls_notify(
        req.user_id,
        'trip_cancelled',
        'Reassigning ambulance',
        format('Your previous unit is being replaced (%s). Searching for another nearby ambulance for %s.', v_reason, req.reference),
        req.id,
        old_trip.id
      );
    end if;

    insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
    values (
      auth.uid(),
      'dispatcher',
      'dispatcher_reassign_active_trip',
      'trip',
      new_trip.id::text,
      jsonb_build_object(
        'original_trip_id', old_trip.id,
        'resulting_trip_id', new_trip.id,
        'request_id', req.id,
        'previous_driver_id', v_old_driver,
        'previous_ambulance_id', v_old_amb_id,
        'new_driver_id', p_new_driver,
        'new_ambulance_id', v_new_amb_id,
        'previous_status', v_old_status,
        'handoff_mode', v_mode,
        'reason', v_reason
      )
    );

    return jsonb_build_object(
      'emergency_id', req.id,
      'trip_id', new_trip.id,
      'driver_id', new_trip.driver_id,
      'ambulance_id', new_trip.ambulance_id,
      'status', new_trip.status,
      'handoff_mode', v_mode,
      'handoff_id', null,
      'handoff_status', null,
      'reassigned_pool', p_new_driver is null,
      'reason', v_reason
    );
  end if;

  -- Post-pickup physical handoff initiation (patient_onboard / en_route_hospital / arrived_hospital):
  -- Do NOT mutate trips.driver_id or trips.ambulance_id yet! Original custodian stays visible until confirm_patient_handoff().
  if p_new_driver is null then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;
  v_mode := 'pending_physical_handoff';

  insert into public.trip_handoffs (
    trip_id, request_id, from_driver_id, from_ambulance_id, to_driver_id, to_ambulance_id,
    status, reason, requested_by
  )
  values (
    old_trip.id, req.id, v_old_driver, v_old_amb_id, new_drv.user_id, v_new_amb_id,
    'pending_pickup_handoff', v_reason, auth.uid()
  )
  returning * into handoff_row;

  perform public.ls_notify(
    v_old_driver,
    'handoff_initiated',
    'Backup ambulance dispatched for patient transfer',
    format('Backup unit %s dispatched for %s. Remain with patient until physical handoff is confirmed.', new_drv.ambulance_registration, req.reference),
    req.id,
    old_trip.id
  );
  perform public.ls_notify(
    new_drv.user_id,
    'handoff_requested',
    'Patient transfer handoff assigned',
    format('Proceed to rendezvous for %s (%s). Confirm handoff once patient is physically onboard your ambulance.', req.reference, v_old_status),
    req.id,
    old_trip.id
  );
  perform public.ls_notify(
    req.user_id,
    'handoff_initiated',
    'Backup ambulance en route for transfer',
    format('A backup ambulance (%s) is proceeding to transfer the patient for %s. Current unit remains in care until transfer confirmation.', new_drv.ambulance_registration, req.reference),
    req.id,
    old_trip.id
  );
  if old_trip.hospital_notified_at is not null and old_trip.hospital_id is not null then
    perform public.ls_notify_hospital(
      old_trip.hospital_id,
      'handoff_initiated',
      'Patient ambulance transfer pending',
      format('Dispatcher initiated a physical transfer to unit %s for %s. Original unit still holds custody until confirmed.', new_drv.ambulance_registration, req.reference),
      req.id,
      old_trip.id
    );
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    'dispatcher',
    'dispatcher_handoff_initiated',
    'trip_handoff',
    handoff_row.id::text,
    jsonb_build_object(
      'handoff_id', handoff_row.id,
      'trip_id', old_trip.id,
      'request_id', req.id,
      'from_driver_id', v_old_driver,
      'from_ambulance_id', v_old_amb_id,
      'to_driver_id', new_drv.user_id,
      'to_ambulance_id', v_new_amb_id,
      'trip_status', v_old_status,
      'reason', v_reason
    )
  );

  return jsonb_build_object(
    'emergency_id', req.id,
    'trip_id', old_trip.id,
    'driver_id', old_trip.driver_id,
    'ambulance_id', old_trip.ambulance_id,
    'status', old_trip.status,
    'handoff_mode', v_mode,
    'handoff_id', handoff_row.id,
    'handoff_status', handoff_row.status,
    'reassigned_pool', false,
    'reason', v_reason
  );
exception when unique_violation then
  raise exception 'ls_conflict' using errcode = 'P0001';
end;
$$;

create or replace function public.confirm_patient_handoff(p_handoff uuid)
returns public.trip_handoffs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req_id uuid;
  v_trip_id uuid;
  req public.emergency_requests;
  t public.trips;
  h public.trip_handoffs;
  new_drv public.drivers;
  v_new_amb_id uuid;
begin
  if auth.uid() is null then
    raise exception 'ls_unauthorized' using errcode = 'P0001';
  end if;

  select request_id, trip_id into v_req_id, v_trip_id from public.trip_handoffs where id = p_handoff;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  -- Canonical lock order: Tier 1 (emergency_requests) -> Tier 2 (trips) -> Tier 3 (trip_handoffs) -> Tier 4 (drivers)
  select * into req from public.emergency_requests where id = v_req_id for update;
  select * into t from public.trips where id = v_trip_id for update;
  select * into h from public.trip_handoffs where id = p_handoff for update;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  -- Strict authorization policy: ONLY an active dispatcher or the assigned incoming replacement driver may confirm.
  if not public.ls_is_dispatcher(auth.uid()) and auth.uid() <> h.to_driver_id then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  if h.status <> 'pending_pickup_handoff' then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  if t.driver_id <> h.from_driver_id or t.status not in ('patient_onboard', 'en_route_hospital', 'arrived_hospital') then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  -- Re-verify incoming driver & ambulance eligibility at physical confirmation time (fails closed if suspended/revoked/unverified!)
  new_drv := public.ls_require_eligible_driver(h.to_driver_id, true);
  if exists (
    select 1 from public.trips other_t
     where other_t.driver_id = new_drv.user_id
       and other_t.id <> t.id
       and other_t.status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')
  ) then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;

  select a.id into v_new_amb_id
    from public.ambulances a
   where a.driver_id = new_drv.user_id and a.verification_status = 'verified'
   limit 1;

  update public.trip_handoffs
     set status = 'confirmed',
         to_ambulance_id = v_new_amb_id,
         confirmed_by = auth.uid(),
         confirmed_at = now()
   where id = h.id
   returning * into h;

  -- Only AFTER confirmation do trip custody, ambulance assignment, citizen tracking, and GPS ownership switch:
  update public.trips
     set driver_id = new_drv.user_id,
         ambulance_id = v_new_amb_id,
         assigned_by = h.requested_by,
         reassignment_requested = true,
         cancellation_reason = h.reason
   where id = t.id
   returning * into t;

  perform public.ls_notify(
    h.from_driver_id,
    'handoff_confirmed',
    'Patient handoff confirmed',
    format('Physical custody for %s confirmed transferred to unit %s.', req.reference, new_drv.ambulance_registration),
    req.id,
    t.id
  );
  perform public.ls_notify(
    h.to_driver_id,
    'handoff_confirmed',
    'Patient custody active',
    format('You now hold confirmed custody and live tracking for %s.', req.reference),
    req.id,
    t.id
  );
  perform public.ls_notify(
    req.user_id,
    'handoff_confirmed',
    'Ambulance transfer confirmed',
    format('Your emergency %s has safely transferred to ambulance %s (%s). Live tracking updated.', req.reference, new_drv.ambulance_registration, new_drv.ambulance_type),
    req.id,
    t.id
  );
  if t.hospital_notified_at is not null and t.hospital_id is not null then
    perform public.ls_notify_hospital(
      t.hospital_id,
      'trip_reassigned',
      'Incoming ambulance transfer confirmed',
      format('%s confirmed transferred to driver %s, ambulance %s (%s).', req.reference, new_drv.full_name, new_drv.ambulance_registration, new_drv.ambulance_type),
      req.id,
      t.id
    );
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    case when public.ls_is_dispatcher(auth.uid()) then 'dispatcher' else 'driver' end,
    'patient_handoff_confirmed',
    'trip_handoff',
    h.id::text,
    jsonb_build_object(
      'handoff_id', h.id,
      'trip_id', t.id,
      'request_id', req.id,
      'from_driver_id', h.from_driver_id,
      'from_ambulance_id', h.from_ambulance_id,
      'to_driver_id', new_drv.user_id,
      'to_ambulance_id', v_new_amb_id,
      'confirmed_by', auth.uid(),
      'reason', h.reason
    )
  );

  return h;
end;
$$;

create or replace function public.dispatcher_cancel_patient_handoff(
  p_handoff uuid,
  p_reason text default 'Dispatcher cancelled pending handoff'
)
returns public.trip_handoffs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req_id uuid;
  v_trip_id uuid;
  req public.emergency_requests;
  t public.trips;
  h public.trip_handoffs;
  v_reason text;
begin
  if auth.uid() is null or not public.ls_is_dispatcher(auth.uid()) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  v_reason := coalesce(nullif(left(trim(coalesce(p_reason, '')), 300), ''), 'Dispatcher cancelled pending handoff');

  select request_id, trip_id into v_req_id, v_trip_id from public.trip_handoffs where id = p_handoff;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  -- Canonical lock order: Tier 1 -> Tier 2 -> Tier 3
  select * into req from public.emergency_requests where id = v_req_id for update;
  select * into t from public.trips where id = v_trip_id for update;
  select * into h from public.trip_handoffs where id = p_handoff for update;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  if h.status <> 'pending_pickup_handoff' then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  update public.trip_handoffs
     set status = 'cancelled',
         cancellation_reason = v_reason,
         cancelled_by = auth.uid(),
         cancelled_at = now()
   where id = h.id
   returning * into h;

  perform public.ls_notify(
    h.from_driver_id,
    'handoff_cancelled',
    'Pending handoff cancelled',
    format('Dispatcher cancelled backup transfer for %s (%s). Original custody remains active.', req.reference, v_reason),
    req.id,
    t.id
  );
  perform public.ls_notify(
    h.to_driver_id,
    'handoff_cancelled',
    'Assigned transfer cancelled',
    format('Dispatcher cancelled transfer assignment for %s (%s).', req.reference, v_reason),
    req.id,
    t.id
  );
  perform public.ls_notify(
    req.user_id,
    'handoff_cancelled',
    'Ambulance transfer cancelled',
    format('Backup transfer for %s was cancelled (%s). Your original unit continues transport.', req.reference, v_reason),
    req.id,
    t.id
  );
  if t.hospital_notified_at is not null and t.hospital_id is not null then
    perform public.ls_notify_hospital(
      t.hospital_id,
      'handoff_cancelled',
      'Pending ambulance transfer cancelled',
      format('Pending ambulance transfer for %s cancelled (%s). Original unit remains inbound.', req.reference, v_reason),
      req.id,
      t.id
    );
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    'dispatcher',
    'dispatcher_handoff_cancelled',
    'trip_handoff',
    h.id::text,
    jsonb_build_object(
      'handoff_id', h.id,
      'trip_id', t.id,
      'request_id', req.id,
      'from_driver_id', h.from_driver_id,
      'to_driver_id', h.to_driver_id,
      'reason', v_reason
    )
  );

  return h;
end;
$$;

-- 6. Lock Down Helper & Trigger Functions Strictly --------------------------------------------------------
revoke all on function public.ls_sync_driver_ambulance_row(),
              public.ls_sync_trip_ambulance_id(),
              public.ls_force_driver_offline_on_ineligible(),
              public.ls_force_driver_offline_on_ambulance_ineligible(),
              public.ls_force_driver_offline_on_role_revoke(),
              public.ls_require_eligible_driver(uuid, boolean)
  from public, anon, authenticated;

revoke all on function public.driver_set_online(boolean),
              public.driver_update_location(double precision, double precision, text),
              public.driver_list_open_requests(),
              public.driver_claim_request(uuid),
              public.dispatcher_assign(uuid, uuid, uuid, integer),
              public.driver_respond(uuid, boolean, text),
              public.driver_set_destination(uuid, uuid, integer),
              public.driver_advance_trip(uuid, public.trip_status, public.trip_status),
              public.dispatcher_reassign_active_trip(uuid, text, uuid),
              public.confirm_patient_handoff(uuid),
              public.dispatcher_cancel_patient_handoff(uuid, text)
  from public, anon;

grant execute on function public.driver_set_online(boolean),
              public.driver_update_location(double precision, double precision, text),
              public.driver_list_open_requests(),
              public.driver_claim_request(uuid),
              public.dispatcher_assign(uuid, uuid, uuid, integer),
              public.driver_respond(uuid, boolean, text),
              public.driver_set_destination(uuid, uuid, integer),
              public.driver_advance_trip(uuid, public.trip_status, public.trip_status),
              public.dispatcher_reassign_active_trip(uuid, text, uuid),
              public.confirm_patient_handoff(uuid),
              public.dispatcher_cancel_patient_handoff(uuid, text)
  to authenticated;
