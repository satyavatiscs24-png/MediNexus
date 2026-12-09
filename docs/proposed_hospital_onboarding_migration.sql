-- LifeSaver PROPOSED Additive Migration: Secure Hospital Onboarding & Colleague Roster Policy
-- DO NOT EXECUTE AUTOMATICALLY. Review and apply only if moving onboarding RPC directly into PostgreSQL.
-- Requires Migrations 001-007 applied first.

-- 1. Optional structured hospital onboarding columns on public.hospitals
alter table public.hospitals add column if not exists hospital_type text default 'multi_specialty';
alter table public.hospitals add column if not exists state text;
alter table public.hospitals add column if not exists pin_code text;
alter table public.hospitals add column if not exists official_email text;
alter table public.hospitals add column if not exists website text;
alter table public.hospitals add column if not exists issuing_authority text;
alter table public.hospitals add column if not exists registration_valid_until date;

create unique index if not exists hospitals_reg_number_uidx
  on public.hospitals (upper(trim(registration_number)))
  where registration_number is not null and length(trim(registration_number)) > 0;

-- 2. Upgrade review_role_application so approved founding Hospital Administrators receive hospital_admin
create or replace function public.review_role_application(p_id uuid, p_approve boolean, p_note text default null)
returns public.role_applications
language plpgsql security definer
set search_path = ''
as $$
declare a public.role_applications;
declare v_is_founding_admin boolean;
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
      v_is_founding_admin := coalesce(a.designation, '') = 'Hospital Administrator';
      insert into public.hospital_staff (
        user_id, hospital_id, full_name, mobile, designation, department, staff_role, is_active, can_manage_availability
      )
      values (
        a.user_id,
        a.hospital_id,
        a.full_name,
        a.mobile,
        a.designation,
        a.department,
        case when v_is_founding_admin then 'hospital_admin' else 'emergency_coordinator' end,
        true,
        v_is_founding_admin
      )
      on conflict (user_id) do update set
        hospital_id = excluded.hospital_id,
        staff_role = excluded.staff_role,
        is_active = true,
        can_manage_availability = excluded.can_manage_availability;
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
end;
$$;

-- 3. Optional caller-JWT RPC for zero-service-role public hospital onboarding
create or replace function public.register_hospital_application(p_payload jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hid uuid;
  v_aid uuid;
  v_vid uuid;
  v_name text := trim(coalesce(p_payload->>'hospital_name', ''));
  v_reg text := upper(trim(coalesce(p_payload->>'registration_number', '')));
  v_full_addr text;
begin
  if v_uid is null then raise exception 'ls_unauthorized' using errcode = 'P0001'; end if;
  if char_length(v_name) < 2 or char_length(v_reg) < 4 then
    raise exception 'ls_invalid' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.hospitals where lower(trim(name)) = lower(v_name)) then
    raise exception 'ls_duplicate_hospital_name' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.hospitals where upper(trim(coalesce(registration_number, ''))) = v_reg) then
    raise exception 'ls_duplicate_hospital_reg' using errcode = 'P0001';
  end if;

  v_full_addr := concat_ws(', ',
    nullif(trim(coalesce(p_payload->>'address', '')), ''),
    nullif(trim(coalesce(p_payload->>'city', '')), ''),
    nullif(trim(concat(coalesce(p_payload->>'state', ''), ' ', coalesce(p_payload->>'pin_code', ''))), '')
  );

  insert into public.hospitals (
    name, hospital_type, address, city, state, pin_code, phone, official_email, website,
    latitude, longitude, registration_number, issuing_authority, verification_status,
    is_accepting_emergencies, is_demo
  ) values (
    v_name,
    coalesce(nullif(p_payload->>'hospital_type', ''), 'multi_specialty'),
    v_full_addr,
    nullif(trim(coalesce(p_payload->>'city', '')), ''),
    nullif(trim(coalesce(p_payload->>'state', '')), ''),
    nullif(trim(coalesce(p_payload->>'pin_code', '')), ''),
    nullif(trim(coalesce(p_payload->>'official_phone', '')), ''),
    nullif(lower(trim(coalesce(p_payload->>'official_email', ''))), ''),
    nullif(trim(coalesce(p_payload->>'website', '')), ''),
    nullif(p_payload->>'latitude', '')::double precision,
    nullif(p_payload->>'longitude', '')::double precision,
    v_reg,
    nullif(trim(coalesce(p_payload->>'issuing_authority', '')), ''),
    'pending',
    false,
    false
  ) returning id into v_hid;

  insert into public.role_applications (
    user_id, requested_role, status, full_name, mobile, designation, department, hospital_id
  ) values (
    v_uid,
    'hospital_staff',
    'pending',
    coalesce(nullif(trim(p_payload->>'admin_full_name'), ''), 'Hospital Administrator'),
    coalesce(nullif(trim(p_payload->>'admin_mobile'), ''), '+910000000000'),
    'Hospital Administrator',
    'Hospital Administration',
    v_hid
  ) returning id into v_aid;

  insert into public.verification_records (
    subject_type, subject_id, application_id, submitted_by, extracted_data, outcome
  ) values (
    'hospital', v_hid, v_aid, v_uid, coalesce(p_payload, '{}'::jsonb), 'needs_review'
  ) returning id into v_vid;

  insert into public.audit_logs (actor_id, actor_role, action, resource_type, resource_id, details)
  values (v_uid, 'applicant', 'hospital_registration_submitted', 'hospital', v_hid::text,
          jsonb_build_object('application_id', v_aid, 'registration_number', v_reg));

  return jsonb_build_object(
    'user_id', v_uid,
    'hospital_id', v_hid,
    'application_id', v_aid,
    'verification_record_id', v_vid,
    'application_reference', 'HOSP-' || upper(left(v_hid::text, 8)),
    'hospital_name', v_name,
    'application_status', 'pending',
    'hospital_verification_status', 'pending',
    'verification_outcome', 'needs_review',
    'is_accepting_emergencies', false
  );
end;
$$;

revoke all on function public.register_hospital_application(jsonb) from public, anon;
grant execute on function public.register_hospital_application(jsonb) to authenticated;
