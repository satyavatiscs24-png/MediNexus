-- Rollback for Migration 011: removes patient pre-registration table, intake/preparation RPCs,
-- RLS helper function, medical timestamp trigger, and optional citizen demographic columns cleanly.
-- WARNING: Executing this rollback permanently deletes all rows in public.hospital_patient_preparations
-- and any values stored in public.users.{date_of_birth, gender, avatar_url, current_medications, medical_profile_updated_at}.

revoke all on function public.hospital_save_patient_preparation(uuid, jsonb) from authenticated;
drop function if exists public.hospital_save_patient_preparation(uuid, jsonb);

revoke all on function public.hospital_get_patient_intake(uuid) from authenticated;
drop function if exists public.hospital_get_patient_intake(uuid);

drop policy if exists "prep own accepted hospital staff" on public.hospital_patient_preparations;
drop trigger if exists hospital_patient_prep_updated_at on public.hospital_patient_preparations;
drop index if exists public.hosp_patient_prep_req_idx;
drop table if exists public.hospital_patient_preparations;

revoke all on function public.ls_can_manage_hospital_preparation(uuid, uuid) from authenticated;
drop function if exists public.ls_can_manage_hospital_preparation(uuid, uuid);

drop trigger if exists users_stamp_medical_updated_at on public.users;
drop function if exists public.ls_stamp_medical_profile_updated();

alter table public.users
  drop column if exists medical_profile_updated_at,
  drop column if exists current_medications,
  drop column if exists avatar_url,
  drop column if exists gender,
  drop column if exists date_of_birth;
