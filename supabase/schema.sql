-- Wayfare database schema for Supabase.
-- Run once: Supabase dashboard -> SQL Editor -> New query -> paste this file -> Run.
-- Safe to re-run: every statement is idempotent.

-- People ---------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  display_name text
);
alter table public.profiles enable row level security;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill anyone who signed up before this ran.
insert into public.profiles (id, email, display_name)
select id, email, coalesce(raw_user_meta_data->>'full_name', split_part(email, '@', 1)) from auth.users
on conflict (id) do nothing;

-- Trips ----------------------------------------------------------------
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  start_date date,
  currency text not null default 'USD',
  days jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.trips enable row level security;

create table if not exists public.trip_members (
  trip_id uuid not null references public.trips on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
alter table public.trip_members enable row level security;

create table if not exists public.trip_invites (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  trip_id uuid not null references public.trips on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.trip_invites enable row level security;

-- The caller's role on a trip: 'owner', 'editor', 'viewer' or null.
create or replace function public.trip_role(t uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.trips where id = t and owner_id = auth.uid()) then 'owner'
    else (select role from public.trip_members where trip_id = t and user_id = auth.uid())
  end
$$;

-- Keep the owner fixed and stamp who changed a trip and when.
create or replace function public.trips_before_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.owner_id := old.owner_id;
  new.created_at := old.created_at;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists trips_before_update on public.trips;
create trigger trips_before_update before update on public.trips
  for each row execute function public.trips_before_update();

-- Policies -------------------------------------------------------------
drop policy if exists "trips: members read" on public.trips;
create policy "trips: members read" on public.trips for select to authenticated
  using (public.trip_role(id) is not null);
drop policy if exists "trips: create own" on public.trips;
create policy "trips: create own" on public.trips for insert to authenticated
  with check (owner_id = auth.uid());
drop policy if exists "trips: editors update" on public.trips;
create policy "trips: editors update" on public.trips for update to authenticated
  using (public.trip_role(id) in ('owner', 'editor'))
  with check (public.trip_role(id) in ('owner', 'editor'));
drop policy if exists "trips: owner deletes" on public.trips;
create policy "trips: owner deletes" on public.trips for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists "members: trip members read" on public.trip_members;
create policy "members: trip members read" on public.trip_members for select to authenticated
  using (public.trip_role(trip_id) is not null);
drop policy if exists "members: owner changes role" on public.trip_members;
create policy "members: owner changes role" on public.trip_members for update to authenticated
  using (public.trip_role(trip_id) = 'owner') with check (public.trip_role(trip_id) = 'owner');
drop policy if exists "members: owner removes or member leaves" on public.trip_members;
create policy "members: owner removes or member leaves" on public.trip_members for delete to authenticated
  using (public.trip_role(trip_id) = 'owner' or user_id = auth.uid());

drop policy if exists "invites: owner manages" on public.trip_invites;
create policy "invites: owner manages" on public.trip_invites for all to authenticated
  using (public.trip_role(trip_id) = 'owner') with check (public.trip_role(trip_id) = 'owner');

drop policy if exists "profiles: self and trip-mates" on public.profiles;
create policy "profiles: self and trip-mates" on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or exists (select 1 from public.trip_members m where m.user_id = profiles.id and public.trip_role(m.trip_id) is not null)
    or exists (select 1 from public.trips t where t.owner_id = profiles.id and public.trip_role(t.id) is not null)
  );
drop policy if exists "profiles: update self" on public.profiles;
create policy "profiles: update self" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Joining a trip from an invite link -------------------------------------
create or replace function public.accept_invite(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare inv public.trip_invites;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into inv from public.trip_invites where token = p_token;
  if inv is null then raise exception 'This invite link is no longer valid'; end if;
  if exists (select 1 from public.trips where id = inv.trip_id and owner_id = auth.uid()) then
    return inv.trip_id;
  end if;
  insert into public.trip_members (trip_id, user_id, role) values (inv.trip_id, auth.uid(), inv.role)
  on conflict (trip_id, user_id) do update
    set role = case when public.trip_members.role = 'editor' then 'editor' else excluded.role end;
  return inv.trip_id;
end $$;
revoke all on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;

-- Live updates -----------------------------------------------------------
do $$ begin
  alter publication supabase_realtime add table public.trips;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.trip_members;
exception when duplicate_object then null; end $$;
