-- Migration 009: Hospital Specialists Availability, Equipment Delete RLS & Verified Directory V2
-- Additive only: preserves migrations 001-007 and does not touch migration 008.
-- Purpose:
--   1. Create public.hospital_specialists with strict hospital_staff RLS for manual doctor/specialist
--      attendance tracking and future biometric attendance extension (`attendance_source`, `biometric_device_ref`).
--   2. Grant DELETE + RLS policy on public.hospital_equipment to authorized hospital staff roles.
--   3. Provide public.list_hospitals_directory_v2() returning ONLY verified hospitals with beds, readiness,
--      operational equipment quantities, and specialist attendance for Citizen App and Driver App.

-- 1. Doctor & Specialist Availability table -------------------------------------------------------------
create table if not exists public.hospital_specialists (
  id                   uuid primary key default gen_random_uuid(),
  hospital_id          uuid not null references public.hospitals (id) on delete cascade,
  doctor_name          text not null check (char_length(trim(doctor_name)) between 2 and 100),
  specialization       text not null check (char_length(trim(specialization)) between 2 and 80),
  is_present           boolean not null default true,
  availability_date    date not null default current_date,
  attendance_source    text not null default 'manual' check (attendance_source in ('manual', 'biometric')),
  biometric_device_ref text check (biometric_device_ref is null or char_length(biometric_device_ref) <= 120),
  updated_by           uuid references public.users (id) on delete set null,
  updated_by_name      text,
  updated_at           timestamptz not null default now()
);

create unique index if not exists hosp_specialists_doc_spec_uidx
  on public.hospital_specialists (hospital_id, lower(doctor_name), lower(specialization));

create index if not exists hosp_specialists_hosp_idx
  on public.hospital_specialists (hospital_id, is_present, specialization);

drop trigger if exists hospital_specialists_set_updated_at on public.hospital_specialists;
create trigger hospital_specialists_set_updated_at before update on public.hospital_specialists
  for each row execute function public.set_updated_at();

alter table public.hospital_specialists enable row level security;

revoke all on public.hospital_specialists from public, anon, authenticated;
grant select on public.hospital_specialists to authenticated;
grant insert (
  hospital_id, doctor_name, specialization, is_present, availability_date,
  attendance_source, biometric_device_ref, updated_by, updated_by_name
) on public.hospital_specialists to authenticated;
grant update (
  doctor_name, specialization, is_present, availability_date,
  attendance_source, biometric_device_ref, updated_by, updated_by_name
) on public.hospital_specialists to authenticated;
grant delete on public.hospital_specialists to authenticated;

drop policy if exists "specialists read verified or own staff" on public.hospital_specialists;
create policy "specialists read verified or own staff" on public.hospital_specialists
  for select to authenticated
  using (
    public.ls_is_admin(auth.uid())
    or exists (
      select 1 from public.hospitals h
       where h.id = hospital_specialists.hospital_id
         and h.verification_status = 'verified'
    )
    or exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = hospital_specialists.hospital_id
         and hs.is_active
    )
  );

drop policy if exists "specialists insert own staff" on public.hospital_specialists;
create policy "specialists insert own staff" on public.hospital_specialists
  for insert to authenticated
  with check (
    exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = hospital_specialists.hospital_id
         and hs.is_active
         and hs.staff_role in ('hospital_admin', 'emergency_coordinator')
    )
  );

drop policy if exists "specialists update own staff" on public.hospital_specialists;
create policy "specialists update own staff" on public.hospital_specialists
  for update to authenticated
  using (
    exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = hospital_specialists.hospital_id
         and hs.is_active
         and hs.staff_role in ('hospital_admin', 'emergency_coordinator')
    )
  )
  with check (
    exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = hospital_specialists.hospital_id
         and hs.is_active
         and hs.staff_role in ('hospital_admin', 'emergency_coordinator')
    )
  );

drop policy if exists "specialists delete own staff" on public.hospital_specialists;
create policy "specialists delete own staff" on public.hospital_specialists
  for delete to authenticated
  using (
    exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = hospital_specialists.hospital_id
         and hs.is_active
         and hs.staff_role in ('hospital_admin', 'emergency_coordinator')
    )
  );

-- 2. Enable hospital_equipment DELETE for authorized own staff ------------------------------------------
grant delete on public.hospital_equipment to authenticated;

drop policy if exists "hospital equipment delete own staff" on public.hospital_equipment;
create policy "hospital equipment delete own staff" on public.hospital_equipment
  for delete to authenticated
  using (
    exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = hospital_equipment.hospital_id
         and hs.is_active
         and hs.staff_role in ('hospital_admin', 'equipment_manager', 'emergency_coordinator')
    )
  );

-- 3. Verified Public Directory V2 (strictly verified hospitals only) -------------------------------------
create or replace function public.list_hospitals_directory_v2()
returns table (
  id                     uuid,
  name                   text,
  address                text,
  city                   text,
  phone                  text,
  latitude               double precision,
  longitude              double precision,
  operating_hours        text,
  trauma_level           text,
  specialties            text[],
  emergency_available    boolean,
  is_accepting_emergencies boolean,
  is_demo                boolean,
  general_total          integer,
  general_available      integer,
  general_occupied       integer,
  emergency_total        integer,
  emergency_available_beds integer,
  emergency_occupied     integer,
  icu_total              integer,
  icu_available          integer,
  icu_occupied           integer,
  isolation_total        integer,
  isolation_available    integer,
  isolation_occupied     integer,
  pediatric_total        integer,
  pediatric_available    integer,
  pediatric_occupied     integer,
  temporarily_unavailable_beds integer,
  capacity_updated_at    timestamptz,
  is_readiness_confirmed boolean,
  acceptance_status      text,
  doctors_available      integer,
  nurses_available       integer,
  ed_available           boolean,
  icu_ready              boolean,
  oxygen_ready           boolean,
  equipment_ready        boolean,
  temporary_overload     boolean,
  readiness_updated_at   timestamptz,
  equipment_summary      jsonb,
  specialists_summary    jsonb
)
language sql stable security definer
set search_path = ''
as $$
  select
    h.id, h.name, h.address, h.city, h.phone, h.latitude, h.longitude,
    h.operating_hours, h.trauma_level, h.specialties, h.emergency_available,
    h.is_accepting_emergencies, h.is_demo,
    coalesce(c.general_total, 0), coalesce(c.general_available, 0), coalesce(c.general_occupied, 0),
    coalesce(c.emergency_total, 0), coalesce(c.emergency_available, 0), coalesce(c.emergency_occupied, 0),
    coalesce(c.icu_total, 0), coalesce(c.icu_available, 0), coalesce(c.icu_occupied, 0),
    coalesce(c.isolation_total, 0), coalesce(c.isolation_available, 0), coalesce(c.isolation_occupied, 0),
    coalesce(c.pediatric_total, 0), coalesce(c.pediatric_available, 0), coalesce(c.pediatric_occupied, 0),
    coalesce(c.temporarily_unavailable_beds, 0),
    c.updated_at,
    (hr.updated_at is not null and coalesce(hr.acceptance_status, 'unconfirmed') <> 'unconfirmed'),
    coalesce(hr.acceptance_status, 'unconfirmed'),
    coalesce(hr.doctors_available, 0),
    coalesce(hr.nurses_available, 0),
    coalesce(hr.ed_available, false),
    coalesce(hr.icu_ready, false),
    coalesce(hr.oxygen_ready, false),
    coalesce(hr.equipment_ready, false),
    coalesce(hr.temporary_overload, false),
    hr.updated_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', he.id,
        'name', he.name,
        'category', he.category,
        'total_qty', he.total_qty,
        'available_qty', he.available_qty,
        'status', he.status,
        'updated_at', he.updated_at
      ) order by he.name)
      from public.hospital_equipment he
      where he.hospital_id = h.id
        and he.status <> 'out_of_service'
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', hs.id,
        'doctor_name', hs.doctor_name,
        'specialization', hs.specialization,
        'is_present', hs.is_present,
        'availability_date', hs.availability_date,
        'attendance_source', hs.attendance_source,
        'updated_at', hs.updated_at
      ) order by hs.is_present desc, hs.specialization asc, hs.doctor_name asc)
      from public.hospital_specialists hs
      where hs.hospital_id = h.id
    ), '[]'::jsonb)
  from public.hospitals h
  left join public.hospital_capacity c on c.hospital_id = h.id
  left join public.hospital_readiness hr on hr.hospital_id = h.id
  where h.verification_status = 'verified'
  order by h.name;
$$;

revoke all on function public.list_hospitals_directory_v2() from public, anon;
grant execute on function public.list_hospitals_directory_v2() to authenticated;

-- 4. Enable Realtime on hospital_specialists -------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.hospital_specialists;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
