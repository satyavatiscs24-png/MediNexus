-- LifeSaver migration 007: 4-application coordination, hospital equipment/readiness, multi-staff roles,
-- AI verification workflow, pre-trip hospital attachment, driver checks, reviews, audit logs, and least-privilege RLS.
-- ADDITIVE ONLY: Requires 001-006 applied first. Does NOT modify 001-006 files.
-- Undo cleanly with: database/rollback/007_multi_app_coordination.down.sql

-- 1. Strict Least-Privilege Role Helpers ----------------------------------------------------------------
-- Explicit separation: dispatchers NEVER inherit admin permissions.
create or replace function public.ls_is_admin(p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role = 'admin');
$$;

create or replace function public.ls_is_dispatcher(p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role = 'dispatcher');
$$;

-- 2. Extend Existing Tables Safely (Least-Privilege & Pending Verification Defaults) -------------------
alter table public.drivers add column if not exists licence_expiry date;
alter table public.drivers add column if not exists fitness_cert_expiry date;
alter table public.drivers add column if not exists insurance_expiry date;
-- New drivers default strictly to 'pending' until verified.
alter table public.drivers add column if not exists verification_status text not null default 'pending'
  check (verification_status in ('pending', 'verified', 'needs_review', 'failed', 'suspended'));
alter table public.drivers add column if not exists is_suspended boolean not null default false;
alter table public.drivers add column if not exists suspended_reason text;

-- Preserve prior verified status ONLY when supported by an approved driver role and approved application record from 003.
update public.drivers d
   set verification_status = 'verified'
 where d.verification_status = 'pending'
   and d.approved_at is not null
   and exists (select 1 from public.user_roles ur where ur.user_id = d.user_id and ur.role = 'driver')
   and exists (select 1 from public.role_applications ra where ra.user_id = d.user_id and ra.requested_role = 'driver' and ra.status = 'approved');

alter table public.hospitals add column if not exists registration_number text;
-- New hospitals default strictly to 'pending' and NOT accepting emergencies until verified & readiness confirmed.
alter table public.hospitals add column if not exists verification_status text not null default 'pending'
  check (verification_status in ('pending', 'verified', 'needs_review', 'failed', 'suspended'));
alter table public.hospitals add column if not exists operating_hours text default '24x7';
alter table public.hospitals add column if not exists departments text[] not null default '{}';
alter table public.hospitals add column if not exists receiving_capacity integer not null default 0 check (receiving_capacity >= 0);
alter table public.hospitals add column if not exists is_accepting_emergencies boolean not null default false;
alter table public.hospitals add column if not exists availability_updated_by uuid references public.users (id) on delete set null;
alter table public.hospitals add column if not exists availability_updated_at timestamptz;
alter table public.hospitals add column if not exists availability_reason text check (availability_reason is null or char_length(availability_reason) <= 300);

-- Explicitly identified seeded demo hospitals ONLY may retain demo verified acceptance state.
update public.hospitals h
   set verification_status = 'verified',
       is_accepting_emergencies = coalesce(h.emergency_available, true),
       receiving_capacity = case when h.receiving_capacity = 0 then 4 else h.receiving_capacity end
 where h.is_demo = true
   and h.verification_status = 'pending';

alter table public.hospital_staff add column if not exists staff_role text not null default 'emergency_coordinator'
  check (staff_role in ('hospital_admin', 'emergency_coordinator', 'bed_manager', 'equipment_manager'));
alter table public.hospital_staff add column if not exists is_active boolean not null default true;
alter table public.hospital_staff add column if not exists can_manage_availability boolean not null default false;

alter table public.hospital_capacity add column if not exists general_occupied integer not null default 0 check (general_occupied >= 0);
alter table public.hospital_capacity add column if not exists emergency_occupied integer not null default 0 check (emergency_occupied >= 0);
alter table public.hospital_capacity add column if not exists icu_occupied integer not null default 0 check (icu_occupied >= 0);
alter table public.hospital_capacity add column if not exists isolation_total integer not null default 0 check (isolation_total >= 0);
alter table public.hospital_capacity add column if not exists isolation_available integer not null default 0 check (isolation_available >= 0);
alter table public.hospital_capacity add column if not exists isolation_occupied integer not null default 0 check (isolation_occupied >= 0);
alter table public.hospital_capacity add column if not exists pediatric_total integer not null default 0 check (pediatric_total >= 0);
alter table public.hospital_capacity add column if not exists pediatric_available integer not null default 0 check (pediatric_available >= 0);
alter table public.hospital_capacity add column if not exists pediatric_occupied integer not null default 0 check (pediatric_occupied >= 0);
alter table public.hospital_capacity add column if not exists temporarily_unavailable_beds integer not null default 0 check (temporarily_unavailable_beds >= 0);
alter table public.hospital_capacity add column if not exists updated_by_name text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'hospital_capacity_isolation_bounds') then
    alter table public.hospital_capacity add constraint hospital_capacity_isolation_bounds
      check (isolation_available + isolation_occupied <= isolation_total);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hospital_capacity_pediatric_bounds') then
    alter table public.hospital_capacity add constraint hospital_capacity_pediatric_bounds
      check (pediatric_available + pediatric_occupied <= pediatric_total);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hospital_capacity_core_occupied_bounds') then
    alter table public.hospital_capacity add constraint hospital_capacity_core_occupied_bounds
      check (
        general_available + general_occupied <= general_total
        and emergency_available + emergency_occupied <= emergency_total
        and icu_available + icu_occupied <= icu_total
      );
  end if;
end $$;

alter table public.trips add column if not exists handoff_completed_at timestamptz;
alter table public.trips add column if not exists cancelled_by uuid references public.users (id) on delete set null;
alter table public.trips add column if not exists cancellation_reason text check (cancellation_reason is null or char_length(cancellation_reason) <= 300);
alter table public.trips add column if not exists reassignment_requested boolean not null default false;
alter table public.trips add column if not exists offer_expires_at timestamptz;
alter table public.trips add column if not exists confirmed_hospital_at timestamptz;

-- 3. Ambulances, Pre-Shift Equipment Checklists & Vehicle Issues ------------------------------------------
-- is_demo defaults strictly to FALSE; demo vehicles must set is_demo = true explicitly.
create table if not exists public.ambulances (
  id                   uuid primary key default gen_random_uuid(),
  driver_id            uuid unique references public.drivers (user_id) on delete cascade,
  registration         text not null,
  ambulance_type       public.ambulance_type not null,
  vehicle_model        text,
  fitness_expiry       date,
  insurance_expiry     date,
  verification_status  text not null default 'pending'
                         check (verification_status in ('pending', 'verified', 'needs_review', 'failed', 'suspended')),
  is_demo              boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index if not exists ambulances_reg_uidx on public.ambulances (upper(registration));
drop trigger if exists ambulances_set_updated_at on public.ambulances;
create trigger ambulances_set_updated_at before update on public.ambulances
  for each row execute function public.set_updated_at();

create table if not exists public.ambulance_equipment_checks (
  id                  uuid primary key default gen_random_uuid(),
  ambulance_id        uuid references public.ambulances (id) on delete cascade,
  driver_id           uuid not null references public.drivers (user_id) on delete cascade,
  oxygen_ready        boolean not null default true,
  defibrillator_ready boolean not null default false,
  stretcher_ready     boolean not null default true,
  first_aid_ready     boolean not null default true,
  suction_ready       boolean not null default false,
  monitor_ready       boolean not null default false,
  notes               text check (notes is null or char_length(notes) <= 300),
  checked_at          timestamptz not null default now()
);
create index if not exists amb_equip_driver_idx on public.ambulance_equipment_checks (driver_id, checked_at desc);

create table if not exists public.vehicle_issue_reports (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null references public.drivers (user_id) on delete cascade,
  ambulance_id uuid references public.ambulances (id) on delete set null,
  category     text not null check (category in ('engine', 'tires', 'oxygen_system', 'electrical', 'medical_gear', 'other')),
  severity     text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  description  text not null check (char_length(trim(description)) between 5 and 500),
  status       text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists vehicle_issues_driver_idx on public.vehicle_issue_reports (driver_id, created_at desc);
drop trigger if exists vehicle_issues_set_updated_at on public.vehicle_issue_reports;
create trigger vehicle_issues_set_updated_at before update on public.vehicle_issue_reports
  for each row execute function public.set_updated_at();

-- 4. Hospital Equipment, Maintenance Records & Emergency Readiness ---------------------------------------
create table if not exists public.hospital_equipment (
  id                  uuid primary key default gen_random_uuid(),
  hospital_id         uuid not null references public.hospitals (id) on delete cascade,
  name                text not null check (char_length(trim(name)) between 2 and 100),
  category            text not null check (category in ('ventilator', 'oxygen', 'cardiac_monitor', 'defibrillator', 'stretcher', 'wheelchair', 'emergency_kit', 'other')),
  total_qty           integer not null default 0 check (total_qty >= 0),
  available_qty       integer not null default 0 check (available_qty >= 0),
  in_use_qty          integer not null default 0 check (in_use_qty >= 0),
  out_of_service_qty  integer not null default 0 check (out_of_service_qty >= 0),
  status              text not null default 'available' check (status in ('available', 'in_use', 'under_maintenance', 'out_of_service')),
  verification_status text not null default 'pending'
                        check (verification_status in ('pending', 'verified', 'needs_review', 'failed', 'suspended')),
  verified_by         uuid references public.users (id) on delete set null,
  verified_at         timestamptz,
  updated_by          uuid references public.users (id) on delete set null,
  updated_by_name     text,
  updated_at          timestamptz not null default now(),
  check (available_qty + in_use_qty + out_of_service_qty <= total_qty)
);
create unique index if not exists hosp_equip_name_uidx on public.hospital_equipment (hospital_id, lower(name));
drop trigger if exists hospital_equipment_set_updated_at on public.hospital_equipment;
create trigger hospital_equipment_set_updated_at before update on public.hospital_equipment
  for each row execute function public.set_updated_at();

create table if not exists public.equipment_maintenance_records (
  id            uuid primary key default gen_random_uuid(),
  equipment_id  uuid not null references public.hospital_equipment (id) on delete cascade,
  hospital_id   uuid not null references public.hospitals (id) on delete cascade,
  action        text not null check (action in ('inspection', 'repair', 'calibration', 'restocked', 'marked_out_of_service')),
  notes         text check (notes is null or char_length(notes) <= 300),
  performed_by  uuid references public.users (id) on delete set null,
  performed_at  timestamptz not null default now()
);
create index if not exists equip_maint_hosp_idx on public.equipment_maintenance_records (hospital_id, performed_at desc);

-- New hospitals remain UNCONFIRMED until authorized hospital staff confirm readiness.
create table if not exists public.hospital_readiness (
  hospital_id        uuid primary key references public.hospitals (id) on delete cascade,
  ed_available       boolean not null default false,
  doctors_available  integer not null default 0 check (doctors_available >= 0),
  nurses_available   integer not null default 0 check (nurses_available >= 0),
  icu_ready          boolean not null default false,
  oxygen_ready       boolean not null default false,
  equipment_ready    boolean not null default false,
  temporary_overload boolean not null default false,
  acceptance_status  text not null default 'unconfirmed'
                       check (acceptance_status in ('unconfirmed', 'accepting', 'limited', 'diverting')),
  notes              text check (notes is null or char_length(notes) <= 300),
  updated_by         uuid references public.users (id) on delete set null,
  updated_at         timestamptz -- NULL until authorized staff confirm readiness
);
drop trigger if exists hospital_readiness_set_updated_at on public.hospital_readiness;
create trigger hospital_readiness_set_updated_at before update on public.hospital_readiness
  for each row execute function public.set_updated_at();

create or replace function public.ls_hospital_readiness_row()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.hospital_readiness (hospital_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists hospitals_readiness_row on public.hospitals;
create trigger hospitals_readiness_row after insert on public.hospitals
  for each row execute function public.ls_hospital_readiness_row();

insert into public.hospital_readiness (hospital_id)
select id from public.hospitals
on conflict do nothing;

-- ONLY explicitly identified demo hospitals (is_demo = true) receive demonstration readiness & equipment data.
update public.hospital_readiness hr
   set ed_available = true,
       doctors_available = 2,
       nurses_available = 4,
       icu_ready = true,
       oxygen_ready = true,
       equipment_ready = true,
       temporary_overload = false,
       acceptance_status = 'accepting',
       notes = 'Demonstration readiness record (is_demo hospital)',
       updated_at = now()
  from public.hospitals h
 where hr.hospital_id = h.id
   and h.is_demo = true
   and hr.updated_at is null;

insert into public.hospital_equipment (hospital_id, name, category, total_qty, available_qty, in_use_qty, out_of_service_qty, status, verification_status, verified_at, updated_by_name)
select h.id, e.name, e.cat, e.tot, e.avail, e.in_use, 0, 'available', 'verified', now(), 'Demo Seed'
from public.hospitals h
cross join (
  values
    ('Ventilators', 'ventilator', 6, 4, 2),
    ('Oxygen Cylinders', 'oxygen', 24, 18, 6),
    ('Cardiac Monitors', 'cardiac_monitor', 10, 7, 3),
    ('Defibrillators', 'defibrillator', 4, 3, 1),
    ('Emergency Stretchers', 'stretcher', 12, 9, 3)
) as e(name, cat, tot, avail, in_use)
where h.is_demo = true
on conflict do nothing;

-- 5. Multi-Hospital Request Responses (Single Confirmed Receiving Hospital Lock) -------------------------
create table if not exists public.hospital_responses (
  id                    uuid primary key default gen_random_uuid(),
  request_id            uuid not null references public.emergency_requests (id) on delete cascade,
  hospital_id           uuid not null references public.hospitals (id) on delete cascade,
  status                text not null default 'notified' check (status in ('notified', 'reviewing', 'accepted', 'declined', 'redirected', 'expired')),
  is_selected           boolean not null default false,
  suggested_hospital_id uuid references public.hospitals (id) on delete set null,
  decline_reason        text check (decline_reason is null or char_length(decline_reason) <= 300),
  responded_by          uuid references public.users (id) on delete set null,
  responded_at          timestamptz,
  created_at            timestamptz not null default now()
);
create unique index if not exists hosp_resp_req_hosp_uidx on public.hospital_responses (request_id, hospital_id);
create unique index if not exists hosp_resp_one_selected_uidx on public.hospital_responses (request_id) where is_selected = true;

-- 6. AI Verification Records, Reviews & Audit Logs -------------------------------------------------------
create table if not exists public.verification_records (
  id                uuid primary key default gen_random_uuid(),
  subject_type      text not null check (subject_type in ('hospital', 'driver', 'ambulance', 'equipment')),
  subject_id        uuid,
  application_id    uuid not null references public.role_applications (id) on delete cascade,
  submitted_by      uuid not null default auth.uid() references public.users (id) on delete cascade,
  extracted_data    jsonb not null default '{}'::jsonb,
  checks            jsonb not null default '[]'::jsonb,
  ai_confidence     numeric(5,2) check (ai_confidence is null or (ai_confidence >= 0 and ai_confidence <= 100)),
  outcome           text not null default 'needs_review' check (outcome in ('verified', 'needs_review', 'failed')),
  reviewer_decision text check (reviewer_decision is null or reviewer_decision in ('approved', 'rejected', 'appeal_requested')),
  reviewer_note     text check (reviewer_note is null or char_length(reviewer_note) <= 500),
  appeal_note       text check (appeal_note is null or char_length(appeal_note) <= 500),
  reviewed_by       uuid references public.users (id) on delete set null,
  reviewed_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists verif_outcome_idx on public.verification_records (outcome, created_at desc);
create index if not exists verif_submitter_idx on public.verification_records (submitted_by, created_at desc);
drop index if exists public.verif_one_pending_per_app_subj_uidx;
create unique index if not exists verif_one_pending_per_app_subj_uidx
  on public.verification_records (
    application_id,
    subject_type,
    coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where outcome = 'needs_review';
drop trigger if exists verification_records_updated_at on public.verification_records;
create trigger verification_records_updated_at before update on public.verification_records
  for each row execute function public.set_updated_at();

create table if not exists public.reviews (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.emergency_requests (id) on delete cascade,
  reviewer_id  uuid not null default auth.uid() references public.users (id) on delete cascade,
  target_type  text not null check (target_type in ('driver', 'hospital')),
  target_id    uuid not null,
  rating       smallint not null check (rating between 1 and 5),
  comment      text check (comment is null or char_length(comment) <= 500),
  is_complaint boolean not null default false,
  status       text not null default 'open' check (status in ('open', 'reviewed', 'resolved')),
  admin_note   text check (admin_note is null or char_length(admin_note) <= 300),
  created_at   timestamptz not null default now()
);
create unique index if not exists reviews_one_per_target_uidx on public.reviews (request_id, reviewer_id, target_type);

create table if not exists public.audit_logs (
  id            bigint generated always as identity primary key,
  actor_id      uuid references public.users (id) on delete set null,
  actor_role    text not null,
  action        text not null,
  resource_type text not null,
  resource_id   text,
  details       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);

-- 7. Automatic Pre-Trip Hospital Attachment & Audit Triggers ---------------------------------------------
-- Runs BEFORE `trips_guard` alphabetically (`trips_00_...` < `trips_guard`).
-- If a hospital already confirmed capacity BEFORE a driver accepts the request, the confirmed
-- hospital is automatically attached to the newly created trip row.
create or replace function public.ls_attach_confirmed_hospital()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_hr record;
begin
  if new.hospital_id is null and new.status not in ('rejected', 'cancelled') then
    select hr.hospital_id, hr.responded_by, hr.responded_at
      into v_hr
      from public.hospital_responses hr
     where hr.request_id = new.request_id
       and hr.is_selected = true
     limit 1;
    if found then
      new.hospital_id := v_hr.hospital_id;
      new.admission_status := 'acknowledged'::public.admission_status;
      new.hospital_notified_at := coalesce(new.hospital_notified_at, v_hr.responded_at, now());
      new.hospital_ack_at := coalesce(new.hospital_ack_at, v_hr.responded_at, now());
      new.hospital_ack_by := v_hr.responded_by;
      new.confirmed_hospital_at := coalesce(v_hr.responded_at, now());
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trips_00_attach_confirmed_hospital on public.trips;
create trigger trips_00_attach_confirmed_hospital before insert on public.trips
  for each row execute function public.ls_attach_confirmed_hospital();

-- Automatically notifies the pre-selected hospital & logs an audit entry when a trip gets auto-attached on insert
create or replace function public.ls_notify_attached_hospital_on_trip()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare r public.emergency_requests; d public.drivers;
begin
  if new.hospital_id is not null and new.confirmed_hospital_at is not null then
    select * into r from public.emergency_requests where id = new.request_id;
    select * into d from public.drivers where user_id = new.driver_id;
    perform public.ls_notify_hospital(new.hospital_id, 'incoming_patient', 'Ambulance assigned to confirmed request',
      format('%s · Ambulance %s (%s) is en route for %s.', public.ls_label(r.emergency_type::text), d.ambulance_registration, d.ambulance_type, r.reference),
      new.request_id, new.id);
    perform public.ls_notify(new.driver_id, 'hospital_acknowledged', 'Pre-confirmed hospital attached',
      format('Receiving hospital already confirmed readiness for %s.', r.reference), new.request_id, new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists trips_after_attach_notify on public.trips;
create trigger trips_after_attach_notify after insert on public.trips
  for each row execute function public.ls_notify_attached_hospital_on_trip();

-- Automatically notifies eligible hospitals AFTER inserting hospital_responses (status='notified') rows
-- Ensures every notified hospital has an authorized hospital_responses row before alerts are delivered.
create or replace function public.ls_notify_eligible_hospitals_on_request()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  h record;
begin
  if new.status in ('completed', 'cancelled') then
    return null;
  end if;

  for h in
    select hosp.id, hosp.name
      from public.hospitals hosp
      join public.hospital_readiness hr on hr.hospital_id = hosp.id
      join public.hospital_capacity hc on hc.hospital_id = hosp.id
     where hosp.verification_status = 'verified'
       and hosp.is_accepting_emergencies = true
       and hr.updated_at is not null
       and hr.acceptance_status in ('accepting', 'limited')
       and hr.ed_available = true
       and hr.temporary_overload = false
       and hr.doctors_available >= 1
       and hc.updated_at is not null
       and (coalesce(hc.general_available, 0) + coalesce(hc.emergency_available, 0) + coalesce(hc.icu_available, 0)) >= 1
  loop
    insert into public.hospital_responses (request_id, hospital_id, status)
    values (new.id, h.id, 'notified')
    on conflict (request_id, hospital_id) do nothing;

    perform public.ls_notify_hospital(
      h.id,
      'incoming_request',
      'New emergency alert',
      format('%s · %s priority · %s. Review and confirm capacity.', public.ls_label(new.emergency_type::text), new.priority, new.reference),
      new.id,
      null
    );
  end loop;
  return null;
end;
$$;
drop trigger if exists emergency_requests_notify_hospitals on public.emergency_requests;
create trigger emergency_requests_notify_hospitals after insert on public.emergency_requests
  for each row execute function public.ls_notify_eligible_hospitals_on_request();

-- Ensure any trip explicitly assigned/redirected to a hospital creates its 'notified' hospital_responses row first
create or replace function public.ls_ensure_trip_hospital_response()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.hospital_id is not null and new.status not in ('rejected', 'cancelled') then
    insert into public.hospital_responses (request_id, hospital_id, status)
    values (new.request_id, new.hospital_id, 'notified')
    on conflict (request_id, hospital_id) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists trips_01_ensure_hospital_response on public.trips;
create trigger trips_01_ensure_hospital_response before insert or update of hospital_id on public.trips
  for each row execute function public.ls_ensure_trip_hospital_response();

-- Audit role_application approval/rejection reviews performed via 003's review_role_application()
create or replace function public.ls_audit_role_application_review()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
    values (
      new.reviewed_by,
      case when new.reviewed_by is null then 'sql_owner' else 'admin' end,
      case when new.status = 'approved' then 'role_application_approved' else 'role_application_rejected' end,
      'role_application',
      new.id::text,
      jsonb_build_object(
        'applicant_id', new.user_id,
        'requested_role', new.requested_role,
        'hospital_id', new.hospital_id,
        'review_note', new.review_note
      )
    );
  end if;
  return null;
end;
$$;
drop trigger if exists role_applications_audit_review on public.role_applications;
create trigger role_applications_audit_review after update on public.role_applications
  for each row execute function public.ls_audit_role_application_review();

-- 8. Security-Definer RPCs -------------------------------------------------------------------------------
-- 8a. Safe public hospital availability summary (hides detailed qty, maintenance notes & staff names)
create or replace function public.list_hospital_public_availability(p_hospital uuid default null)
returns table (
  hospital_id uuid,
  is_readiness_confirmed boolean,
  acceptance_status text,
  ed_available boolean,
  icu_ready boolean,
  oxygen_ready boolean,
  equipment_ready boolean,
  temporary_overload boolean,
  readiness_updated_at timestamptz,
  available_equipment_categories text[]
)
language sql stable security definer
set search_path = ''
as $$
  select h.id,
         (hr.updated_at is not null and hr.acceptance_status <> 'unconfirmed'),
         coalesce(hr.acceptance_status, 'unconfirmed'),
         coalesce(hr.ed_available, false),
         coalesce(hr.icu_ready, false),
         coalesce(hr.oxygen_ready, false),
         coalesce(hr.equipment_ready, false),
         coalesce(hr.temporary_overload, false),
         hr.updated_at,
         coalesce(
           (select array_agg(distinct he.category order by he.category)
              from public.hospital_equipment he
             where he.hospital_id = h.id
               and he.status = 'available'
               and he.available_qty > 0
               and he.verification_status = 'verified'),
           array[]::text[]
         )
    from public.hospitals h
    left join public.hospital_readiness hr on hr.hospital_id = h.id
   where h.verification_status = 'verified'
     and (p_hospital is null or h.id = p_hospital);
$$;

-- 8b. Strict Applicant Verification Submission
-- Requires a valid application owned by auth.uid() whose requested_role and target subject match!
create or replace function public.submit_verification_application(
  p_subject_type text,
  p_subject_id uuid,
  p_application_id uuid,
  p_extracted_data jsonb default '{}'::jsonb
)
returns public.verification_records
language plpgsql security definer
set search_path = ''
as $$
declare
  ra public.role_applications;
  rec public.verification_records;
  v_resolved_subject uuid;
begin
  if auth.uid() is null then raise exception 'ls_unauthorized' using errcode = 'P0001'; end if;
  if p_application_id is null or p_subject_type not in ('hospital', 'driver', 'ambulance', 'equipment') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;

  select * into ra from public.role_applications where id = p_application_id;
  if not found or ra.user_id <> auth.uid() then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;
  if ra.status = 'rejected' then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  -- Strictly verify subject_type and subject_id match the applicant's own role_application!
  if p_subject_type = 'driver' then
    if ra.requested_role <> 'driver' then raise exception 'ls_forbidden' using errcode = 'P0001'; end if;
    if p_subject_id is not null and p_subject_id <> auth.uid() then raise exception 'ls_forbidden' using errcode = 'P0001'; end if;
    v_resolved_subject := auth.uid();
  elsif p_subject_type = 'ambulance' then
    if ra.requested_role <> 'driver' then raise exception 'ls_forbidden' using errcode = 'P0001'; end if;
    if p_subject_id is not null then
      if not exists (select 1 from public.ambulances a where a.id = p_subject_id and a.driver_id = auth.uid()) then
        raise exception 'ls_forbidden' using errcode = 'P0001';
      end if;
    end if;
    v_resolved_subject := p_subject_id;
  elsif p_subject_type = 'hospital' then
    if ra.requested_role <> 'hospital_staff' or ra.hospital_id is null then
      raise exception 'ls_forbidden' using errcode = 'P0001';
    end if;
    if p_subject_id is not null and p_subject_id <> ra.hospital_id then
      raise exception 'ls_forbidden' using errcode = 'P0001';
    end if;
    v_resolved_subject := ra.hospital_id;
  elsif p_subject_type = 'equipment' then
    if ra.requested_role <> 'hospital_staff' or ra.hospital_id is null then
      raise exception 'ls_forbidden' using errcode = 'P0001';
    end if;
    if p_subject_id is null then
      raise exception 'ls_invalid' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.hospital_equipment he
       where he.id = p_subject_id
         and he.hospital_id = ra.hospital_id
    ) then
      raise exception 'ls_forbidden' using errcode = 'P0001';
    end if;
    v_resolved_subject := p_subject_id;
  end if;

  insert into public.verification_records (
    subject_type, subject_id, application_id, submitted_by, extracted_data,
    checks, ai_confidence, outcome, reviewer_decision, reviewed_by, reviewed_at
  )
  values (
    p_subject_type, v_resolved_subject, p_application_id, auth.uid(), coalesce(p_extracted_data, '{}'::jsonb),
    '[]'::jsonb, null, 'needs_review', null, null, null
  )
  returning * into rec;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (auth.uid(), 'applicant', 'verification_submitted', 'verification_record', rec.id::text,
          jsonb_build_object('subject_type', p_subject_type, 'subject_id', v_resolved_subject, 'application_id', p_application_id));
  return rec;
exception when unique_violation then
  raise exception 'ls_conflict' using errcode = 'P0001';
end;
$$;

-- 8c. Applicant appeal for a failed verification (moves back to human review only; never verifies)
create or replace function public.applicant_appeal_verification(p_record uuid, p_appeal_note text)
returns public.verification_records
language plpgsql security definer
set search_path = ''
as $$
declare rec public.verification_records;
begin
  if auth.uid() is null then raise exception 'ls_unauthorized' using errcode = 'P0001'; end if;
  select * into rec from public.verification_records where id = p_record for update;
  if not found or rec.submitted_by <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if rec.outcome <> 'failed' then raise exception 'ls_conflict' using errcode = 'P0001'; end if;
  if char_length(trim(coalesce(p_appeal_note, ''))) < 5 then raise exception 'ls_invalid' using errcode = 'P0001'; end if;

  update public.verification_records
     set outcome = 'needs_review',
         reviewer_decision = 'appeal_requested',
         appeal_note = left(trim(p_appeal_note), 500)
   where id = rec.id returning * into rec;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (auth.uid(), 'applicant', 'verification_appealed', 'verification_record', rec.id::text,
          jsonb_build_object('appeal_note', rec.appeal_note));
  return rec;
end;
$$;

-- 8d. Strict Hospital Emergency Response
-- Requires an existing hospital_responses row in ('notified', 'reviewing'), locks that row FOR UPDATE,
-- verifies hospital verification, accepting status, confirmed readiness, staff role, and capacity/equipment.
create or replace function public.hospital_respond_emergency(
  p_request uuid,
  p_accept boolean,
  p_reason text default null,
  p_suggested_hospital uuid default null
)
returns public.hospital_responses
language plpgsql security definer
set search_path = ''
as $$
declare
  hs public.hospital_staff;
  h public.hospitals;
  hr_state public.hospital_readiness;
  hc public.hospital_capacity;
  r public.emergency_requests;
  resp public.hospital_responses;
  t public.trips;
  v_trip_id uuid := null;
  v_total_open_beds integer := 0;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid() and is_active;
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;

  -- Only authorized Hospital Admin or Emergency Coordinator can accept/decline incoming emergencies!
  if hs.staff_role not in ('hospital_admin', 'emergency_coordinator') then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status in ('completed', 'cancelled') then raise exception 'ls_conflict' using errcode = 'P0001'; end if;

  -- Lock the hospital's own notification/response row and reject un-notified hospitals or non-pending states
  select * into resp
    from public.hospital_responses
   where request_id = p_request
     and hospital_id = hs.hospital_id
   for update;
  if not found then
    raise exception 'ls_hospital_not_notified' using errcode = 'P0001';
  end if;
  if resp.status not in ('notified', 'reviewing') then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  if p_accept then
    select * into h from public.hospitals where id = hs.hospital_id for share;
    if not found or h.verification_status <> 'verified' then
      raise exception 'ls_hospital_not_verified' using errcode = 'P0001';
    end if;
    if not h.is_accepting_emergencies then
      raise exception 'ls_hospital_not_accepting' using errcode = 'P0001';
    end if;

    select * into hr_state from public.hospital_readiness where hospital_id = hs.hospital_id for share;
    if not found
       or hr_state.updated_at is null
       or hr_state.acceptance_status not in ('accepting', 'limited')
       or not hr_state.ed_available
       or hr_state.temporary_overload
       or hr_state.doctors_available < 1 then
      raise exception 'ls_hospital_not_ready' using errcode = 'P0001';
    end if;

    select * into hc from public.hospital_capacity where hospital_id = hs.hospital_id for update;
    if not found or hc.updated_at is null then
      raise exception 'ls_insufficient_capacity' using errcode = 'P0001';
    end if;

    v_total_open_beds := coalesce(hc.emergency_available, 0) + coalesce(hc.icu_available, 0) + coalesce(hc.general_available, 0);
    if v_total_open_beds < 1 then
      raise exception 'ls_insufficient_capacity' using errcode = 'P0001';
    end if;

    -- Critical / cardiac / trauma checks require ER/ICU beds and confirmed equipment readiness
    if r.priority = 'critical' or r.emergency_type = 'heart_breathing' then
      if (coalesce(hc.emergency_available, 0) + coalesce(hc.icu_available, 0)) < 1
         or not hr_state.oxygen_ready
         or not hr_state.equipment_ready then
        raise exception 'ls_insufficient_capacity' using errcode = 'P0001';
      end if;
    end if;

    if exists (select 1 from public.hospital_responses where request_id = p_request and is_selected and hospital_id <> hs.hospital_id) then
      raise exception 'ls_hospital_already_selected' using errcode = 'P0001';
    end if;

    update public.hospital_responses
       set status = 'accepted',
           is_selected = true,
           decline_reason = null,
           suggested_hospital_id = null,
           responded_by = auth.uid(),
           responded_at = now()
     where id = resp.id
     returning * into resp;

    select * into t from public.trips where request_id = p_request and status not in ('rejected', 'cancelled') for update;
    if found then
      v_trip_id := t.id;
      if t.hospital_id is null then
        update public.trips
           set hospital_id = hs.hospital_id,
               admission_status = 'acknowledged'::public.admission_status,
               hospital_notified_at = coalesce(hospital_notified_at, now()),
               hospital_ack_at = now(),
               hospital_ack_by = auth.uid(),
               confirmed_hospital_at = now()
         where id = t.id;
        perform public.ls_notify(t.driver_id, 'hospital_acknowledged', 'Receiving hospital confirmed',
          format('%s confirmed capacity for %s.', h.name, r.reference), r.id, v_trip_id);
      end if;
    end if;
    perform public.ls_notify(r.user_id, 'hospital_acknowledged', 'Hospital preparing',
      format('%s confirmed emergency readiness for %s.', h.name, r.reference), r.id, v_trip_id);
  else
    update public.hospital_responses
       set status = case when p_suggested_hospital is not null then 'redirected' else 'declined' end,
           is_selected = false,
           suggested_hospital_id = p_suggested_hospital,
           decline_reason = nullif(left(trim(coalesce(p_reason, '')), 300), ''),
           responded_by = auth.uid(),
           responded_at = now()
     where id = resp.id
     returning * into resp;
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (auth.uid(), 'hospital_staff', case when p_accept then 'hospital_accepted_request' else 'hospital_declined_request' end,
          'emergency_request', p_request::text,
          jsonb_build_object('hospital_id', hs.hospital_id, 'staff_role', hs.staff_role, 'suggested', p_suggested_hospital));
  return resp;
exception when unique_violation then
  raise exception 'ls_hospital_already_selected' using errcode = 'P0001';
end;
$$;

-- 8d2. Secure Hospital Emergency Availability Toggle (No direct UPDATE grant on hospitals)
-- Hospital Admin may enable/disable; Emergency Coordinator ONLY when can_manage_availability = true.
-- Enabling requires verified hospital + confirmed readiness; disabling is always allowed for authorized staff.
create or replace function public.hospital_set_emergency_acceptance(p_accepting boolean, p_reason text default null)
returns public.hospitals
language plpgsql security definer
set search_path = ''
as $$
declare
  hs public.hospital_staff;
  h public.hospitals;
  hr_state public.hospital_readiness;
  v_prev boolean;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid() and is_active;
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;

  if hs.staff_role <> 'hospital_admin'
     and not (hs.staff_role = 'emergency_coordinator' and hs.can_manage_availability) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into h from public.hospitals where id = hs.hospital_id for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;

  if p_accepting then
    if h.verification_status <> 'verified' then
      raise exception 'ls_hospital_not_verified' using errcode = 'P0001';
    end if;
    select * into hr_state from public.hospital_readiness where hospital_id = hs.hospital_id for share;
    if not found
       or hr_state.updated_at is null
       or hr_state.acceptance_status not in ('accepting', 'limited')
       or not hr_state.ed_available
       or hr_state.temporary_overload
       or hr_state.doctors_available < 1 then
      raise exception 'ls_hospital_not_ready' using errcode = 'P0001';
    end if;
  end if;

  v_prev := h.is_accepting_emergencies;
  update public.hospitals
     set is_accepting_emergencies = p_accepting,
         availability_updated_by = auth.uid(),
         availability_updated_at = now(),
         availability_reason = nullif(left(trim(coalesce(p_reason, '')), 300), '')
   where id = h.id
   returning * into h;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    hs.staff_role,
    'hospital_availability_changed',
    'hospital',
    h.id::text,
    jsonb_build_object(
      'previous_accepting', v_prev,
      'new_accepting', p_accepting,
      'staff_role', hs.staff_role,
      'reason', h.availability_reason
    )
  );
  return h;
end;
$$;

-- 8d3. Ops/Dispatcher Hospital Notification (creates hospital_responses row BEFORE alerting hospital staff)
create or replace function public.dispatcher_notify_hospital(p_request uuid, p_hospital uuid)
returns public.hospital_responses
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.emergency_requests;
  h public.hospitals;
  resp public.hospital_responses;
begin
  if auth.uid() is null or not public.ls_is_ops(auth.uid()) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;
  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status in ('completed', 'cancelled') then raise exception 'ls_conflict' using errcode = 'P0001'; end if;

  select * into h from public.hospitals where id = p_hospital;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if h.verification_status <> 'verified' then raise exception 'ls_hospital_not_verified' using errcode = 'P0001'; end if;

  insert into public.hospital_responses (request_id, hospital_id, status)
  values (p_request, p_hospital, 'notified')
  on conflict (request_id, hospital_id) do update
    set status = public.hospital_responses.status
  returning * into resp;

  perform public.ls_notify_hospital(
    h.id,
    'incoming_request',
    'Emergency dispatch alert',
    format('%s · %s priority · %s. Review and confirm capacity.', public.ls_label(r.emergency_type::text), r.priority, r.reference),
    r.id,
    null
  );

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (auth.uid(), case when public.ls_is_admin(auth.uid()) then 'admin' else 'dispatcher' end,
          'hospital_notified_emergency', 'emergency_request', r.id::text,
          jsonb_build_object('hospital_id', h.id));
  return resp;
end;
$$;

-- 8d4. Privacy-redacted Emergency View for Notified/Assigned Hospital Staff (no citizen phone or full address)
create or replace function public.hospital_get_emergency(p_request uuid)
returns table (
  id uuid,
  reference text,
  emergency_type public.emergency_type,
  priority public.emergency_priority,
  request_status public.request_status,
  patient_name text,
  patient_age integer,
  notes text,
  pickup_area text,
  latitude double precision,
  longitude double precision,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
declare hs public.hospital_staff;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid() and is_active;
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;

  if not exists (
    select 1 from public.hospital_responses hr where hr.request_id = p_request and hr.hospital_id = hs.hospital_id
  ) and not exists (
    select 1 from public.trips t where t.request_id = p_request and t.hospital_id = hs.hospital_id
  ) then
    raise exception 'ls_hospital_not_notified' using errcode = 'P0001';
  end if;

  return query
    select r.id, r.reference, r.emergency_type, r.priority, r.status,
           r.patient_name, r.patient_age::integer, r.notes,
           'Area Redacted (Hospital View)'::text, r.latitude, r.longitude, r.created_at, r.updated_at
      from public.emergency_requests r
     where r.id = p_request;
end;
$$;

-- 8e. Post-accept driver cancellation -> logs reason and re-opens request for automatic re-dispatch
create or replace function public.driver_cancel_trip_reassign(p_trip uuid, p_reason text)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare t public.trips; r public.emergency_requests;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if t.status not in ('accepted', 'en_route_pickup', 'arrived_pickup') then
    raise exception 'ls_bad_transition' using errcode = 'P0001';
  end if;

  update public.trips
     set status = 'cancelled',
         cancelled_by = auth.uid(),
         cancellation_reason = nullif(left(trim(coalesce(p_reason, 'Driver unavailable')), 300), ''),
         reassignment_requested = true
   where id = t.id returning * into t;

  select * into r from public.emergency_requests where id = t.request_id for update;
  perform public.ls_set_request_status(r.id, 'submitted');
  perform public.ls_notify(r.user_id, 'trip_cancelled', 'Reassigning ambulance',
    format('Your previous unit cancelled (%s). Searching for another nearby ambulance for %s.', t.cancellation_reason, r.reference), r.id, t.id);
  perform public.ls_notify_role('dispatcher', 'reassignment_needed', 'Ambulance reassignment required',
    format('%s cancelled after accept (%s). Search restarted.', r.reference, t.cancellation_reason), r.id, t.id);
  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (auth.uid(), 'driver', 'trip_cancelled_reassign', 'trip', t.id::text, jsonb_build_object('reason', t.cancellation_reason));
  return t;
end;
$$;

-- 8f. Strict Admin-Only Verification Decision + Atomic Target Verification Sync
-- Updates verification_records AND the linked hospital/driver/ambulance verification_status in the SAME transaction.
-- NEVER marks hospital_readiness as confirmed or hospital capacity ready upon hospital verification!
create or replace function public.admin_decide_verification(p_record uuid, p_decision text, p_note text default null)
returns public.verification_records
language plpgsql security definer
set search_path = ''
as $$
declare
  rec public.verification_records;
  v_entity_status text;
  v_old_outcome text;
begin
  if auth.uid() is null or not public.ls_is_admin(auth.uid()) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;
  if p_decision not in ('approved', 'rejected', 'appeal_requested') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;

  select * into rec from public.verification_records where id = p_record for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;

  v_old_outcome := rec.outcome;
  v_entity_status := case p_decision
    when 'approved' then 'verified'
    when 'rejected' then 'failed'
    else 'needs_review'
  end;

  update public.verification_records
     set reviewer_decision = p_decision,
         outcome = v_entity_status,
         reviewer_note = nullif(left(trim(coalesce(p_note, '')), 500), ''),
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where id = rec.id returning * into rec;

  -- Synchronize target entity verification_status atomically inside the same transaction
  if rec.subject_type = 'driver' then
    update public.drivers
       set verification_status = v_entity_status
     where user_id = coalesce(rec.subject_id, rec.submitted_by);
  elsif rec.subject_type = 'ambulance' then
    update public.ambulances
       set verification_status = v_entity_status
     where (rec.subject_id is not null and id = rec.subject_id)
        or (rec.subject_id is null and driver_id = rec.submitted_by);
  elsif rec.subject_type = 'hospital' and rec.subject_id is not null then
    -- Approving a hospital verifies its registration ONLY; hospital_readiness stays untouched ('unconfirmed')
    -- and hospital_equipment verification statuses stay untouched until individually verified.
    update public.hospitals
       set verification_status = v_entity_status
     where id = rec.subject_id;
  elsif rec.subject_type = 'equipment' and rec.subject_id is not null then
    -- Updates ONLY the exact targeted hospital_equipment record atomically.
    update public.hospital_equipment
       set verification_status = v_entity_status,
           verified_by = case when p_decision in ('approved', 'rejected') then auth.uid() else null end,
           verified_at = case when p_decision in ('approved', 'rejected') then now() else null end
     where id = rec.subject_id;
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    'admin',
    'verification_decision',
    'verification_record',
    rec.id::text,
    jsonb_build_object(
      'decision', p_decision,
      'old_outcome', v_old_outcome,
      'new_outcome', v_entity_status,
      'subject_type', rec.subject_type,
      'subject_id', rec.subject_id,
      'note', rec.reviewer_note
    )
  );
  return rec;
end;
$$;

-- 9. Row Level Security & Least-Privilege Grants ---------------------------------------------------------
alter table public.ambulances enable row level security;
alter table public.ambulance_equipment_checks enable row level security;
alter table public.vehicle_issue_reports enable row level security;
alter table public.hospital_equipment enable row level security;
alter table public.equipment_maintenance_records enable row level security;
alter table public.hospital_readiness enable row level security;
alter table public.hospital_responses enable row level security;
alter table public.verification_records enable row level security;
alter table public.reviews enable row level security;
alter table public.audit_logs enable row level security;

revoke all on public.ambulances, public.ambulance_equipment_checks, public.vehicle_issue_reports,
              public.hospital_equipment, public.equipment_maintenance_records, public.hospital_readiness,
              public.hospital_responses, public.verification_records, public.reviews, public.audit_logs
  from public, anon, authenticated;

grant select on public.ambulances, public.ambulance_equipment_checks, public.vehicle_issue_reports,
                public.hospital_equipment, public.equipment_maintenance_records, public.hospital_readiness,
                public.hospital_responses, public.verification_records, public.reviews, public.audit_logs
  to authenticated;

grant update (
  general_occupied, emergency_occupied, icu_occupied,
  isolation_total, isolation_available, isolation_occupied,
  pediatric_total, pediatric_available, pediatric_occupied,
  temporarily_unavailable_beds, updated_by_name
) on public.hospital_capacity to authenticated;

drop policy if exists "capacity update own hospital" on public.hospital_capacity;
create policy "capacity update own hospital" on public.hospital_capacity for update to authenticated
  using (exists (
    select 1 from public.hospital_staff s
     where s.user_id = auth.uid() and s.hospital_id = hospital_capacity.hospital_id
       and s.is_active and s.staff_role in ('hospital_admin', 'bed_manager', 'emergency_coordinator')
  ))
  with check (exists (
    select 1 from public.hospital_staff s
     where s.user_id = auth.uid() and s.hospital_id = hospital_capacity.hospital_id
       and s.is_active and s.staff_role in ('hospital_admin', 'bed_manager', 'emergency_coordinator')
  ));

grant insert (ambulance_id, driver_id, oxygen_ready, defibrillator_ready, stretcher_ready, first_aid_ready, suction_ready, monitor_ready, notes)
  on public.ambulance_equipment_checks to authenticated;
grant insert (driver_id, ambulance_id, category, severity, description)
  on public.vehicle_issue_reports to authenticated;
grant insert (hospital_id, name, category, total_qty, available_qty, in_use_qty, out_of_service_qty, status, updated_by, updated_by_name)
  on public.hospital_equipment to authenticated;
grant update (name, category, total_qty, available_qty, in_use_qty, out_of_service_qty, status, updated_by, updated_by_name)
  on public.hospital_equipment to authenticated;
grant insert (equipment_id, hospital_id, action, notes, performed_by)
  on public.equipment_maintenance_records to authenticated;
grant update (ed_available, doctors_available, nurses_available, icu_ready, oxygen_ready, equipment_ready, temporary_overload, acceptance_status, notes, updated_by)
  on public.hospital_readiness to authenticated;
grant insert (request_id, target_type, target_id, rating, comment, is_complaint)
  on public.reviews to authenticated;
-- No direct insert/update/delete grant on verification_records or audit_logs; mutations go strictly through SECURITY DEFINER RPCs & triggers.

drop policy if exists "ambulances read own or ops" on public.ambulances;
create policy "ambulances read own or ops" on public.ambulances for select to authenticated
  using (driver_id = auth.uid() or public.ls_is_dispatcher(auth.uid()) or public.ls_is_admin(auth.uid()));

drop policy if exists "equip checks own or admin" on public.ambulance_equipment_checks;
create policy "equip checks own or admin" on public.ambulance_equipment_checks for all to authenticated
  using (driver_id = auth.uid() or public.ls_is_admin(auth.uid()))
  with check (driver_id = auth.uid());

drop policy if exists "vehicle issues own or admin" on public.vehicle_issue_reports;
create policy "vehicle issues own or admin" on public.vehicle_issue_reports for all to authenticated
  using (driver_id = auth.uid() or public.ls_is_admin(auth.uid()))
  with check (driver_id = auth.uid());

drop policy if exists "hospital equipment read" on public.hospital_equipment;
drop policy if exists "hospital equipment read own staff or admin" on public.hospital_equipment;
create policy "hospital equipment read own staff or admin" on public.hospital_equipment for select to authenticated
  using (
    public.ls_is_admin(auth.uid())
    or exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_equipment.hospital_id and hs.is_active)
  );

drop policy if exists "hospital equipment manage own staff" on public.hospital_equipment;
drop policy if exists "hospital equipment insert own staff" on public.hospital_equipment;
drop policy if exists "hospital equipment update own staff" on public.hospital_equipment;
create policy "hospital equipment insert own staff" on public.hospital_equipment for insert to authenticated
  with check (exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_equipment.hospital_id and hs.is_active and hs.staff_role in ('hospital_admin', 'equipment_manager', 'emergency_coordinator')));
create policy "hospital equipment update own staff" on public.hospital_equipment for update to authenticated
  using (exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_equipment.hospital_id and hs.is_active and hs.staff_role in ('hospital_admin', 'equipment_manager', 'emergency_coordinator')))
  with check (exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_equipment.hospital_id and hs.is_active and hs.staff_role in ('hospital_admin', 'equipment_manager', 'emergency_coordinator')));

drop policy if exists "equipment maint own staff or admin" on public.equipment_maintenance_records;
create policy "equipment maint own staff or admin" on public.equipment_maintenance_records for select to authenticated
  using (public.ls_is_admin(auth.uid()) or exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = equipment_maintenance_records.hospital_id and hs.is_active));

drop policy if exists "equipment maint insert own staff" on public.equipment_maintenance_records;
create policy "equipment maint insert own staff" on public.equipment_maintenance_records for insert to authenticated
  with check (exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = equipment_maintenance_records.hospital_id and hs.is_active and hs.staff_role in ('hospital_admin', 'equipment_manager', 'emergency_coordinator')));

drop policy if exists "hospital readiness read" on public.hospital_readiness;
drop policy if exists "hospital readiness read authorized" on public.hospital_readiness;
create policy "hospital readiness read authorized" on public.hospital_readiness for select to authenticated
  using (
    public.ls_is_admin(auth.uid())
    or public.ls_is_dispatcher(auth.uid())
    or exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_readiness.hospital_id and hs.is_active)
  );

drop policy if exists "hospital readiness update own staff" on public.hospital_readiness;
create policy "hospital readiness update own staff" on public.hospital_readiness for update to authenticated
  using (exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_readiness.hospital_id and hs.is_active and hs.staff_role in ('hospital_admin', 'emergency_coordinator')))
  with check (exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_readiness.hospital_id and hs.is_active and hs.staff_role in ('hospital_admin', 'emergency_coordinator')));

drop policy if exists "hospital responses read" on public.hospital_responses;
create policy "hospital responses read" on public.hospital_responses for select to authenticated
  using (
    public.ls_is_dispatcher(auth.uid())
    or public.ls_is_admin(auth.uid())
    or exists (select 1 from public.hospital_staff hs where hs.user_id = auth.uid() and hs.hospital_id = hospital_responses.hospital_id and hs.is_active)
    or exists (select 1 from public.emergency_requests r where r.id = hospital_responses.request_id and r.user_id = auth.uid())
  );

drop policy if exists "verification own or admin only" on public.verification_records;
create policy "verification own or admin only" on public.verification_records for select to authenticated
  using (submitted_by = auth.uid() or public.ls_is_admin(auth.uid()));

drop policy if exists "reviews read all authenticated" on public.reviews;
create policy "reviews read all authenticated" on public.reviews for select to authenticated using (true);
drop policy if exists "reviews insert own" on public.reviews;
create policy "reviews insert own" on public.reviews for insert to authenticated
  with check (reviewer_id = auth.uid());

drop policy if exists "audit logs admin only" on public.audit_logs;
create policy "audit logs admin only" on public.audit_logs for select to authenticated
  using (public.ls_is_admin(auth.uid()));

-- Internal trigger functions locked down strictly
revoke all on function public.ls_hospital_readiness_row(),
              public.ls_attach_confirmed_hospital(),
              public.ls_ensure_trip_hospital_response(),
              public.ls_notify_attached_hospital_on_trip(),
              public.ls_notify_eligible_hospitals_on_request(),
              public.ls_audit_role_application_review()
  from public, anon, authenticated;

revoke all on function public.ls_is_admin(uuid), public.ls_is_dispatcher(uuid),
              public.list_hospital_public_availability(uuid),
              public.submit_verification_application(text, uuid, uuid, jsonb),
              public.applicant_appeal_verification(uuid, text),
              public.hospital_respond_emergency(uuid, boolean, text, uuid),
              public.hospital_set_emergency_acceptance(boolean, text),
              public.dispatcher_notify_hospital(uuid, uuid),
              public.hospital_get_emergency(uuid),
              public.driver_cancel_trip_reassign(uuid, text),
              public.admin_decide_verification(uuid, text, text)
  from public, anon;

grant execute on function public.ls_is_admin(uuid), public.ls_is_dispatcher(uuid),
              public.list_hospital_public_availability(uuid),
              public.submit_verification_application(text, uuid, uuid, jsonb),
              public.applicant_appeal_verification(uuid, text),
              public.hospital_respond_emergency(uuid, boolean, text, uuid),
              public.hospital_set_emergency_acceptance(boolean, text),
              public.dispatcher_notify_hospital(uuid, uuid),
              public.hospital_get_emergency(uuid),
              public.driver_cancel_trip_reassign(uuid, text),
              public.admin_decide_verification(uuid, text, text)
  to authenticated;

-- 10. Supabase Realtime Publication (Safe Guarded Add) --------------------------------------------------
do $$
declare tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array[
      'emergency_requests', 'trips', 'hospital_capacity', 'hospital_equipment',
      'hospital_readiness', 'hospital_responses', 'notifications', 'ambulance_locations',
      'verification_records'
    ] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      exception when duplicate_object then
        null;
      end;
    end loop;
  end if;
end $$;
