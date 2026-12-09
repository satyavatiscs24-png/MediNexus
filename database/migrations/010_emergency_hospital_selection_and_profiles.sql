-- LifeSaver Migration 010: Receiving Hospital Selection, Atomic Bed/Equipment Reservation,
-- Citizen Address Profile, Prioritized Emergency Contacts, and Optional Medical Profile Foundation.
-- Do NOT apply automatically without review. Safe to rollback via
-- database/rollback/010_emergency_hospital_selection_and_profiles.down.sql.

-- 1. Emergency Requests: Citizen-Selected Receiving Hospital & Atomic Capacity Reservation Tracking
alter table public.emergency_requests
  add column if not exists receiving_hospital_id uuid references public.hospitals (id) on delete set null,
  add column if not exists reserved_bed_category text check (reserved_bed_category in ('emergency', 'icu', 'general')),
  add column if not exists reserved_equipment_id uuid references public.hospital_equipment (id) on delete set null,
  add column if not exists reserved_at timestamptz;

create index if not exists emergency_requests_receiving_hosp_idx
  on public.emergency_requests (receiving_hospital_id)
  where receiving_hospital_id is not null;

grant insert (receiving_hospital_id) on public.emergency_requests to authenticated;

-- 2. Citizen Personal Address & Optional Medical Profile Columns on public.users (RLS owner-only from 001/006)
alter table public.users
  add column if not exists home_address text check (home_address is null or char_length(home_address) <= 300),
  add column if not exists city text check (city is null or char_length(city) <= 80),
  add column if not exists state text check (state is null or char_length(state) <= 80),
  add column if not exists pin_code text check (pin_code is null or pin_code ~ '^[0-9]{4,10}$'),
  add column if not exists height_cm numeric(5,1) check (height_cm is null or height_cm between 30 and 260),
  add column if not exists weight_kg numeric(5,1) check (weight_kg is null or weight_kg between 2 and 350),
  add column if not exists resting_heart_rate smallint check (resting_heart_rate is null or resting_heart_rate between 25 and 240),
  add column if not exists medical_notes text check (medical_notes is null or char_length(medical_notes) <= 600);

-- 3. Prioritized Emergency Contacts (Primary=1, Secondary=2, Third=3, ...)
alter table public.emergency_contacts
  add column if not exists priority_order integer not null default 1 check (priority_order between 1 and 20);

create index if not exists emergency_contacts_user_prio_idx
  on public.emergency_contacts (user_id, priority_order, created_at);

-- 4. Notify Citizen-Selected Hospital on Emergency Creation & Attach Destination on Trip Creation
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

  if new.receiving_hospital_id is not null then
    select hosp.id, hosp.name
      into h
      from public.hospitals hosp
     where hosp.id = new.receiving_hospital_id
       and hosp.verification_status = 'verified';
    if found then
      insert into public.hospital_responses (request_id, hospital_id, status)
      values (new.id, h.id, 'notified')
      on conflict (request_id, hospital_id) do nothing;

      perform public.ls_notify_hospital(
        h.id,
        'incoming_request',
        'Citizen-selected emergency alert',
        format('%s · %s priority · %s. Review and confirm capacity.', public.ls_label(new.emergency_type::text), new.priority, new.reference),
        new.id,
        null
      );
    end if;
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

create or replace function public.ls_attach_confirmed_hospital()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_hr record;
  v_recv uuid;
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
    else
      select r.receiving_hospital_id into v_recv from public.emergency_requests r where r.id = new.request_id;
      if v_recv is not null then
        new.hospital_id := v_recv;
        new.admission_status := 'incoming'::public.admission_status;
        new.hospital_notified_at := now();
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.driver_set_destination(p_trip uuid, p_hospital uuid, p_eta integer default null)
returns public.trips
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.trips;
  v_recv uuid;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.driver_id <> auth.uid() then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if t.status in ('assigned', 'rejected', 'cancelled', 'completed') then raise exception 'ls_bad_transition' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.hospitals where id = p_hospital and verification_status = 'verified') then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;
  if p_eta is not null and p_eta not between 1 and 600 then raise exception 'ls_invalid' using errcode = 'P0001'; end if;

  select r.receiving_hospital_id into v_recv from public.emergency_requests r where r.id = t.request_id;
  if t.hospital_id is distinct from p_hospital then
    if (v_recv is not null and p_hospital <> v_recv)
       or t.hospital_ack_at is not null
       or t.admission_status in ('ambulance_arrived', 'admitted', 'completed') then
      raise exception 'ls_destination_locked' using errcode = 'P0001';
    end if;
    if t.hospital_notified_at is not null and t.hospital_id is not null then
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

-- 5. Hardened Hospital Acceptance with Specific Diagnostics & Atomic Bed + Equipment Reservation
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
  he public.hospital_equipment;
  r public.emergency_requests;
  resp public.hospital_responses;
  t public.trips;
  v_trip_id uuid := null;
  v_bed_cat text := null;
  v_eq_id uuid := null;
  v_has_tracked_eq boolean := false;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid() and is_active;
  if not found then raise exception 'ls_not_staff' using errcode = 'P0001'; end if;
  if hs.staff_role not in ('hospital_admin', 'emergency_coordinator') then
    raise exception 'ls_forbidden' using errcode = 'P0001';
  end if;

  select * into r from public.emergency_requests where id = p_request for update;
  if not found then raise exception 'ls_not_found' using errcode = 'P0001'; end if;
  if r.status in ('completed', 'cancelled') then raise exception 'ls_conflict' using errcode = 'P0001'; end if;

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

    select * into hr_state from public.hospital_readiness where hospital_id = hs.hospital_id for share;
    if not found or hr_state.updated_at is null or hr_state.acceptance_status not in ('accepting', 'limited') then
      raise exception 'ls_hospital_not_ready' using errcode = 'P0001';
    end if;
    if hr_state.temporary_overload then
      raise exception 'ls_hospital_overload' using errcode = 'P0001';
    end if;
    if not hr_state.ed_available then
      raise exception 'ls_hospital_ed_closed' using errcode = 'P0001';
    end if;
    if coalesce(hr_state.doctors_available, 0) < 1 then
      raise exception 'ls_hospital_no_doctors' using errcode = 'P0001';
    end if;

    -- Lock capacity row strictly FOR UPDATE to serialize concurrent bed claims
    select * into hc from public.hospital_capacity where hospital_id = hs.hospital_id for update;
    if not found or hc.updated_at is null then
      raise exception 'ls_hospital_no_beds' using errcode = 'P0001';
    end if;

    if r.priority = 'critical' or r.emergency_type = 'heart_breathing' then
      if r.emergency_type = 'heart_breathing' and coalesce(hc.icu_available, 0) >= 1 then
        v_bed_cat := 'icu';
      elsif coalesce(hc.emergency_available, 0) >= 1 then
        v_bed_cat := 'emergency';
      elsif coalesce(hc.icu_available, 0) >= 1 then
        v_bed_cat := 'icu';
      else
        raise exception 'ls_hospital_no_beds' using errcode = 'P0001';
      end if;
    else
      if coalesce(hc.emergency_available, 0) >= 1 then
        v_bed_cat := 'emergency';
      elsif coalesce(hc.general_available, 0) >= 1 then
        v_bed_cat := 'general';
      elsif coalesce(hc.icu_available, 0) >= 1 then
        v_bed_cat := 'icu';
      else
        raise exception 'ls_hospital_no_beds' using errcode = 'P0001';
      end if;
    end if;

    -- Check and lock matching equipment FOR UPDATE
    if r.priority = 'critical' or r.emergency_type = 'heart_breathing' then
      if not hr_state.oxygen_ready or not hr_state.equipment_ready then
        raise exception 'ls_hospital_missing_equipment' using errcode = 'P0001';
      end if;
      select * into he
        from public.hospital_equipment
       where hospital_id = hs.hospital_id
         and category in ('oxygen', 'cardiac_monitor', 'defibrillator', 'ventilator')
         and status = 'available'
         and available_qty >= 1
       order by available_qty desc, name asc
       limit 1
       for update;
      if not found then
        raise exception 'ls_hospital_missing_equipment' using errcode = 'P0001';
      end if;
      v_eq_id := he.id;
    elsif r.emergency_type in ('burns_fire', 'accident_injury', 'pregnancy') then
      if not hr_state.equipment_ready then
        raise exception 'ls_hospital_missing_equipment' using errcode = 'P0001';
      end if;
      select exists(
        select 1 from public.hospital_equipment
         where hospital_id = hs.hospital_id
           and category in ('stretcher', 'oxygen', 'ventilator', 'cardiac_monitor')
      ) into v_has_tracked_eq;
      select * into he
        from public.hospital_equipment
       where hospital_id = hs.hospital_id
         and category in ('stretcher', 'oxygen', 'ventilator', 'cardiac_monitor')
         and status = 'available'
         and available_qty >= 1
       order by available_qty desc, name asc
       limit 1
       for update;
      if v_has_tracked_eq and not found then
        raise exception 'ls_hospital_missing_equipment' using errcode = 'P0001';
      end if;
      if found then
        v_eq_id := he.id;
      end if;
    else
      select * into he
        from public.hospital_equipment
       where hospital_id = hs.hospital_id
         and status = 'available'
         and available_qty >= 1
       order by available_qty desc, name asc
       limit 1
       for update;
      if found then
        v_eq_id := he.id;
      end if;
    end if;

    -- Checked only after specific staffing/bed/equipment validation so real bottlenecks are never hidden
    if not h.is_accepting_emergencies then
      raise exception 'ls_hospital_not_accepting' using errcode = 'P0001';
    end if;

    if exists (select 1 from public.hospital_responses where request_id = p_request and is_selected and hospital_id <> hs.hospital_id) then
      raise exception 'ls_hospital_already_selected' using errcode = 'P0001';
    end if;

    -- Atomically reserve 1 bed & 1 equipment unit
    if v_bed_cat = 'icu' then
      update public.hospital_capacity
         set icu_available = icu_available - 1,
             icu_occupied = icu_occupied + 1
       where hospital_id = hs.hospital_id and icu_available >= 1;
    elsif v_bed_cat = 'emergency' then
      update public.hospital_capacity
         set emergency_available = emergency_available - 1,
             emergency_occupied = emergency_occupied + 1
       where hospital_id = hs.hospital_id and emergency_available >= 1;
    else
      update public.hospital_capacity
         set general_available = general_available - 1,
             general_occupied = general_occupied + 1
       where hospital_id = hs.hospital_id and general_available >= 1;
    end if;

    if v_eq_id is not null then
      update public.hospital_equipment
         set available_qty = available_qty - 1,
             in_use_qty = in_use_qty + 1,
             status = case when available_qty - 1 <= 0 then 'in_use' else status end
       where id = v_eq_id and hospital_id = hs.hospital_id and available_qty >= 1;
    end if;

    update public.emergency_requests
       set reserved_bed_category = v_bed_cat,
           reserved_equipment_id = v_eq_id,
           reserved_at = now()
     where id = p_request;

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
      if t.hospital_id is null or t.hospital_id = hs.hospital_id then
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
          jsonb_build_object('hospital_id', hs.hospital_id, 'reserved_bed_category', v_bed_cat, 'reserved_equipment_id', v_eq_id));
  return resp;
end;
$$;

-- 6. Authorized Hospital Staff View of Emergency Patient Contacts (Strict Priority Order, Zero Public Exposure)
create or replace function public.hospital_get_patient_emergency_contacts(p_request uuid)
returns table (
  id uuid,
  name text,
  relationship text,
  phone text,
  priority_order integer
)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  hs public.hospital_staff;
  v_patient_id uuid;
begin
  select * into hs from public.hospital_staff where user_id = auth.uid() and is_active;
  if not found then
    raise exception 'ls_not_staff' using errcode = 'P0001';
  end if;

  select r.user_id into v_patient_id
    from public.emergency_requests r
   where r.id = p_request;
  if not found then
    raise exception 'ls_not_found' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.hospital_responses hr where hr.request_id = p_request and hr.hospital_id = hs.hospital_id
  ) and not exists (
    select 1 from public.trips t where t.request_id = p_request and t.hospital_id = hs.hospital_id
  ) and not exists (
    select 1 from public.emergency_requests er where er.id = p_request and er.receiving_hospital_id = hs.hospital_id
  ) then
    raise exception 'ls_hospital_not_notified' using errcode = 'P0001';
  end if;

  return query
    select ec.id, ec.name, coalesce(ec.relationship, 'Emergency Contact')::text, ec.phone, ec.priority_order
      from public.emergency_contacts ec
     where ec.user_id = v_patient_id::text
     order by ec.priority_order asc, ec.created_at asc;
end;
$$;

revoke all on function public.hospital_get_patient_emergency_contacts(uuid) from public, anon;
grant execute on function public.hospital_get_patient_emergency_contacts(uuid) to authenticated;
