-- Rollback for LifeSaver migration 008
-- Removes ONLY Migration 008 objects (RPCs, trip_handoffs table, trips.ambulance_id link, triggers & helpers)
-- and restores exact 003 driver/dispatch RPC behavior without deleting users, drivers, ambulances, hospitals,
-- trips, emergency_requests, or audit_logs records, and without altering migrations 001-007.

drop function if exists public.dispatcher_cancel_patient_handoff(uuid, text);
drop function if exists public.confirm_patient_handoff(uuid);
drop function if exists public.dispatcher_reassign_active_trip(uuid, text, uuid);

drop trigger if exists trip_handoffs_set_updated_at on public.trip_handoffs;
drop index if exists public.trip_handoffs_one_pending_per_trip_uidx;
drop index if exists public.trip_handoffs_one_pending_per_incoming_uidx;
drop index if exists public.trip_handoffs_trip_idx;
drop table if exists public.trip_handoffs;

drop trigger if exists trips_sync_ambulance_id on public.trips;
drop function if exists public.ls_sync_trip_ambulance_id();
alter table public.trips drop column if exists ambulance_id;

drop trigger if exists user_roles_force_offline_on_driver_revoke on public.user_roles;
drop function if exists public.ls_force_driver_offline_on_role_revoke();

drop trigger if exists ambulances_force_offline_on_ambulance_ineligible on public.ambulances;
drop trigger if exists ambulances_force_offline_on_ineligible on public.ambulances;
drop function if exists public.ls_force_driver_offline_on_ambulance_ineligible();

drop trigger if exists drivers_force_offline_on_ineligible on public.drivers;
drop function if exists public.ls_force_driver_offline_on_ineligible();

drop trigger if exists drivers_sync_ambulance_row on public.drivers;
drop function if exists public.ls_sync_driver_ambulance_row();

drop function if exists public.ls_require_eligible_driver(uuid, boolean);

create or replace function public.driver_set_online(p_online boolean)
returns public.drivers
language plpgsql security definer
set search_path = ''
as $$
declare d public.drivers;
begin
  select * into d from public.drivers where user_id = auth.uid() for update;
  if not found then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
  if not p_online and exists (select 1 from public.trips where driver_id = d.user_id
        and status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')) then
    raise exception 'ls_busy' using errcode = 'P0001';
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
begin
  if p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180
     or p_source not in ('gps', 'demo') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;
  update public.drivers set latitude = p_lat, longitude = p_lon, location_source = p_source, location_updated_at = now()
   where user_id = auth.uid();
  if not found then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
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
  select * into d from public.drivers where user_id = auth.uid();
  if not found then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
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
declare d public.drivers; r public.emergency_requests; t public.trips;
begin
  select * into d from public.drivers where user_id = auth.uid() for update;
  if not found then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
  if not d.is_online then raise exception 'ls_not_online' using errcode = 'P0001'; end if;
  if exists (select 1 from public.trips where driver_id = d.user_id
        and status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')) then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;
  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status <> 'submitted' or exists (select 1 from public.trips where request_id = r.id and status not in ('rejected', 'cancelled')) then
    raise exception 'ls_taken' using errcode = 'P0001';
  end if;

  insert into public.trips (request_id, driver_id, status, assignment_source)
  values (r.id, d.user_id, 'accepted', 'driver_claim') returning * into t;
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
declare d public.drivers; r public.emergency_requests; t public.trips;
begin
  if auth.uid() is null or not public.ls_is_ops(auth.uid()) then raise exception 'ls_forbidden' using errcode = 'P0001'; end if;
  select * into d from public.drivers where user_id = p_driver for update;
  if not found then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
  if not d.is_online then raise exception 'ls_not_online' using errcode = 'P0001'; end if;
  if exists (select 1 from public.trips where driver_id = d.user_id
        and status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital')) then
    raise exception 'ls_busy' using errcode = 'P0001';
  end if;
  if p_hospital is not null and not exists (select 1 from public.hospitals where id = p_hospital) then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;
  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status <> 'submitted' or exists (select 1 from public.trips where request_id = r.id and status not in ('rejected', 'cancelled')) then
    raise exception 'ls_taken' using errcode = 'P0001';
  end if;

  insert into public.trips (request_id, driver_id, hospital_id, status, assignment_source, assigned_by, eta_minutes,
                            admission_status)
  values (r.id, d.user_id, p_hospital, 'assigned', 'dispatcher', auth.uid(), p_eta,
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
declare t public.trips; r public.emergency_requests; d public.drivers;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if t.status <> 'assigned' then raise exception 'ls_conflict' using errcode = 'P0001'; end if;
  select * into r from public.emergency_requests where id = t.request_id for update;
  select * into d from public.drivers where user_id = t.driver_id;

  if p_accept then
    update public.trips set status = 'accepted' where id = t.id returning * into t;
    perform public.ls_set_request_status(r.id, 'assigned');
    perform public.ls_notify(r.user_id, 'assignment_accepted', 'Ambulance assigned',
      format('Driver %s accepted your request %s. Ambulance %s (%s).', split_part(d.full_name, ' ', 1), r.reference, d.ambulance_registration, d.ambulance_type), r.id, t.id);
    perform public.ls_notify_role('dispatcher', 'assignment_accepted', 'Assignment accepted',
      format('%s accepted %s (%s).', d.full_name, r.reference, d.ambulance_registration), r.id, t.id);
    perform public.ls_hospital_incoming(t.id);
    select * into t from public.trips where id = t.id;
  else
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
declare t public.trips;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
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
declare t public.trips; r public.emergency_requests; req_status public.request_status; msg text;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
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

  select * into r from public.emergency_requests where id = t.request_id;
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
