-- Rollback for Migration 010: restores pre-010 emergency acceptance, destination behavior,
-- and removes 010-specific columns and contact RPC cleanly.

revoke all on function public.hospital_get_patient_emergency_contacts(uuid) from authenticated;
drop function if exists public.hospital_get_patient_emergency_contacts(uuid);

drop index if exists public.emergency_contacts_user_prio_idx;
alter table public.emergency_contacts drop column if exists priority_order;

alter table public.users
  drop column if exists medical_notes,
  drop column if exists resting_heart_rate,
  drop column if exists weight_kg,
  drop column if exists height_cm,
  drop column if exists pin_code,
  drop column if exists state,
  drop column if exists city,
  drop column if exists home_address;

drop index if exists public.emergency_requests_receiving_hosp_idx;
revoke insert (receiving_hospital_id) on public.emergency_requests from authenticated;
alter table public.emergency_requests
  drop column if exists reserved_at,
  drop column if exists reserved_equipment_id,
  drop column if exists reserved_bed_category,
  drop column if exists receiving_hospital_id;
