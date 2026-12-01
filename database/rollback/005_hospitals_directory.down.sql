-- Rollback for migration 005_hospitals_directory.sql
drop function if exists public.list_hospitals_directory();
alter table public.hospitals drop column if exists emergency_available;
alter table public.hospitals drop column if exists specialties;
alter table public.hospitals drop column if exists trauma_level;
