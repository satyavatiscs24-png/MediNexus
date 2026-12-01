-- LifeSaver migration 001: users, roles, and automatic profile creation.
-- Run once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Safe to re-run: every statement is guarded.

-- 1. Roles ---------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum ('citizen', 'dispatcher', 'driver', 'hospital_staff', 'admin');
  end if;
end $$;

-- 2. Tables --------------------------------------------------------------
create table if not exists public.users (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text        not null check (char_length(trim(full_name)) between 2 and 100),
  email       text,
  phone       text        check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id     uuid            not null references public.users (id) on delete cascade,
  role        public.app_role not null,
  created_at  timestamptz     not null default now(),
  primary key (user_id, role)
);

create index if not exists user_roles_role_idx on public.user_roles (role);

-- 3. Keep updated_at fresh ------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists users_set_updated_at on public.users;
create trigger users_set_updated_at
  before update on public.users
  for each row execute function public.set_updated_at();

-- 4. Create a profile and the citizen role when someone signs up -----------
-- The role is ALWAYS 'citizen' here. It is never read from the sign-up metadata,
-- so nobody can make themselves an admin from the app.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta_name  text := nullif(trim(new.raw_user_meta_data ->> 'full_name'), '');
  meta_phone text := nullif(trim(coalesce(new.phone, new.raw_user_meta_data ->> 'phone')), '');
begin
  if meta_phone is not null and meta_phone !~ '^\+[0-9]{8,15}$' then
    meta_phone := null;
  end if;

  insert into public.users (id, full_name, email, phone)
  values (new.id, coalesce(meta_name, 'LifeSaver user'), new.email, meta_phone)
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'citizen')
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5. Row Level Security ---------------------------------------------------
alter table public.users      enable row level security;
alter table public.user_roles enable row level security;

drop policy if exists "users read own row" on public.users;
create policy "users read own row"
  on public.users for select
  to authenticated
  using (id = (select auth.uid()));

drop policy if exists "users update own row" on public.users;
create policy "users update own row"
  on public.users for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "users read own roles" on public.user_roles;
create policy "users read own roles"
  on public.user_roles for select
  to authenticated
  using (user_id = (select auth.uid()));

-- No insert/update/delete policies exist on user_roles, so the app cannot change roles.
-- Roles are granted by an administrator (service role or SQL editor) only.
-- Staff access to other people's rows is added in the admin phase, with audit logging.
