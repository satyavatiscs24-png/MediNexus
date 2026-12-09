-- Rollback for Migration 009: Hospital Specialists Availability & Directory V2
drop function if exists public.list_hospitals_directory_v2();
drop policy if exists "hospital equipment delete own staff" on public.hospital_equipment;
revoke delete on public.hospital_equipment from authenticated;
drop table if exists public.hospital_specialists cascade;
