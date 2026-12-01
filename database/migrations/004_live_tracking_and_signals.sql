-- LifeSaver migration 004: live tracking breadcrumbs, demo hospital coordinates, and simulated traffic signal priority (Phase 8).
-- Run once in the Supabase dashboard AFTER 001, 002, and 003: SQL Editor > New query > paste > Run.
-- Safe to re-run: every statement is guarded. Undo with database/rollback/004_live_tracking_and_signals.down.sql.

-- 1. Seed demonstration coordinates on existing fictional hospitals (only if currently null) -------
update public.hospitals set latitude = 12.9716, longitude = 77.5946
 where lower(name) = lower('Demo City General Hospital') and latitude is null;
update public.hospitals set latitude = 12.9810, longitude = 77.6120
 where lower(name) = lower('Demo Riverside Medical Centre') and latitude is null;
update public.hospitals set latitude = 12.9565, longitude = 77.6010
 where lower(name) = lower('Demo Lakeview Trauma Hospital') and latitude is null;

-- 2. Ambulance location breadcrumbs ---------------------------------------------------------------
create table if not exists public.ambulance_locations (
  id          bigint generated always as identity primary key,
  trip_id     uuid not null references public.trips (id) on delete cascade,
  driver_id   uuid not null references public.drivers (user_id) on delete cascade,
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  heading     double precision,
  speed_kmh   double precision check (speed_kmh is null or speed_kmh >= 0),
  source      text not null default 'demo' check (source in ('gps', 'demo')),
  recorded_at timestamptz not null default now()
);
create index if not exists ambulance_locations_trip_idx on public.ambulance_locations (trip_id, recorded_at desc);

-- 3. Simulated traffic signals & green-corridor priority events -----------------------------------
create table if not exists public.traffic_signals (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(trim(name)) between 2 and 120),
  corridor   text,
  latitude   double precision not null check (latitude between -90 and 90),
  longitude  double precision not null check (longitude between -180 and 180),
  is_demo    boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists traffic_signals_name_uidx on public.traffic_signals (lower(name));

insert into public.traffic_signals (name, corridor, latitude, longitude, is_demo) values
  ('Cubbon Park Junction (Demo)',    'Central Corridor', 12.9763, 77.5929, true),
  ('MG Road Crossing (Demo)',        'Central Corridor', 12.9756, 77.6066, true),
  ('Trinity Circle Signal (Demo)',   'East Corridor',    12.9729, 77.6170, true),
  ('Richmond Circle Signal (Demo)',  'South Corridor',   12.9660, 77.5964, true)
on conflict do nothing;

create table if not exists public.traffic_priority_events (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips (id) on delete cascade,
  signal_id    uuid not null references public.traffic_signals (id) on delete cascade,
  status       text not null check (status in ('requested', 'preempted_demo', 'cleared')),
  is_simulated boolean not null default true,
  created_by   uuid references public.users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists traffic_priority_trip_idx on public.traffic_priority_events (trip_id, created_at desc);

-- 4. Access helper & security-definer RPCs --------------------------------------------------------
create or replace function public.ls_can_view_trip(p_trip uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.trips t
      join public.emergency_requests r on r.id = t.request_id
     where t.id = p_trip
       and (
         r.user_id = auth.uid()
         or t.driver_id = auth.uid()
         or public.ls_is_ops(auth.uid())
         or (t.hospital_id is not null and exists (
           select 1 from public.hospital_staff hs
            where hs.user_id = auth.uid() and hs.hospital_id = t.hospital_id
         ))
       )
  );
$$;

create or replace function public.record_trip_location(
  p_trip      uuid,
  p_lat       double precision,
  p_lon       double precision,
  p_source    text default 'demo',
  p_heading   double precision default null,
  p_speed_kmh double precision default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_driver uuid;
begin
  if p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180
     or p_source not in ('gps', 'demo') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;

  select t.driver_id into v_driver from public.trips t where t.id = p_trip;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  if v_driver <> auth.uid() and not public.ls_is_ops(auth.uid()) then
    raise exception 'ls_forbidden' using errcode = '42501';
  end if;

  insert into public.ambulance_locations (trip_id, driver_id, latitude, longitude, heading, speed_kmh, source)
  values (p_trip, v_driver, p_lat, p_lon, p_heading, p_speed_kmh, p_source);

  if v_driver = auth.uid() then
    update public.drivers
       set latitude = p_lat, longitude = p_lon, location_source = p_source, location_updated_at = now()
     where user_id = auth.uid();
  end if;
end;
$$;

create or replace function public.log_signal_priority(
  p_trip   uuid,
  p_signal uuid,
  p_status text default 'preempted_demo'
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_status not in ('requested', 'preempted_demo', 'cleared') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;
  if not public.ls_can_view_trip(p_trip) then
    raise exception 'ls_forbidden' using errcode = '42501';
  end if;
  insert into public.traffic_priority_events (trip_id, signal_id, status, is_simulated, created_by)
  values (p_trip, p_signal, p_status, true, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.get_trip_tracking_context(p_request uuid)
returns table (
  request_id         uuid,
  trip_id            uuid,
  pickup_address     text,
  pickup_latitude    double precision,
  pickup_longitude   double precision,
  hospital_id        uuid,
  hospital_name      text,
  hospital_address   text,
  hospital_latitude  double precision,
  hospital_longitude double precision,
  driver_latitude    double precision,
  driver_longitude   double precision,
  location_source    text,
  location_updated_at timestamptz,
  trip_status        public.trip_status,
  eta_minutes        integer
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  return query
  select r.id, t.id, r.pickup_address, r.latitude, r.longitude,
         h.id, h.name, h.address, h.latitude, h.longitude,
         case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.latitude end,
         case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.longitude end,
         case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.location_source end,
         case when t.status in ('accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital') then d.location_updated_at end,
         t.status, t.eta_minutes
    from public.emergency_requests r
    left join public.trips t on t.request_id = r.id and t.status not in ('assigned', 'rejected')
    left join public.drivers d on d.user_id = t.driver_id
    left join public.hospitals h on h.id = t.hospital_id
   where r.id = p_request
     and (
       r.user_id = auth.uid()
       or t.driver_id = auth.uid()
       or public.ls_is_ops(auth.uid())
     )
   order by t.created_at desc nulls last
   limit 1;
end;
$$;

-- 5. Row Level Security & grants ------------------------------------------------------------------
alter table public.ambulance_locations     enable row level security;
alter table public.traffic_signals         enable row level security;
alter table public.traffic_priority_events enable row level security;

drop policy if exists traffic_signals_read_auth on public.traffic_signals;
create policy traffic_signals_read_auth on public.traffic_signals
  for select to authenticated using (true);

drop policy if exists ambulance_locations_read_stakeholder on public.ambulance_locations;
create policy ambulance_locations_read_stakeholder on public.ambulance_locations
  for select to authenticated using (public.ls_can_view_trip(trip_id));

drop policy if exists traffic_priority_read_stakeholder on public.traffic_priority_events;
create policy traffic_priority_read_stakeholder on public.traffic_priority_events
  for select to authenticated using (public.ls_can_view_trip(trip_id));

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('ls_can_view_trip', 'record_trip_location', 'log_signal_priority', 'get_trip_tracking_context')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
