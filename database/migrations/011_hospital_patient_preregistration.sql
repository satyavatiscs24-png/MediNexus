-- LifeSaver Migration 011: Emergency Patient Pre-Registration, Medical Profile Verification Timestamp,
-- and Audited Post-Acceptance Hospital Patient Intake RPC.
-- IMPORTANT: Review carefully before applying in Supabase SQL Editor. Do NOT auto-apply.
-- Safe rollback: database/rollback/011_hospital_patient_preregistration.down.sql

-- 1. Optional Citizen Demographics, Dedicated Medications & Explicit Medical Verification Timestamp
alter table public.users
  add column if not exists date_of_birth date,
  add column if not exists gender text check (gender is null or gender in ('female', 'male', 'other', 'prefer_not_to_say')),
  add column if not exists avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  add column if not exists current_medications text check (current_medications is null or char_length(current_medications) <= 500),
  add column if not exists medical_profile_updated_at timestamptz;

-- Stamp medical_profile_updated_at ONLY on UPDATE when a citizen modifies medical columns.
-- Attached strictly as BEFORE UPDATE (never BEFORE INSERT) so Migration 006 column defaults at signup remain unverified.
create or replace function public.ls_stamp_medical_profile_updated()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.blood_group is distinct from old.blood_group)
     or (new.allergies is distinct from old.allergies)
     or (new.chronic_conditions is distinct from old.chronic_conditions)
     or (new.height_cm is distinct from old.height_cm)
     or (new.weight_kg is distinct from old.weight_kg)
     or (new.resting_heart_rate is distinct from old.resting_heart_rate)
     or (new.medical_notes is distinct from old.medical_notes)
     or (new.current_medications is distinct from old.current_medications) then
    new.medical_profile_updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists users_stamp_medical_updated_at on public.users;
create trigger users_stamp_medical_updated_at
  before update on public.users
  for each row execute function public.ls_stamp_medical_profile_updated();

revoke all on function public.ls_stamp_medical_profile_updated() from public, anon, authenticated;

-- 2. Hospital-Side Patient Pre-Registration Table (scoped per emergency request + accepting hospital)
-- Supports preparation without creating duplicate master patient records or overwriting citizen public.users.
create table if not exists public.hospital_patient_preparations (
  id                  uuid primary key default gen_random_uuid(),
  request_id          uuid not null references public.emergency_requests (id) on delete cascade,
  hospital_id         uuid not null references public.hospitals (id) on delete cascade,
  preparation_status  text not null default 'draft' check (preparation_status in ('draft', 'ready_for_arrival', 'handed_over')),
  patient_full_name   text check (patient_full_name is null or char_length(trim(patient_full_name)) between 2 and 100),
  patient_mobile      text check (patient_mobile is null or char_length(patient_mobile) <= 30),
  patient_dob         date,
  patient_age         smallint check (patient_age is null or patient_age between 0 and 120),
  patient_gender      text check (patient_gender is null or patient_gender in ('female', 'male', 'other', 'prefer_not_to_say')),
  patient_address     text check (patient_address is null or char_length(patient_address) <= 400),
  blood_group         text check (blood_group is null or char_length(blood_group) <= 12),
  allergies           text check (allergies is null or char_length(allergies) <= 400),
  chronic_conditions  text check (chronic_conditions is null or char_length(chronic_conditions) <= 400),
  current_medications text check (current_medications is null or char_length(current_medications) <= 500),
  hospital_case_ref   text check (hospital_case_ref is null or char_length(hospital_case_ref) <= 60),
  intake_notes        text check (intake_notes is null or char_length(intake_notes) <= 800),
  missing_fields      jsonb not null default '[]'::jsonb check (jsonb_typeof(missing_fields) = 'array'),
  prepared_by         uuid references public.users (id) on delete set null,
  prepared_by_name    text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (request_id, hospital_id)
);

create index if not exists hosp_patient_prep_req_idx
  on public.hospital_patient_preparations (request_id, hospital_id);

drop trigger if exists hospital_patient_prep_updated_at on public.hospital_patient_preparations;
create trigger hospital_patient_prep_updated_at
  before update on public.hospital_patient_preparations
  for each row execute function public.set_updated_at();

-- Helper used by RLS on hospital_patient_preparations so cross-hospital selection checks cannot be blinded
-- by hospital_responses row visibility, while still requiring auth.uid() to belong to p_hospital.
create or replace function public.ls_can_manage_hospital_preparation(
  p_request uuid,
  p_hospital uuid
)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and public.has_role(auth.uid(), 'hospital_staff'::public.app_role)
    and exists (
      select 1 from public.hospital_staff hs
       where hs.user_id = auth.uid()
         and hs.hospital_id = p_hospital
         and hs.is_active = true
         and hs.staff_role in ('hospital_admin', 'emergency_coordinator')
    )
    and exists (
      select 1 from public.hospitals h
       where h.id = p_hospital
         and h.verification_status = 'verified'
    )
    and exists (
      select 1 from public.emergency_requests er
       where er.id = p_request
         and er.status <> 'cancelled'
    )
    and exists (
      select 1 from public.hospital_responses hr
       where hr.request_id = p_request
         and hr.hospital_id = p_hospital
         and (hr.is_selected = true or hr.status = 'accepted')
    )
    and not exists (
      select 1 from public.hospital_responses other_hr
       where other_hr.request_id = p_request
         and other_hr.is_selected = true
         and other_hr.hospital_id <> p_hospital
    )
    and not exists (
      select 1 from public.trips other_t
       where other_t.request_id = p_request
         and other_t.status not in ('rejected', 'cancelled')
         and other_t.hospital_id is not null
         and other_t.hospital_id <> p_hospital
    );
$$;

revoke all on function public.ls_can_manage_hospital_preparation(uuid, uuid) from public, anon;
grant execute on function public.ls_can_manage_hospital_preparation(uuid, uuid) to authenticated;

alter table public.hospital_patient_preparations enable row level security;
revoke all on public.hospital_patient_preparations from public, anon, authenticated;
grant select, insert, update on public.hospital_patient_preparations to authenticated;

drop policy if exists "prep own accepted hospital staff" on public.hospital_patient_preparations;
create policy "prep own accepted hospital staff"
  on public.hospital_patient_preparations
  for all to authenticated
  using (public.ls_can_manage_hospital_preparation(request_id, hospital_id))
  with check (public.ls_can_manage_hospital_preparation(request_id, hospital_id));

-- 3. Post-Acceptance Audited Patient Intake RPC (volatile because it logs access into audit_logs)
create or replace function public.hospital_get_patient_intake(p_request uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  hs public.hospital_staff;
  h public.hospitals;
  er public.emergency_requests;
  hr public.hospital_responses;
  u public.users;
  prep public.hospital_patient_preparations;
  contacts jsonb := '[]'::jsonb;
  med_verified boolean := false;
  med_customized boolean := false;
  med_json jsonb;
  v_req_patient_name text;
  v_user_full_name text;
  v_patient_full_name text;
begin
  if auth.uid() is null then
    raise exception 'ls_unauthorized' using errcode = 'P0001';
  end if;
  if not public.has_role(auth.uid(), 'hospital_staff'::public.app_role) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into hs
    from public.hospital_staff
   where user_id = auth.uid()
     and is_active = true;
  if not found or hs.hospital_id is null then
    raise exception 'ls_not_staff' using errcode = 'P0001';
  end if;
  if hs.staff_role not in ('hospital_admin', 'emergency_coordinator') then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into h from public.hospitals where id = hs.hospital_id;
  if not found or h.verification_status <> 'verified' then
    raise exception 'ls_hospital_not_verified' using errcode = 'P0001';
  end if;

  select * into er from public.emergency_requests where id = p_request;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;
  if er.status = 'cancelled' then
    raise exception 'ls_hospital_not_accepted' using errcode = 'P0001';
  end if;

  select * into hr
    from public.hospital_responses
   where request_id = p_request
     and hospital_id = hs.hospital_id
     and (is_selected = true or status = 'accepted')
   limit 1;
  if not found then
    raise exception 'ls_hospital_not_accepted' using errcode = 'P0001';
  end if;

  -- Block if another hospital subsequently became selected or owns the active trip
  if exists (
    select 1 from public.hospital_responses other_hr
     where other_hr.request_id = p_request
       and other_hr.is_selected = true
       and other_hr.hospital_id <> hs.hospital_id
  ) or exists (
    select 1 from public.trips other_t
     where other_t.request_id = p_request
       and other_t.status not in ('rejected', 'cancelled')
       and other_t.hospital_id is not null
       and other_t.hospital_id <> hs.hospital_id
  ) then
    raise exception 'ls_hospital_not_accepted' using errcode = 'P0001';
  end if;

  select * into u from public.users where id = er.user_id;
  select * into prep
    from public.hospital_patient_preparations
   where request_id = p_request and hospital_id = hs.hospital_id;

  -- Retrieve emergency contacts strictly for the emergency's citizen owner using uuid::text match
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ec.id,
        'name', ec.name,
        'relationship', coalesce(ec.relationship, 'Emergency Contact'),
        'phone', ec.phone,
        'priority_order', ec.priority_order
      ) order by ec.priority_order asc, ec.created_at asc
    ),
    '[]'::jsonb
  ) into contacts
  from public.emergency_contacts ec
  where ec.user_id = er.user_id::text;

  -- When for_self is false, NEVER fall back to account holder u.full_name
  v_req_patient_name := nullif(trim(coalesce(er.patient_name, '')), '');
  v_user_full_name := nullif(trim(coalesce(u.full_name, '')), '');
  if er.for_self then
    v_patient_full_name := coalesce(v_req_patient_name, v_user_full_name, 'Patient name not provided');
  else
    v_patient_full_name := coalesce(v_req_patient_name, 'Patient name not provided');
  end if;

  med_verified := (u.medical_profile_updated_at is not null);
  med_customized := (
    (nullif(trim(coalesce(u.blood_group, '')), '') is not null and trim(u.blood_group) <> 'O+')
    or (nullif(trim(coalesce(u.allergies, '')), '') is not null and trim(u.allergies) <> 'None recorded')
    or (nullif(trim(coalesce(u.chronic_conditions, '')), '') is not null and trim(u.chronic_conditions) <> 'None')
    or nullif(trim(coalesce(u.current_medications, '')), '') is not null
    or nullif(trim(coalesce(u.medical_notes, '')), '') is not null
    or u.height_cm is not null
    or u.weight_kg is not null
    or u.resting_heart_rate is not null
  );

  if not er.for_self then
    med_json := jsonb_build_object(
      'available', false,
      'verified_by_citizen', false,
      'verification_state', 'third_party_request',
      'reason', 'Emergency submitted for another person; account-holder medical record is not applied.',
      'blood_group', null,
      'allergies', null,
      'chronic_conditions', null,
      'current_medications', null,
      'medical_notes', null,
      'height_cm', null,
      'weight_kg', null,
      'resting_heart_rate', null,
      'medical_profile_updated_at', null
    );
  elsif med_verified then
    med_json := jsonb_build_object(
      'available', true,
      'verified_by_citizen', true,
      'verification_state', 'verified_citizen_save',
      'reason', null,
      'blood_group', nullif(trim(coalesce(u.blood_group, '')), ''),
      'allergies', nullif(trim(coalesce(u.allergies, '')), ''),
      'chronic_conditions', nullif(trim(coalesce(u.chronic_conditions, '')), ''),
      'current_medications', nullif(trim(coalesce(u.current_medications, '')), ''),
      'medical_notes', nullif(trim(coalesce(u.medical_notes, '')), ''),
      'height_cm', u.height_cm,
      'weight_kg', u.weight_kg,
      'resting_heart_rate', u.resting_heart_rate,
      'medical_profile_updated_at', u.medical_profile_updated_at
    );
  elsif not med_customized then
    med_json := jsonb_build_object(
      'available', false,
      'verified_by_citizen', false,
      'verification_state', 'unverified_default_hidden',
      'reason', 'Citizen has not saved a medical profile yet (unverified system defaults omitted).',
      'blood_group', null,
      'allergies', null,
      'chronic_conditions', null,
      'current_medications', null,
      'medical_notes', null,
      'height_cm', null,
      'weight_kg', null,
      'resting_heart_rate', null,
      'medical_profile_updated_at', null
    );
  else
    med_json := jsonb_build_object(
      'available', true,
      'verified_by_citizen', false,
      'verification_state', 'self_reported_unverified_timestamp',
      'reason', 'Self-reported by citizen without medical verification timestamp; confirm clinically on arrival.',
      'blood_group', case when nullif(trim(coalesce(u.blood_group, '')), '') is not null and trim(u.blood_group) <> 'O+' then trim(u.blood_group) else null end,
      'allergies', case when nullif(trim(coalesce(u.allergies, '')), '') is not null and trim(u.allergies) <> 'None recorded' then trim(u.allergies) else null end,
      'chronic_conditions', case when nullif(trim(coalesce(u.chronic_conditions, '')), '') is not null and trim(u.chronic_conditions) <> 'None' then trim(u.chronic_conditions) else null end,
      'current_medications', nullif(trim(coalesce(u.current_medications, '')), ''),
      'medical_notes', nullif(trim(coalesce(u.medical_notes, '')), ''),
      'height_cm', u.height_cm,
      'weight_kg', u.weight_kg,
      'resting_heart_rate', u.resting_heart_rate,
      'medical_profile_updated_at', null
    );
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    hs.staff_role,
    'hospital_viewed_patient_intake',
    'emergency_request',
    p_request::text,
    jsonb_build_object('hospital_id', hs.hospital_id, 'for_self', er.for_self)
  );

  return jsonb_build_object(
    'request_id', er.id,
    'reference', er.reference,
    'for_self', er.for_self,
    'emergency_type', er.emergency_type,
    'priority', er.priority,
    'request_status', er.status,
    'incident_address', er.pickup_address,
    'incident_notes', er.notes,
    'created_at', er.created_at,
    'receiving_hospital_id', er.receiving_hospital_id,
    'patient', jsonb_build_object(
      'full_name', v_patient_full_name,
      'mobile', coalesce(nullif(trim(coalesce(er.contact_phone, '')), ''), case when er.for_self then nullif(trim(coalesce(u.phone, '')), '') else null end),
      'age', er.patient_age,
      'date_of_birth', case when er.for_self then u.date_of_birth else null end,
      'gender', case when er.for_self then u.gender else null end,
      'avatar_url', case when er.for_self then u.avatar_url else null end,
      'address', case when er.for_self then nullif(concat_ws(', ', nullif(u.home_address, ''), nullif(u.city, ''), nullif(u.state, ''), nullif(u.pin_code, '')), '') else er.pickup_address end
    ),
    'medical', med_json,
    'emergency_contacts', contacts,
    'preparation', case when prep.id is null then null else to_jsonb(prep) end
  );
end;
$$;

-- 4. Audited Save RPC for Hospital Pre-Registration Preparation
create or replace function public.hospital_save_patient_preparation(
  p_request uuid,
  p_payload jsonb
)
returns public.hospital_patient_preparations
language plpgsql security definer
set search_path = ''
as $$
declare
  hs public.hospital_staff;
  h public.hospitals;
  er public.emergency_requests;
  hr public.hospital_responses;
  saved_row public.hospital_patient_preparations;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_status text := coalesce(nullif(trim(v_payload ->> 'preparation_status'), ''), 'draft');
  v_missing jsonb := case
    when jsonb_typeof(v_payload -> 'missing_fields') = 'array' then v_payload -> 'missing_fields'
    else '[]'::jsonb
  end;
begin
  if auth.uid() is null then
    raise exception 'ls_unauthorized' using errcode = 'P0001';
  end if;
  if not public.has_role(auth.uid(), 'hospital_staff'::public.app_role) then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into hs
    from public.hospital_staff
   where user_id = auth.uid()
     and is_active = true;
  if not found or hs.hospital_id is null then
    raise exception 'ls_not_staff' using errcode = 'P0001';
  end if;
  if hs.staff_role not in ('hospital_admin', 'emergency_coordinator') then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into h from public.hospitals where id = hs.hospital_id;
  if not found or h.verification_status <> 'verified' then
    raise exception 'ls_hospital_not_verified' using errcode = 'P0001';
  end if;

  if v_status not in ('draft', 'ready_for_arrival', 'handed_over') then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;

  select * into er from public.emergency_requests where id = p_request for share;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;
  if er.status = 'cancelled' then
    raise exception 'ls_conflict' using errcode = 'P0001';
  end if;

  select * into hr
    from public.hospital_responses
   where request_id = p_request
     and hospital_id = hs.hospital_id
     and (is_selected = true or status = 'accepted')
   for update;
  if not found then
    raise exception 'ls_hospital_not_accepted' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.hospital_responses other_hr
     where other_hr.request_id = p_request
       and other_hr.is_selected = true
       and other_hr.hospital_id <> hs.hospital_id
  ) or exists (
    select 1 from public.trips other_t
     where other_t.request_id = p_request
       and other_t.status not in ('rejected', 'cancelled')
       and other_t.hospital_id is not null
       and other_t.hospital_id <> hs.hospital_id
  ) then
    raise exception 'ls_hospital_not_accepted' using errcode = 'P0001';
  end if;

  insert into public.hospital_patient_preparations (
    request_id, hospital_id, preparation_status,
    patient_full_name, patient_mobile, patient_dob, patient_age, patient_gender,
    patient_address, blood_group, allergies, chronic_conditions, current_medications,
    hospital_case_ref, intake_notes, missing_fields, prepared_by, prepared_by_name
  ) values (
    p_request,
    hs.hospital_id,
    v_status,
    nullif(trim(v_payload ->> 'patient_full_name'), ''),
    nullif(trim(v_payload ->> 'patient_mobile'), ''),
    nullif(trim(v_payload ->> 'patient_dob'), '')::date,
    case when nullif(trim(v_payload ->> 'patient_age'), '') is not null then (v_payload ->> 'patient_age')::smallint else null end,
    nullif(trim(v_payload ->> 'patient_gender'), ''),
    nullif(trim(v_payload ->> 'patient_address'), ''),
    nullif(trim(v_payload ->> 'blood_group'), ''),
    nullif(trim(v_payload ->> 'allergies'), ''),
    nullif(trim(v_payload ->> 'chronic_conditions'), ''),
    nullif(trim(v_payload ->> 'current_medications'), ''),
    nullif(trim(v_payload ->> 'hospital_case_ref'), ''),
    nullif(trim(v_payload ->> 'intake_notes'), ''),
    v_missing,
    auth.uid(),
    hs.full_name
  )
  on conflict (request_id, hospital_id) do update set
    preparation_status  = excluded.preparation_status,
    patient_full_name   = excluded.patient_full_name,
    patient_mobile      = excluded.patient_mobile,
    patient_dob         = excluded.patient_dob,
    patient_age         = excluded.patient_age,
    patient_gender      = excluded.patient_gender,
    patient_address     = excluded.patient_address,
    blood_group         = excluded.blood_group,
    allergies           = excluded.allergies,
    chronic_conditions  = excluded.chronic_conditions,
    current_medications = excluded.current_medications,
    hospital_case_ref   = excluded.hospital_case_ref,
    intake_notes        = excluded.intake_notes,
    missing_fields      = excluded.missing_fields,
    prepared_by         = auth.uid(),
    prepared_by_name    = hs.full_name,
    updated_at          = now()
  returning * into saved_row;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (
    auth.uid(),
    hs.staff_role,
    'hospital_saved_patient_preparation',
    'hospital_patient_preparation',
    saved_row.id::text,
    jsonb_build_object('request_id', p_request, 'hospital_id', hs.hospital_id, 'preparation_status', v_status)
  );

  return saved_row;
end;
$$;

revoke all on function public.hospital_get_patient_intake(uuid) from public, anon;
grant execute on function public.hospital_get_patient_intake(uuid) to authenticated;

revoke all on function public.hospital_save_patient_preparation(uuid, jsonb) from public, anon;
grant execute on function public.hospital_save_patient_preparation(uuid, jsonb) to authenticated;
