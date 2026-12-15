-- Chain Tracker database. Paste this whole file into Supabase > SQL Editor > New query, then Run.
-- Safe to run again: it only creates what is missing.

create extension if not exists pgcrypto;

-- People ---------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  phone text unique,                 -- WhatsApp number, digits only with country code, e.g. 919812345678
  link_code text,
  link_code_expires timestamptz,
  tz text not null default 'Asia/Kolkata',
  brief boolean not null default true, -- morning brief on WhatsApp
  wa_context jsonb not null default '[]'::jsonb, -- last few WhatsApp messages, so replies like "yes" make sense
  created_at timestamptz not null default now()
);

-- Families -------------------------------------------------------------
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Family',
  invite_code text not null unique default encode(gen_random_bytes(6), 'hex'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.family_members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);

-- Tasks: each task is a chain of steps -----------------------------------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,     -- who created / asked
  assignee_id uuid not null references auth.users(id) on delete cascade,  -- who does it
  title text not null,
  notes text not null default '',
  deadline date,
  priority smallint not null default 0 check (priority between 0 and 2),
  snooze_until date,
  done boolean not null default false,
  done_at timestamptz,
  steps jsonb not null default '[]'::jsonb,  -- [{id,text,kind:'do'|'wait',followUp,started,done,doneAt,nudges}]
  log jsonb not null default '[]'::jsonb,    -- [{ts,text,by}]
  amount text not null default '',
  src text,
  nudged_at timestamptz,
  nudged_by uuid,
  example boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_assignee on public.tasks(assignee_id) where not done;
create index if not exists tasks_owner on public.tasks(owner_id);

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch before update on public.tasks for each row execute function public.touch_updated_at();

-- Daily habits: tick a day when you did it; a weekly goal instead of a streak that can break
create table if not exists public.habits (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(title) between 1 and 60),
  emoji text not null default '✨',
  per_week smallint not null default 7 check (per_week between 1 and 7),
  days jsonb not null default '[]'::jsonb,   -- ['2026-12-14', ...] days it was done, newest last
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists habits_owner on public.habits(owner_id);
drop trigger if exists habits_touch on public.habits;
create trigger habits_touch before update on public.habits for each row execute function public.touch_updated_at();

-- WhatsApp message de-duplication (Meta can deliver the same message twice)
create table if not exists public.wa_seen (
  id text primary key,
  seen_at timestamptz not null default now()
);

alter table public.profiles add column if not exists wa_context jsonb not null default '[]'::jsonb;
alter table public.profiles add column if not exists cal_token text unique; -- secret for the private calendar feed

-- Helpers ----------------------------------------------------------------
create or replace function public.shares_family(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select a = b or exists (
    select 1 from family_members x join family_members y on x.family_id = y.family_id
    where x.user_id = a and y.user_id = b);
$$;

create or replace function public.is_member(f uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = f and user_id = auth.uid());
$$;

-- New sign-ups get a profile automatically
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(coalesce(new.email,''), '@', 1), ''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.create_family(fname text) returns public.families
language plpgsql security definer set search_path = public as $$
declare f families;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into families (name, created_by) values (coalesce(nullif(trim(fname), ''), 'Family'), auth.uid()) returning * into f;
  insert into family_members (family_id, user_id) values (f.id, auth.uid());
  return f;
end $$;

create or replace function public.join_family(code text) returns public.families
language plpgsql security definer set search_path = public as $$
declare f families;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into f from families where invite_code = lower(trim(code));
  if f.id is null then raise exception 'That invite link is not valid'; end if;
  insert into family_members (family_id, user_id) values (f.id, auth.uid()) on conflict do nothing;
  return f;
end $$;

create or replace function public.leave_family(f uuid) returns void
language sql security definer set search_path = public as $$
  delete from family_members where family_id = f and user_id = auth.uid();
$$;

-- A 6-digit code the user sends to the WhatsApp bot to link their number
create or replace function public.new_link_code() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  c := lpad((floor(random() * 1000000))::int::text, 6, '0');
  update profiles set link_code = c, link_code_expires = now() + interval '30 minutes' where id = auth.uid();
  return c;
end $$;

-- Make (or replace) the secret link for your calendar feed. Replacing it stops the old link working.
create or replace function public.new_cal_token() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  c := encode(gen_random_bytes(20), 'hex');
  update profiles set cal_token = c where id = auth.uid();
  return c;
end $$;

create or replace function public.unlink_whatsapp() returns void
language sql security definer set search_path = public as $$
  update profiles set phone = null where id = auth.uid();
$$;

-- Row level security: people only see their own tasks and their family's names
alter table public.profiles enable row level security;
alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.tasks enable row level security;
alter table public.wa_seen enable row level security;
alter table public.habits enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select using (shares_family(auth.uid(), id));
drop policy if exists "profiles update self" on public.profiles;
create policy "profiles update self" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "families read" on public.families;
create policy "families read" on public.families for select using (is_member(id));
drop policy if exists "families rename" on public.families;
create policy "families rename" on public.families for update using (is_member(id));

drop policy if exists "members read" on public.family_members;
create policy "members read" on public.family_members for select using (is_member(family_id));

drop policy if exists "tasks read" on public.tasks;
create policy "tasks read" on public.tasks for select using (owner_id = auth.uid() or assignee_id = auth.uid());
drop policy if exists "tasks insert" on public.tasks;
create policy "tasks insert" on public.tasks for insert with check (owner_id = auth.uid() and shares_family(auth.uid(), assignee_id));
drop policy if exists "tasks update" on public.tasks;
create policy "tasks update" on public.tasks for update
  using (owner_id = auth.uid() or assignee_id = auth.uid())
  with check ((owner_id = auth.uid() or assignee_id = auth.uid()) and shares_family(owner_id, assignee_id));
drop policy if exists "tasks delete" on public.tasks;
create policy "tasks delete" on public.tasks for delete using (owner_id = auth.uid());

drop policy if exists "habits own" on public.habits;
create policy "habits own" on public.habits for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Users may not change their own phone/link code directly (the bot sets those)
revoke update, select on public.profiles from authenticated, anon;
grant update (name, tz, brief) on public.profiles to authenticated;
grant select (id, name, created_at) on public.profiles to authenticated;

-- Your own settings, including whether WhatsApp is linked
create or replace function public.me() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', id, 'name', name, 'tz', tz, 'brief', brief,
    'calendar', cal_token,
    'whatsapp', case when phone is null then null else '+' || left(phone, 2) || ' •••• ' || right(phone, 4) end)
  from profiles where id = auth.uid();
$$;

-- Live updates in the app
do $$ begin
  alter publication supabase_realtime add table public.tasks;
exception when duplicate_object then null; end $$;

-- Newer Supabase projects don't give the API roles access to tables made in SQL. Row level security above still decides which rows each person sees.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;

-- Life area chosen by the person (null = guessed from the task's words)
alter table public.tasks add column if not exists area text;

-- The person's own task categories: [{n: name, h: hue}]
alter table public.profiles add column if not exists areas jsonb not null default '[]'::jsonb;

-- Meetings from your own calendar: its private address (only the server reads it), whether new events
-- come in on their own, and which events were already brought in (so deleted ones don't come back)
alter table public.profiles add column if not exists gcal_url text;
alter table public.profiles add column if not exists gcal_auto boolean not null default true;
alter table public.profiles add column if not exists gcal_seen jsonb not null default '[]'::jsonb;
alter table public.profiles add column if not exists gcal_synced timestamptz;

-- The broad table grant above re-opened every profile column; family members should only see names and categories
revoke select, update on public.profiles from authenticated, anon;
grant select (id, name, created_at, areas) on public.profiles to authenticated;
grant update (name, tz, brief, areas) on public.profiles to authenticated;

create or replace function public.me() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', id, 'name', name, 'tz', tz, 'brief', brief,
    'calendar', cal_token, 'gcal', gcal_url is not null, 'gcal_auto', gcal_auto, 'gcal_synced', gcal_synced,
    'whatsapp', case when phone is null then null else '+' || left(phone, 2) || ' •••• ' || right(phone, 4) end)
  from profiles where id = auth.uid();
$$;

-- Reminders to someone else about a task (e.g. "remind Shreyas about physio on Friday"):
-- {name, email, member, time 'HH:MM'|null, before bool, morning bool, invited 'ISO time'|null}
-- remind_sent is written only by the server: which reminders already went out ('YYYY-MM-DD:before' etc.)
alter table public.tasks add column if not exists remind jsonb;
alter table public.tasks add column if not exists remind_sent jsonb not null default '[]'::jsonb;

-- People you hand things to who aren't on Waffle: a name, optionally a WhatsApp number and email.
-- Private to the person who saved them. Steps refer to them by name (step.who).
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  phone text,
  email text,
  created_at timestamptz not null default now()
);
alter table public.contacts enable row level security;
drop policy if exists "contacts own" on public.contacts;
create policy "contacts own" on public.contacts for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on public.contacts to authenticated;
create index if not exists contacts_owner on public.contacts (owner_id);
