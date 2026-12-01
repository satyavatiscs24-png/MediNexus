-- Rollback for migration 006_privacy_contacts_preferences.sql
drop policy if exists "Users manage notification preferences" on public.notification_preferences;
drop policy if exists "Users manage own emergency contacts" on public.emergency_contacts;
alter table public.users drop column if exists language;
