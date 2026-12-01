-- LifeSaver migration 003: driver, hospital and dispatcher modules (Phases 6 and 7).
-- Run once in the Supabase dashboard AFTER 001 and 002: SQL Editor > New query > paste > Run.
-- Safe to re-run: every statement is guarded. Undo with database/rollback/003_driver_hospital_dispatch.down.sql
--
-- What this adds
--   hospitals, hospital_capacity      hospital directory (DEMONSTRATION rows) and manually entered bed counts
--   role_applications                 how a citizen asks to become a driver or hospital staff (admin approves)
--   drivers, hospital_staff           created ONLY when an admin approves an application
--   trips, trip_status_history        one assignment/journey per emergency request, with the full lifecycle
--   notifications                     in-app notifications for citizens, drivers, dispatchers and hospital staff
--   emergency_requests.priority       automatic default from the category (a demo rule, NOT clinical triage)
-- Security model
--   * Roles are never granted at sign-up. A role is granted by review_role_application() (admin) or by
--     database/admin/grant_role.sql (dispatcher / admin, run in the SQL editor).
--   * The app never writes trips directly. All changes go through SECURITY DEFINER functions that lock the row,
--     check who is calling, check the status they expect and only allow valid next steps.
--   * The service-role key is never used by the app.

-- 1. Types ----------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'trip_status') then
    create type public.trip_status as enum (
      'assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard',
      'en_route_hospital', 'arrived_hospital', 'completed', 'rejected', 'cancelled');
  end if;
  if not exists (select 1 from pg_type where typname = 'admission_status') then
    create type public.admission_status as enum ('incoming', 'acknowledged', 'ambulance_arrived', 'admitted', 'completed');
  end if;
  if not exists (select 1 from pg_type where typname = 'ambulance_type') then
    create type public.ambulance_type as enum ('ALS', 'BLS');
  end if;
  if not exists (select 1 from pg_type where typname = 'application_status') then
    create type public.application_status as enum ('pending', 'approved', 'rejected');
  end if;
  if not exists (select 1 from pg_type where typname = 'emergency_priority') then
    create type public.emergency_priority as enum ('critical', 'high', 'medium');
  end if;
end $$;

-- 2. Role helper (used by policies) ----------------------------------------
create or replace function public.has_role(p_user uuid, p_role public.app_role)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role = p_role);
$$;

create or replace function public.ls_is_ops(p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role in ('dispatcher', 'admin'));
$$;

-- 3. Hospitals and capacity ---------------------------------------------------
create table if not exists public.hospitals (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 2 and 120),
  address     text not null check (char_length(trim(address)) between 2 and 240),
  city        text,
  phone       text,
  latitude    double precision check (latitude  is null or latitude  between -90  and 90),
  longitude   double precision check (longitude is null or longitude between -180 and 180),
  is_demo     boolean not null default true,   -- true = a made-up demonstration hospital, not a real facility
  created_at  timestamptz not null default now(),
  check ((latitude is null) = (longitude is null))
);
create unique index if not exists hospitals_name_uidx on public.hospitals (lower(name));

create table if not exists public.hospital_capacity (
  hospital_id          uuid primary key references public.hospitals (id) on delete cascade,
  general_total        integer not null default 0 check (general_total   >= 0),
  general_available    integer not null default 0 check (general_available   >= 0),
  emergency_total      integer not null default 0 check (emergency_total >= 0),
  emergency_available  integer not null default 0 check (emergency_available >= 0),
  icu_total            integer not null default 0 check (icu_total       >= 0),
  icu_available        integer not null default 0 check (icu_available       >= 0),
  trauma_available     boolean not null default false,
  trauma_notes         text check (trauma_notes is null or char_length(trauma_notes) <= 300),
  -- 'manual_demo' = typed in by hospital staff in this demo. 'verified_integration' is reserved for a future
  -- real hospital system integration and cannot be set from the app.
  data_source          text not null default 'manual_demo' check (data_source in ('manual_demo', 'verified_integration')),
  updated_at           timestamptz,             -- null until staff enter figures for the first time
  updated_by           uuid references public.users (id) on delete set null,
  check (general_available   <= general_total),
  check (emergency_available <= emergency_total),
  check (icu_available       <= icu_total)
);

create or replace function public.ls_capacity_stamp()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  new.data_source := 'manual_demo';
  return new;
end;
$$;
drop trigger if exists hospital_capacity_stamp on public.hospital_capacity;
create trigger hospital_capacity_stamp before update on public.hospital_capacity
  for each row execute function public.ls_capacity_stamp();

create or replace function public.ls_hospital_capacity_row()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.hospital_capacity (hospital_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists hospitals_capacity_row on public.hospitals;
create trigger hospitals_capacity_row after insert on public.hospitals
  for each row execute function public.ls_hospital_capacity_row();

-- Demonstration hospitals. These are FICTIONAL. They are not real facilities and carry no real availability.
insert into public.hospitals (name, address, city, is_demo) values
  ('Demo City General Hospital',  'Demo address 1, not a real facility', 'Demo City', true),
  ('Demo Riverside Medical Centre','Demo address 2, not a real facility', 'Demo City', true),
  ('Demo Lakeview Trauma Hospital','Demo address 3, not a real facility', 'Demo City', true)
on conflict do nothing;
insert into public.hospital_capacity (hospital_id) select id from public.hospitals on conflict do nothing;

-- 4. Role applications ------------------------------------------------------------
create table if not exists public.role_applications (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null default auth.uid() references public.users (id) on delete cascade,
  requested_role          public.app_role not null check (requested_role in ('driver', 'hospital_staff')),
  status                  public.application_status not null default 'pending',
  full_name               text not null check (char_length(trim(full_name)) between 2 and 100),
  mobile                  text not null check (mobile ~ '^\+[0-9]{8,15}$'),
  licence_number          text check (licence_number is null or char_length(trim(licence_number)) between 5 and 30),
  ambulance_registration  text check (ambulance_registration is null or char_length(trim(ambulance_registration)) between 4 and 20),
  ambulance_type          public.ambulance_type,
  designation             text check (designation is null or char_length(trim(designation)) between 2 and 80),
  department              text check (department is null or char_length(trim(department)) <= 80),
  hospital_id             uuid references public.hospitals (id),
  review_note             text check (review_note is null or char_length(review_note) <= 300),
  reviewed_by             uuid references public.users (id) on delete set null,
  reviewed_at             timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  check (requested_role <> 'driver' or (licence_number is not null and ambulance_registration is not null and ambulance_type is not null)),
  check (requested_role <> 'hospital_staff' or (designation is not null and hospital_id is not null))
);
create unique index if not exists role_applications_one_pending on public.role_applications (user_id, requested_role) where status = 'pending';
create index if not exists role_applications_status_idx on public.role_applications (status, created_at);
create index if not exists role_applications_user_idx on public.role_applications (user_id, created_at desc);

drop trigger if exists role_applications_set_updated_at on public.role_applications;
create trigger role_applications_set_updated_at before update on public.role_applications
  for each row execute function public.set_updated_at();

create or replace function public.ls_application_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if public.has_role(new.user_id, new.requested_role) then
    raise exception 'ls_already_has_role' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists role_applications_guard on public.role_applications;
create trigger role_applications_guard before insert on public.role_applications
  for each row execute function public.ls_application_guard();

-- 5. Approved drivers and hospital staff (rows exist only after admin approval) ---------
create table if not exists public.drivers (
  user_id                 uuid primary key references public.users (id) on delete cascade,
  full_name               text not null,
  mobile                  text not null,
  licence_number          text not null,
  ambulance_registration  text not null,
  ambulance_type          public.ambulance_type not null,
  is_online               boolean not null default false,
  latitude                double precision check (latitude  is null or latitude  between -90  and 90),
  longitude               double precision check (longitude is null or longitude between -180 and 180),
  location_source         text check (location_source is null or location_source in ('gps', 'demo')),
  location_updated_at     timestamptz,
  approved_at             timestamptz not null default now(),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  check ((latitude is null) = (longitude is null))
);
create unique index if not exists drivers_ambulance_reg_uidx on public.drivers (upper(ambulance_registration));
create index if not exists drivers_online_idx on public.drivers (is_online) where is_online;
drop trigger if exists drivers_set_updated_at on public.drivers;
create trigger drivers_set_updated_at before update on public.drivers
  for each row execute function public.set_updated_at();

create table if not exists public.hospital_staff (
  user_id      uuid primary key references public.users (id) on delete cascade,
  hospital_id  uuid not null references public.hospitals (id),
  full_name    text not null,
  mobile       text not null,
  designation  text not null,
  department   text,
  created_at   timestamptz not null default now()
);
create index if not exists hospital_staff_hospital_idx on public.hospital_staff (hospital_id);

-- 6. Priority on emergency requests ---------------------------------------------------
alter table public.emergency_requests add column if not exists priority public.emergency_priority not null default 'medium';

create or replace function public.ls_default_priority(p_type public.emergency_type)
returns public.emergency_priority
language sql immutable
set search_path = ''
as $$
  select case p_type
    when 'heart_breathing' then 'critical'::public.emergency_priority
    when 'accident_injury' then 'high'::public.emergency_priority
    when 'pregnancy'       then 'high'::public.emergency_priority
    when 'burns_fire'      then 'high'::public.emergency_priority
    else 'medium'::public.emergency_priority
  end;
$$;

create or replace function public.ls_set_priority()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.priority := public.ls_default_priority(new.emergency_type);
  return new;
end;
$$;
drop trigger if exists emergency_requests_priority on public.emergency_requests;
create trigger emergency_requests_priority before insert on public.emergency_requests
  for each row execute function public.ls_set_priority();

update public.emergency_requests set priority = public.ls_default_priority(emergency_type) where priority <> public.ls_default_priority(emergency_type);
create index if not exists emergency_requests_open_idx on public.emergency_requests (status, created_at) where status = 'submitted';

-- 7. Trips -------------------------------------------------------------------------
create table if not exists public.trips (
  id                    uuid primary key default gen_random_uuid(),
  request_id            uuid not null references public.emergency_requests (id) on delete cascade,
  driver_id             uuid not null references public.drivers (user_id),
  hospital_id           uuid references public.hospitals (id),
  status                public.trip_status not null default 'assigned',
  assignment_source     text not null check (assignment_source in ('dispatcher', 'driver_claim')),
  assigned_by           uuid references public.users (id) on delete set null,
  admission_status      public.admission_status,
  eta_minutes           integer check (eta_minutes is null or eta_minutes between 1 and 600),
  reject_reason         text check (reject_reason is null or char_length(reject_reason) <= 200),
  assigned_at           timestamptz not null default now(),
  accepted_at           timestamptz,
  en_route_pickup_at    timestamptz,
  arrived_pickup_at     timestamptz,
  patient_onboard_at    timestamptz,
  en_route_hospital_at  timestamptz,
  arrived_hospital_at   timestamptz,
  completed_at          timestamptz,
  rejected_at           timestamptz,
  cancelled_at          timestamptz,
  hospital_notified_at  timestamptz,
  hospital_ack_at       timestamptz,
  hospital_ack_by       uuid references public.users (id) on delete set null,
  admitted_at           timestamptz,
  admission_completed_at timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
-- At most ONE live (not rejected / cancelled) trip per request: two drivers can never hold the same request.
create unique index if not exists trips_one_live_per_request on public.trips (request_id) where status not in ('rejected', 'cancelled');
-- A driver can hold at most ONE open trip at a time.
create unique index if not exists trips_one_open_per_driver on public.trips (driver_id)
  where status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital');
create index if not exists trips_request_idx  on public.trips (request_id);
create index if not exists trips_driver_idx   on public.trips (driver_id, created_at desc);
create index if not exists trips_hospital_idx on public.trips (hospital_id) where hospital_id is not null;

create table if not exists public.trip_status_history (
  id           bigint generated always as identity primary key,
  trip_id      uuid not null references public.trips (id) on delete cascade,
  from_status  public.trip_status,
  to_status    public.trip_status not null,
  actor_id     uuid,
  created_at   timestamptz not null default now()
);
create index if not exists trip_history_trip_idx on public.trip_status_history (trip_id, created_at);

-- Valid journey steps. Used by the guard trigger below and by the driver function.
create or replace function public.ls_trip_step_ok(p_from public.trip_status, p_to public.trip_status)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case p_from
    when 'assigned'          then p_to in ('accepted', 'rejected', 'cancelled')
    when 'accepted'          then p_to in ('en_route_pickup', 'cancelled')
    when 'en_route_pickup'   then p_to in ('arrived_pickup', 'cancelled')
    when 'arrived_pickup'    then p_to in ('patient_onboard', 'cancelled')
    when 'patient_onboard'   then p_to = 'en_route_hospital'
    when 'en_route_hospital' then p_to = 'arrived_hospital'
    when 'arrived_hospital'  then p_to = 'completed'
    else false
  end;
$$;

create or replace function public.ls_admission_step_ok(p_from public.admission_status, p_to public.admission_status)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case p_from
    when 'incoming'          then p_to in ('acknowledged', 'ambulance_arrived')
    when 'acknowledged'      then p_to = 'ambulance_arrived'
    when 'ambulance_arrived' then p_to = 'admitted'
    when 'admitted'          then p_to = 'completed'
    else false
  end;
$$;

-- Guard: even a direct SQL update cannot make an invalid step. Also stamps the timestamps.
create or replace function public.ls_trip_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'accepted' and new.accepted_at is null then new.accepted_at := now(); end if;
    return new;
  end if;

  new.updated_at := now();
  if new.status is distinct from old.status then
    if not public.ls_trip_step_ok(old.status, new.status) then
      raise exception 'ls_bad_transition' using errcode = 'P0001';
    end if;
    case new.status
      when 'accepted'          then new.accepted_at := now();
      when 'en_route_pickup'   then new.en_route_pickup_at := now();
      when 'arrived_pickup'    then new.arrived_pickup_at := now();
      when 'patient_onboard'   then new.patient_onboard_at := now();
      when 'en_route_hospital' then new.en_route_hospital_at := now();
      when 'arrived_hospital'  then new.arrived_hospital_at := now();
      when 'completed'         then new.completed_at := now();
      when 'rejected'          then new.rejected_at := now();
      when 'cancelled'         then new.cancelled_at := now();
      else null;
    end case;
  end if;
  if new.admission_status is distinct from old.admission_status and old.admission_status is not null then
    if not public.ls_admission_step_ok(old.admission_status, new.admission_status) then
      raise exception 'ls_bad_transition' using errcode = 'P0001';
    end if;
    case new.admission_status
      when 'acknowledged' then new.hospital_ack_at := coalesce(new.hospital_ack_at, now());
      when 'admitted'     then new.admitted_at := now();
      when 'completed'    then new.admission_completed_at := now();
      else null;
    end case;
  end if;
  return new;
end;
$$;
drop trigger if exists trips_guard on public.trips;
create trigger trips_guard before insert or update on public.trips
  for each row execute function public.ls_trip_guard();

create or replace function public.ls_trip_history()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.trip_status_history (trip_id, from_status, to_status, actor_id) values (new.id, null, new.status, auth.uid());
  elsif new.status is distinct from old.status then
    insert into public.trip_status_history (trip_id, from_status, to_status, actor_id) values (new.id, old.status, new.status, auth.uid());
  end if;
  return null;
end;
$$;
drop trigger if exists trips_history on public.trips;
create trigger trips_history after insert or update on public.trips
  for each row execute function public.ls_trip_history();

-- 8. Notifications ------------------------------------------------------------------
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  kind        text not null check (char_length(kind) between 2 and 40),
  title       text not null check (char_length(title) between 1 and 120),
  body        text not null default '' check (char_length(body) <= 400),
  request_id  uuid references public.emergency_requests (id) on delete cascade,
  trip_id     uuid references public.trips (id) on delete cascade,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- 9. Internal helpers (not callable from the app) -------------------------------------
create or replace function public.ls_label(p_text text)
returns text language sql immutable set search_path = '' as $$ select initcap(replace(p_text, '_', ' ')); $$;

create or replace function public.ls_notify(p_user uuid, p_kind text, p_title text, p_body text, p_request uuid, p_trip uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, kind, title, body, request_id, trip_id)
  values (p_user, p_kind, p_title, p_body, p_request, p_trip);
$$;

create or replace function public.ls_notify_role(p_role public.app_role, p_kind text, p_title text, p_body text, p_request uuid, p_trip uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, kind, title, body, request_id, trip_id)
  select user_id, p_kind, p_title, p_body, p_request, p_trip from public.user_roles where role = p_role;
$$;

create or replace function public.ls_notify_hospital(p_hospital uuid, p_kind text, p_title text, p_body text, p_request uuid, p_trip uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, kind, title, body, request_id, trip_id)
  select user_id, p_kind, p_title, p_body, p_request, p_trip from public.hospital_staff where hospital_id = p_hospital;
$$;

create or replace function public.ls_set_request_status(p_request uuid, p_status public.request_status)
returns void language sql security definer set search_path = '' as $$
  update public.emergency_requests set status = p_status where id = p_request and status <> 'cancelled';
$$;

-- Tells the hospital's staff once a trip is accepted and has a destination. Sends no patient name.
create or replace function public.ls_hospital_incoming(p_trip uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare t public.trips; r public.emergency_requests; d public.drivers;
begin
  select * into t from public.trips where id = p_trip;
  if t.hospital_id is null or t.hospital_notified_at is not null
     or t.status in ('assigned', 'rejected', 'cancelled') then
    return;
  end if;
  select * into r from public.emergency_requests where id = t.request_id;
  select * into d from public.drivers where user_id = t.driver_id;
  update public.trips set hospital_notified_at = now() where id = p_trip;
  perform public.ls_notify_hospital(t.hospital_id, 'incoming_patient', 'Incoming patient',
    format('%s · %s priority · Ambulance %s (%s) · %s', public.ls_label(r.emergency_type::text), r.priority, d.ambulance_registration, d.ambulance_type, r.reference),
    t.request_id, t.id);
end;
$$;

-- When a citizen cancels, the open trip is cancelled with it and the people involved are told.
create or replace function public.ls_on_request_cancel()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare t public.trips;
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    for t in select * from public.trips
             where request_id = new.id and status in ('assigned', 'accepted', 'en_route_pickup', 'arrived_pickup') loop
      update public.trips set status = 'cancelled' where id = t.id;
      perform public.ls_notify(t.driver_id, 'trip_cancelled', 'Request cancelled', format('The citizen cancelled %s.', new.reference), new.id, t.id);
      if t.hospital_notified_at is not null and t.hospital_id is not null then
        perform public.ls_notify_hospital(t.hospital_id, 'trip_cancelled', 'Incoming patient cancelled', format('%s was cancelled by the citizen.', new.reference), new.id, t.id);
      end if;
    end loop;
    perform public.ls_notify_role('dispatcher', 'request_cancelled', 'Request cancelled', format('%s was cancelled by the citizen.', new.reference), new.id, null);
  end if;
  return new;
end;
$$;
drop trigger if exists emergency_requests_on_cancel on public.emergency_requests;
create trigger emergency_requests_on_cancel after update of status on public.emergency_requests
  for each row execute function public.ls_on_request_cancel();

-- New requests alert dispatchers.
create or replace function public.ls_on_request_created()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.ls_notify_role('dispatcher', 'new_request', 'New emergency request',
    format('%s · %s priority · %s', public.ls_label(new.emergency_type::text), new.priority, new.reference), new.id, null);
  return new;
end;
$$;
drop trigger if exists emergency_requests_on_create on public.emergency_requests;
create trigger emergency_requests_on_create after insert on public.emergency_requests
  for each row execute function public.ls_on_request_created();

-- 10. Application review (admin) ---------------------------------------------------------
-- Callable by an admin in the app, or by the project owner in the SQL editor (where there is no signed-in user).
create or replace function public.review_role_application(p_id uuid, p_approve boolean, p_note text default null)
returns public.role_applications
language plpgsql security definer
set search_path = ''
as $$
declare a public.role_applications;
begin
  if auth.uid() is not null and not public.has_role(auth.uid(), 'admin') then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;
  select * into a from public.role_applications where id = p_id for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if a.status <> 'pending' then raise exception 'ls_conflict' using errcode = 'P0001'; end if;

  if p_approve then
    if a.requested_role = 'driver' then
      insert into public.drivers (user_id, full_name, mobile, licence_number, ambulance_registration, ambulance_type)
      values (a.user_id, a.full_name, a.mobile, a.licence_number, a.ambulance_registration, a.ambulance_type);
    else
      insert into public.hospital_staff (user_id, hospital_id, full_name, mobile, designation, department)
      values (a.user_id, a.hospital_id, a.full_name, a.mobile, a.designation, a.department);
    end if;
    insert into public.user_roles (user_id, role) values (a.user_id, a.requested_role) on conflict do nothing;
  end if;

  update public.role_applications
     set status = case when p_approve then 'approved'::public.application_status else 'rejected'::public.application_status end,
         review_note = nullif(trim(p_note), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id returning * into a;

  perform public.ls_notify(a.user_id, 'application_reviewed',
    case when p_approve then 'Application approved' else 'Application not approved' end,
    case when p_approve then format('You can now use the %s workspace.', public.ls_label(a.requested_role::text))
         else coalesce('Reason: ' || a.review_note, 'Your application was not approved.') end,
    null, null);
  return a;
exception when unique_violation then
  raise exception 'ls_duplicate_ambulance' using errcode = 'P0001';
end;
$$;

-- 11. Driver functions -----------------------------------------------------------------------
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

-- Open requests an eligible driver may take. No patient name, phone or notes are returned.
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

-- A driver takes an open request. The row lock plus the unique index make this safe against two drivers at once.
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

-- Dispatcher (or admin) offers a request to one driver. The driver then accepts or rejects.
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

-- Choose (or change) the destination hospital and optionally the driver's own ETA estimate.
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
      raise exception 'ls_conflict' using errcode = 'P0001';   -- the hospital already acknowledged: it cannot be moved silently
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

-- Moves the trip to the next journey state. p_expected makes stale taps fail instead of double-applying.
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

-- The driver's own trips with patient details limited to what a driver is permitted to see:
--   offered but not yet accepted, or rejected -> category, priority, pickup, time only
--   accepted and later                        -> also patient name and age (and notes)
--   in progress only                          -> also the contact phone, so the patient can be reached
create or replace function public.driver_trips()
returns table (trip_id uuid, request_id uuid, reference text, emergency_type public.emergency_type, priority public.emergency_priority,
               pickup_address text, latitude double precision, longitude double precision, requested_at timestamptz,
               request_status public.request_status, status public.trip_status, assignment_source text,
               hospital_id uuid, hospital_name text, eta_minutes integer, reject_reason text,
               assigned_at timestamptz, accepted_at timestamptz, en_route_pickup_at timestamptz, arrived_pickup_at timestamptz,
               patient_onboard_at timestamptz, en_route_hospital_at timestamptz, arrived_hospital_at timestamptz,
               completed_at timestamptz, rejected_at timestamptz, cancelled_at timestamptz,
               admission_status public.admission_status, hospital_ack_at timestamptz,
               patient_name text, patient_age integer, contact_phone text, notes text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.drivers where user_id = auth.uid()) then raise exception 'ls_not_driver' using errcode = 'P0001'; end if;
  return query
    select t.id, r.id, r.reference, r.emergency_type, r.priority, r.pickup_address, r.latitude, r.longitude, r.created_at,
           r.status, t.status, t.assignment_source, t.hospital_id, h.name, t.eta_minutes, t.reject_reason,
           t.assigned_at, t.accepted_at, t.en_route_pickup_at, t.arrived_pickup_at, t.patient_onboard_at,
           t.en_route_hospital_at, t.arrived_hospital_at, t.completed_at, t.rejected_at, t.cancelled_at,
           t.admission_status, t.hospital_ack_at,
           case when t.status in ('assigned', 'rejected', 'cancelled') then null else r.patient_name end,
           case when t.status in ('assigned', 'rejected', 'cancelled') then null else r.patient_age::integer end,
           case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then r.contact_phone else null end,
           case when t.status in ('assigned', 'rejected', 'cancelled') then null else r.notes end
      from public.trips t
      join public.emergency_requests r on r.id = t.request_id
      left join public.hospitals h on h.id = t.hospital_id
     where t.driver_id = auth.uid()
     order by t.created_at desc
     limit 100;
end;
$$;

-- 12. Hospital functions -------------------------------------------------------------------------
-- Incoming and past patients for the caller's OWN hospital only. No contact phone, no home address.
create or replace function public.hospital_trips()
returns table (trip_id uuid, request_id uuid, reference text, emergency_type public.emergency_type, priority public.emergency_priority,
               patient_name text, patient_age integer, notes text,
               driver_name text, ambulance_registration text, ambulance_type public.ambulance_type,
               trip_status public.trip_status, admission_status public.admission_status, eta_minutes integer,
               hospital_notified_at timestamptz, hospital_ack_at timestamptz, arrived_hospital_at timestamptz,
               admitted_at timestamptz, admission_completed_at timestamptz, cancelled_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
declare hs public.hospital_staff;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid();
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;
  return query
    select t.id, r.id, r.reference, r.emergency_type, r.priority, r.patient_name, r.patient_age::integer, r.notes,
           d.full_name, d.ambulance_registration, d.ambulance_type,
           t.status, t.admission_status, t.eta_minutes,
           t.hospital_notified_at, t.hospital_ack_at, t.arrived_hospital_at, t.admitted_at, t.admission_completed_at, t.cancelled_at
      from public.trips t
      join public.emergency_requests r on r.id = t.request_id
      join public.drivers d on d.user_id = t.driver_id
     where t.hospital_id = hs.hospital_id and t.hospital_notified_at is not null
     order by t.hospital_notified_at desc
     limit 100;
end;
$$;

create or replace function public.hospital_acknowledge(p_trip uuid)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare hs public.hospital_staff; t public.trips; r public.emergency_requests;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid();
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;
  select * into t from public.trips where id = p_trip for update;
  if not found or t.hospital_id is distinct from hs.hospital_id or t.hospital_notified_at is null then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;
  if t.status in ('rejected', 'cancelled') or t.hospital_ack_at is not null or t.admission_status not in ('incoming', 'ambulance_arrived') then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;
  if t.admission_status = 'incoming' then
    update public.trips set admission_status = 'acknowledged', hospital_ack_by = auth.uid() where id = t.id returning * into t;
  else  -- the ambulance already arrived: record the acknowledgement without moving the admission backwards
    update public.trips set hospital_ack_at = now(), hospital_ack_by = auth.uid() where id = t.id returning * into t;
  end if;
  select * into r from public.emergency_requests where id = t.request_id;
  perform public.ls_notify(t.driver_id, 'hospital_acknowledged', 'Hospital acknowledged', format('%s is expecting %s.', hs.full_name, r.reference), r.id, t.id);
  perform public.ls_notify(r.user_id, 'hospital_acknowledged', 'Hospital is expecting you', format('The hospital acknowledged request %s.', r.reference), r.id, t.id);
  return t;
end;
$$;

create or replace function public.hospital_advance_admission(p_trip uuid, p_expected public.admission_status, p_next public.admission_status)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare hs public.hospital_staff; t public.trips; r public.emergency_requests;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid();
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;
  select * into t from public.trips where id = p_trip for update;
  if not found or t.hospital_id is distinct from hs.hospital_id or t.hospital_notified_at is null then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;
  if t.admission_status is distinct from p_expected then raise exception 'ls_conflict' using errcode = 'P0001'; end if;
  -- Staff can only admit and complete. 'acknowledged' has its own function; 'ambulance_arrived' is set by the driver's arrival.
  if p_next not in ('admitted', 'completed') or not public.ls_admission_step_ok(t.admission_status, p_next) then
    raise exception 'ls_bad_transition' using errcode = 'P0001';
  end if;
  update public.trips set admission_status = p_next where id = t.id returning * into t;
  select * into r from public.emergency_requests where id = t.request_id;
  if p_next = 'admitted' then
    perform public.ls_notify(r.user_id, 'patient_admitted', 'Patient admitted', format('Request %s: the patient has been admitted to hospital.', r.reference), r.id, t.id);
  end if;
  return t;
end;
$$;

-- 13. Citizen view of their own trip ------------------------------------------------------------------
-- Returns the driver's first name, ambulance details, journey status and (only while the trip is active) the driver's
-- last reported location and where it came from. Never the driver's phone, licence or full name.
create or replace function public.get_trip_for_request(p_request uuid)
returns table (trip_id uuid, status public.trip_status, driver_first_name text, ambulance_registration text, ambulance_type public.ambulance_type,
               hospital_name text, eta_minutes integer, admission_status public.admission_status,
               assigned_at timestamptz, accepted_at timestamptz, en_route_pickup_at timestamptz, arrived_pickup_at timestamptz,
               patient_onboard_at timestamptz, en_route_hospital_at timestamptz, arrived_hospital_at timestamptz, completed_at timestamptz,
               driver_latitude double precision, driver_longitude double precision, location_source text, location_updated_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.emergency_requests where id = p_request and user_id = auth.uid()) then
    return;
  end if;
  return query
    select t.id, t.status, split_part(d.full_name, ' ', 1), d.ambulance_registration, d.ambulance_type,
           h.name, t.eta_minutes, t.admission_status,
           t.assigned_at, t.accepted_at, t.en_route_pickup_at, t.arrived_pickup_at, t.patient_onboard_at,
           t.en_route_hospital_at, t.arrived_hospital_at, t.completed_at,
           case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.latitude end,
           case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.longitude end,
           case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.location_source end,
           case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.location_updated_at end
      from public.trips t
      join public.drivers d on d.user_id = t.driver_id
      left join public.hospitals h on h.id = t.hospital_id
     where t.request_id = p_request and t.status not in ('assigned', 'rejected')
     order by t.created_at desc
     limit 1;
end;
$$;

-- 14. Row Level Security and grants -----------------------------------------------------------------------
alter table public.hospitals             enable row level security;
alter table public.hospital_capacity     enable row level security;
alter table public.role_applications     enable row level security;
alter table public.drivers               enable row level security;
alter table public.hospital_staff        enable row level security;
alter table public.trips                 enable row level security;
alter table public.trip_status_history   enable row level security;
alter table public.notifications         enable row level security;

revoke all on public.hospitals, public.hospital_capacity, public.role_applications, public.drivers, public.hospital_staff,
              public.trips, public.trip_status_history, public.notifications from anon, authenticated;

grant select on public.hospitals, public.hospital_capacity, public.role_applications, public.drivers, public.hospital_staff,
                public.trips, public.trip_status_history, public.notifications to authenticated;
grant insert (requested_role, full_name, mobile, licence_number, ambulance_registration, ambulance_type, designation, department, hospital_id)
  on public.role_applications to authenticated;
grant update (general_total, general_available, emergency_total, emergency_available, icu_total, icu_available, trauma_available, trauma_notes)
  on public.hospital_capacity to authenticated;
grant update (read_at) on public.notifications to authenticated;
-- No insert / update / delete on trips, drivers, hospital_staff, hospitals: those change only through the functions above.

-- hospitals: a directory every signed-in person may read
drop policy if exists "hospitals read" on public.hospitals;
create policy "hospitals read" on public.hospitals for select to authenticated using (true);

-- capacity: readable by signed-in people (shown with its data source); only that hospital's staff can change it
drop policy if exists "capacity read" on public.hospital_capacity;
create policy "capacity read" on public.hospital_capacity for select to authenticated using (true);
drop policy if exists "capacity update own hospital" on public.hospital_capacity;
create policy "capacity update own hospital" on public.hospital_capacity for update to authenticated
  using (exists (select 1 from public.hospital_staff s where s.user_id = auth.uid() and s.hospital_id = hospital_capacity.hospital_id))
  with check (exists (select 1 from public.hospital_staff s where s.user_id = auth.uid() and s.hospital_id = hospital_capacity.hospital_id));

-- applications: you see and create your own; admins see all (they decide through review_role_application)
drop policy if exists "applications read own or admin" on public.role_applications;
create policy "applications read own or admin" on public.role_applications for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
drop policy if exists "applications insert own" on public.role_applications;
create policy "applications insert own" on public.role_applications for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');

-- drivers: your own row; dispatchers and admins see the roster
drop policy if exists "drivers read own or ops" on public.drivers;
create policy "drivers read own or ops" on public.drivers for select to authenticated
  using (user_id = auth.uid() or public.ls_is_ops(auth.uid()));

-- hospital staff: your own row; admins see all
drop policy if exists "staff read own or admin" on public.hospital_staff;
create policy "staff read own or admin" on public.hospital_staff for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'admin'));

-- trips: the driver, the citizen who owns the request, staff of the destination hospital (once notified), dispatchers and admins
drop policy if exists "trips read" on public.trips;
create policy "trips read" on public.trips for select to authenticated
  using (
    driver_id = auth.uid()
    or public.ls_is_ops(auth.uid())
    or exists (select 1 from public.emergency_requests r where r.id = trips.request_id and r.user_id = auth.uid())
    or (hospital_notified_at is not null and exists (select 1 from public.hospital_staff s where s.user_id = auth.uid() and s.hospital_id = trips.hospital_id))
  );

drop policy if exists "history read" on public.trip_status_history;
create policy "history read" on public.trip_status_history for select to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_status_history.trip_id
                  and (t.driver_id = auth.uid() or public.ls_is_ops(auth.uid()))));

-- notifications: only your own
drop policy if exists "notifications read own" on public.notifications;
create policy "notifications read own" on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists "notifications mark own read" on public.notifications;
create policy "notifications mark own read" on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- emergency_requests: dispatchers and admins can read every request to coordinate (citizen policies are unchanged)
drop policy if exists "requests read ops" on public.emergency_requests;
create policy "requests read ops" on public.emergency_requests for select to authenticated using (public.ls_is_ops(auth.uid()));

-- 15. Function privileges ------------------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'ls\_%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (
              'has_role', 'review_role_application', 'driver_set_online', 'driver_update_location', 'driver_list_open_requests',
              'driver_claim_request', 'dispatcher_assign', 'driver_respond', 'driver_set_destination', 'driver_advance_trip',
              'driver_trips', 'hospital_trips', 'hospital_acknowledge', 'hospital_advance_admission', 'get_trip_for_request')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  -- ls_is_ops is used inside policies, so signed-in users need to be able to run it
  execute 'grant execute on function public.ls_is_ops(uuid) to authenticated';
end $$;
