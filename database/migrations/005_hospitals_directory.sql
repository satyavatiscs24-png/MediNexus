-- LifeSaver migration 005: Hospital directory metadata, seeded coordinates, and live capacity figures (Phase 9).
-- Run once in the Supabase dashboard AFTER 001, 002, 003 (and optionally 004): SQL Editor > New query > paste > Run.
-- Safe to re-run: every statement is guarded. Undo with database/rollback/005_hospitals_directory.down.sql.

-- 1. Enrich hospitals table with directory attributes ------------------------------------------------
alter table public.hospitals add column if not exists trauma_level text;
alter table public.hospitals add column if not exists specialties text[] not null default '{}';
alter table public.hospitals add column if not exists emergency_available boolean not null default true;

-- 2. Seed / update demonstration hospitals with coordinates, phones, and specialties -----------------
insert into public.hospitals (name, address, city, phone, latitude, longitude, trauma_level, specialties, emergency_available, is_demo)
values
  (
    'Demo City General Hospital',
    '108 Residency Road, Bengaluru (Demo address, not a real facility)',
    'Bengaluru',
    '+918022210108',
    12.9716,
    77.5946,
    'Level 1 Trauma',
    array['Emergency', 'Trauma', 'Cardiology', 'ICU'],
    true,
    true
  ),
  (
    'Demo Riverside Medical Centre',
    '24 Ulsoor Lake Road, Bengaluru (Demo address, not a real facility)',
    'Bengaluru',
    '+918022210204',
    12.9810,
    77.6120,
    'Level 2 Emergency',
    array['Emergency', 'Neurology', 'ICU', 'Maternity'],
    true,
    true
  ),
  (
    'Demo Lakeview Trauma Hospital',
    '72 Richmond Circle, Bengaluru (Demo address, not a real facility)',
    'Bengaluru',
    '+918022210309',
    12.9565,
    77.6010,
    'Level 1 Trauma',
    array['Trauma', 'Burns', 'Orthopedics', 'ICU'],
    true,
    true
  ),
  (
    'Demo Metro Heart Institute',
    '15 Cubbon Park Cross, Bengaluru (Demo address, not a real facility)',
    'Bengaluru',
    '+918022210412',
    12.9768,
    77.5912,
    '24x7 Cardiac & ER',
    array['Cardiology', 'Emergency', 'ICU'],
    true,
    true
  ),
  (
    'Demo Greenpark Community Hospital',
    '88 Indiranagar 100ft Rd, Bengaluru (Demo address, not a real facility)',
    'Bengaluru',
    '+918022210515',
    12.9784,
    77.6408,
    'Community ER',
    array['Emergency', 'Pediatrics', 'General'],
    true,
    true
  )
on conflict (lower(name)) do update set
  address             = case when public.hospitals.address like 'Demo address %' then excluded.address else public.hospitals.address end,
  city                = coalesce(public.hospitals.city, excluded.city),
  phone               = coalesce(public.hospitals.phone, excluded.phone),
  latitude            = coalesce(public.hospitals.latitude, excluded.latitude),
  longitude           = coalesce(public.hospitals.longitude, excluded.longitude),
  trauma_level        = coalesce(public.hospitals.trauma_level, excluded.trauma_level),
  specialties         = case when array_length(public.hospitals.specialties, 1) is null then excluded.specialties else public.hospitals.specialties end,
  emergency_available = excluded.emergency_available;

-- Ensure capacity rows exist and populate initial manual_demo bed counts ONLY when still uninitialized (updated_at is null).
insert into public.hospital_capacity (hospital_id)
select id from public.hospitals
on conflict do nothing;

update public.hospital_capacity c
   set general_total = v.gt, general_available = v.ga,
       emergency_total = v.et, emergency_available = v.ea,
       icu_total = v.it, icu_available = v.ia,
       trauma_available = v.tr,
       trauma_notes = v.tn
  from (
    values
      ('Demo City General Hospital',       60, 18, 20, 7, 16, 4, true,  'Demo Level 1 trauma bay staffed 24x7'),
      ('Demo Riverside Medical Centre',    45, 14, 15, 5, 12, 3, true,  'Demo emergency + maternity support'),
      ('Demo Lakeview Trauma Hospital',    50, 11, 18, 6, 14, 2, true,  'Demo burns and orthopedic trauma unit'),
      ('Demo Metro Heart Institute',       36,  9, 12, 4, 14, 5, false, 'Demo cardiac ICU unit; general trauma diverted'),
      ('Demo Greenpark Community Hospital',30, 12, 10, 3,  6, 1, false, 'Demo stabilization & community care')
  ) as v(name, gt, ga, et, ea, it, ia, tr, tn)
  join public.hospitals h on lower(h.name) = lower(v.name)
 where c.hospital_id = h.id
   and c.updated_at is null;

-- 3. RPCs for joined hospital + capacity directory queries ----------------------------------------
create or replace function public.list_hospitals_directory()
returns table (
  id                  uuid,
  name                text,
  address             text,
  city                text,
  phone               text,
  latitude            double precision,
  longitude           double precision,
  trauma_level        text,
  specialties         text[],
  emergency_available boolean,
  is_demo             boolean,
  general_total       integer,
  general_available   integer,
  emergency_total     integer,
  emergency_available_beds integer,
  icu_total           integer,
  icu_available       integer,
  trauma_available    boolean,
  trauma_notes        text,
  data_source         text,
  updated_at          timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select h.id, h.name, h.address, h.city, h.phone, h.latitude, h.longitude,
         h.trauma_level, h.specialties, h.emergency_available, h.is_demo,
         coalesce(c.general_total, 0), coalesce(c.general_available, 0),
         coalesce(c.emergency_total, 0), coalesce(c.emergency_available, 0),
         coalesce(c.icu_total, 0), coalesce(c.icu_available, 0),
         coalesce(c.trauma_available, false), c.trauma_notes,
         coalesce(c.data_source, 'manual_demo'), c.updated_at
    from public.hospitals h
    left join public.hospital_capacity c on c.hospital_id = h.id
   order by h.name;
$$;

revoke all on function public.list_hospitals_directory() from public, anon;
grant execute on function public.list_hospitals_directory() to authenticated;
