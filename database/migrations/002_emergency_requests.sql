-- LifeSaver migration 002: citizen emergency requests (Phase 5).
-- Run once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Requires migration 001. Safe to re-run: every statement is guarded.
--
-- DEMONSTRATION ONLY: a row here is a record in a college project. Nothing is dispatched anywhere.

-- 1. Types ---------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'request_status') then
    -- Only 'submitted' and 'cancelled' are used in Phase 5. The rest are reserved for the
    -- dispatcher / driver phases so they do not need another enum change later.
    create type public.request_status as enum
      ('submitted', 'assigned', 'en_route', 'arrived', 'completed', 'cancelled');
  end if;
  if not exists (select 1 from pg_type where typname = 'emergency_type') then
    create type public.emergency_type as enum
      ('accident_injury', 'heart_breathing', 'pregnancy', 'burns_fire', 'other_medical');
  end if;
end $$;

-- 2. Reference numbers (LS-1001, LS-1002, ...) ----------------------------
create sequence if not exists public.emergency_request_ref_seq start 1001;

-- 3. Table ----------------------------------------------------------------
create table if not exists public.emergency_requests (
  id              uuid primary key default gen_random_uuid(),
  reference       text not null unique default ('LS-' || nextval('public.emergency_request_ref_seq')::text),
  user_id         uuid not null default auth.uid() references public.users (id) on delete cascade,
  emergency_type  public.emergency_type not null,
  for_self        boolean not null default true,
  patient_name    text not null check (char_length(trim(patient_name)) between 2 and 100),
  patient_age     smallint check (patient_age is null or patient_age between 0 and 120),
  contact_phone   text not null check (contact_phone ~ '^\+[0-9]{8,15}$'),
  pickup_address  text not null check (char_length(trim(pickup_address)) between 5 and 300),
  notes           text check (notes is null or char_length(notes) <= 500),
  latitude        double precision check (latitude  is null or latitude  between -90  and 90),
  longitude       double precision check (longitude is null or longitude between -180 and 180),
  location_source text not null check (location_source in ('gps', 'manual')),
  status          public.request_status not null default 'submitted',
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint emergency_requests_coords_pair check ((latitude is null) = (longitude is null)),
  constraint emergency_requests_gps_has_coords check (location_source <> 'gps' or latitude is not null)
);

create index if not exists emergency_requests_user_created_idx
  on public.emergency_requests (user_id, created_at desc);

-- One active request per person. This also stops a double tap from creating two requests.
create unique index if not exists emergency_requests_one_active_per_user
  on public.emergency_requests (user_id)
  where status in ('submitted', 'assigned', 'en_route', 'arrived');

-- 4. Triggers -------------------------------------------------------------
drop trigger if exists emergency_requests_set_updated_at on public.emergency_requests;
create trigger emergency_requests_set_updated_at
  before update on public.emergency_requests
  for each row execute function public.set_updated_at();

create or replace function public.set_request_cancelled_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists emergency_requests_set_cancelled_at on public.emergency_requests;
create trigger emergency_requests_set_cancelled_at
  before update on public.emergency_requests
  for each row execute function public.set_request_cancelled_at();

-- 5. Privileges (column level) -------------------------------------------
-- The app can only: read its rows, insert the listed columns, and change `status`.
-- reference, user_id (defaults to the caller), status (defaults to 'submitted'), timestamps are set by the database.
alter table public.emergency_requests enable row level security;

revoke all on table public.emergency_requests from anon, authenticated;
grant select on public.emergency_requests to authenticated;
grant insert (emergency_type, for_self, patient_name, patient_age, contact_phone,
              pickup_address, notes, latitude, longitude, location_source)
  on public.emergency_requests to authenticated;
grant update (status) on public.emergency_requests to authenticated;
grant usage on sequence public.emergency_request_ref_seq to authenticated;
-- No delete grant: requests are kept as a record.

-- 6. Row Level Security ---------------------------------------------------
drop policy if exists "requests read own" on public.emergency_requests;
create policy "requests read own"
  on public.emergency_requests for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "requests insert own" on public.emergency_requests;
create policy "requests insert own"
  on public.emergency_requests for insert
  to authenticated
  with check (user_id = (select auth.uid()) and status = 'submitted');

-- A citizen can cancel their own request while it has not arrived. Nothing else can change.
drop policy if exists "requests cancel own" on public.emergency_requests;
create policy "requests cancel own"
  on public.emergency_requests for update
  to authenticated
  using (user_id = (select auth.uid()) and status in ('submitted', 'assigned', 'en_route'))
  with check (user_id = (select auth.uid()) and status = 'cancelled');

-- Dispatcher, driver, hospital and admin access is added in their own phases, with audit logging.
