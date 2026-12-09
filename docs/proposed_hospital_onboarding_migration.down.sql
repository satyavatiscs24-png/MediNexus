-- Rollback for docs/proposed_hospital_onboarding_migration.sql (DO NOT EXECUTE AUTOMATICALLY)
drop function if exists public.register_hospital_application(jsonb);
drop index if exists public.hospitals_reg_number_uidx;
alter table public.hospitals drop column if exists registration_valid_until;
alter table public.hospitals drop column if exists issuing_authority;
alter table public.hospitals drop column if exists website;
alter table public.hospitals drop column if exists official_email;
alter table public.hospitals drop column if exists pin_code;
alter table public.hospitals drop column if exists state;
alter table public.hospitals drop column if exists hospital_type;
