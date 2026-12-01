-- LifeSaver migration 006: Privacy, language preference, ICE emergency contacts, and notification preferences (Phase 11).
-- Run once in the Supabase dashboard AFTER 001-005: SQL Editor > New query > paste > Run.
-- Safe to re-run: every statement is guarded. Undo with database/rollback/006_privacy_contacts_preferences.down.sql.

-- 1. User language & optional Medical ID columns -------------------------------------------------
alter table public.users add column if not exists language text not null default 'en' check (language in ('en', 'hi', 'kn'));
alter table public.users add column if not exists blood_group text default 'O+';
alter table public.users add column if not exists allergies text default 'None recorded';
alter table public.users add column if not exists chronic_conditions text default 'None';

-- 2. In-Case-of-Emergency (ICE) Contacts ----------------------------------------------------------
create table if not exists public.emergency_contacts (
  id           uuid default gen_random_uuid() primary key,
  user_id      text not null,
  name         text not null,
  relationship text default 'Emergency Contact',
  phone        text not null,
  created_at   timestamptz default timezone('utc'::text, now())
);
create index if not exists emergency_contacts_user_idx on public.emergency_contacts (user_id, created_at);

alter table public.emergency_contacts enable row level security;

drop policy if exists "Users manage own emergency contacts" on public.emergency_contacts;
create policy "Users manage own emergency contacts"
  on public.emergency_contacts for all to authenticated
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

-- 3. Notification Preferences ---------------------------------------------------------------------
create table if not exists public.notification_preferences (
  user_id           text primary key,
  trip_updates      boolean default true,
  emergency_alerts  boolean default true,
  health_reminders  boolean default true,
  sms_fallback      boolean default false,
  updated_at        timestamptz default timezone('utc'::text, now())
);

alter table public.notification_preferences enable row level security;

drop policy if exists "Users manage notification preferences" on public.notification_preferences;
create policy "Users manage notification preferences"
  on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

-- 4. Lock down table privileges: authenticated only (revoking any earlier anon grants) ------------
revoke all on public.emergency_contacts from anon;
revoke all on public.notification_preferences from anon;
revoke all on public.users from anon;
revoke all on public.emergency_requests from anon;

grant select, insert, update, delete on public.emergency_contacts to authenticated;
grant select, insert, update, delete on public.notification_preferences to authenticated;
