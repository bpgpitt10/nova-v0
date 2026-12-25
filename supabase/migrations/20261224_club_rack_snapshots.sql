-- The club rack camera test (24 Dec 2026): snapshots a player chooses to send so the detector can be
-- tuned on real racks and lighting. Off unless the player turns it on; it turns itself off after five
-- sessions that had calls in them; the player can delete everything they sent.
--
-- What is stored: the setup photo and one picture per call (a short burst of small frames), both
-- cropped to the area around the rack on the phone before upload. No video, no sound.

create table if not exists public.club_rack_sharing (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default false,
  -- Sessions sent since the player last said yes. Five turns it off.
  sessions_sent integer not null default 0,
  -- 'player' | 'five-sessions': who turned it off last.
  ended_by text,
  enabled_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.club_rack_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  email text,
  created_at timestamptz not null default now(),
  device text,
  detector text,
  -- Camera size, which camera, the clubs and where each was marked, the crop sent.
  setup jsonb not null,
  setup_photo_path text,
  calls integer not null default 0,
  wrong integer not null default 0,
  missed integer not null default 0,
  -- Counted toward the five once it has three calls.
  counted boolean not null default false,
  -- Sent one call at a time by hand, with sharing off: never counted.
  by_hand boolean not null default false
);
create index if not exists club_rack_sessions_user on public.club_rack_sessions (user_id, created_at desc);

create table if not exists public.club_rack_events (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.club_rack_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  n integer not null,
  at timestamptz not null default now(),
  club text not null,
  -- 'out' | 'back' | 'missed'
  kind text not null,
  guess boolean not null default false,
  score real,
  wrong boolean not null default false,
  out_before text[] not null default '{}',
  -- How the picture is laid out: tiles, their size, the time between frames.
  frames jsonb,
  image_path text,
  unique (session_id, n)
);
create index if not exists club_rack_events_user on public.club_rack_events (user_id);

alter table public.club_rack_sharing enable row level security;
alter table public.club_rack_sessions enable row level security;
alter table public.club_rack_events enable row level security;

drop policy if exists "players own their club rack sharing" on public.club_rack_sharing;
create policy "players own their club rack sharing" on public.club_rack_sharing
  for all to authenticated
  using ((user_id = (select auth.uid())) and private.is_allowed_user())
  with check ((user_id = (select auth.uid())) and private.is_allowed_user());

drop policy if exists "players own their club rack sessions" on public.club_rack_sessions;
create policy "players own their club rack sessions" on public.club_rack_sessions
  for all to authenticated
  using ((user_id = (select auth.uid())) and private.is_allowed_user())
  with check ((user_id = (select auth.uid())) and private.is_allowed_user());

drop policy if exists "players own their club rack events" on public.club_rack_events;
create policy "players own their club rack events" on public.club_rack_events
  for all to authenticated
  using ((user_id = (select auth.uid())) and private.is_allowed_user())
  with check ((user_id = (select auth.uid())) and private.is_allowed_user());

drop policy if exists "admins read club rack sessions" on public.club_rack_sessions;
create policy "admins read club rack sessions" on public.club_rack_sessions
  for select to authenticated using (private.is_admin_user());

drop policy if exists "admins read club rack events" on public.club_rack_events;
create policy "admins read club rack events" on public.club_rack_events
  for select to authenticated using (private.is_admin_user());

-- Counting is done here, not on the phone, so the five-session stop can't be skipped.
create or replace function private.club_rack_count_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.club_rack_sessions;
begin
  update public.club_rack_sessions
    set calls = calls + (case when new.kind = 'missed' then 0 else 1 end),
        missed = missed + (case when new.kind = 'missed' then 1 else 0 end)
    where id = new.session_id
    returning * into s;
  if s.calls >= 3 and not s.counted and not s.by_hand then
    update public.club_rack_sessions set counted = true where id = s.id;
    update public.club_rack_sharing
      set sessions_sent = sessions_sent + 1,
          enabled = (sessions_sent + 1 < 5),
          ended_by = case when sessions_sent + 1 >= 5 then 'five-sessions' else ended_by end,
          updated_at = now()
      where user_id = s.user_id and enabled;
  end if;
  return new;
end;
$$;
revoke all on function private.club_rack_count_event() from public, anon, authenticated;

drop trigger if exists club_rack_events_count on public.club_rack_events;
create trigger club_rack_events_count
  after insert on public.club_rack_events
  for each row execute function private.club_rack_count_event();

create or replace function private.club_rack_count_wrong()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.wrong is distinct from old.wrong then
    update public.club_rack_sessions
      set wrong = wrong + (case when new.wrong then 1 else -1 end)
      where id = new.session_id;
  end if;
  return new;
end;
$$;
revoke all on function private.club_rack_count_wrong() from public, anon, authenticated;

drop trigger if exists club_rack_events_wrong on public.club_rack_events;
create trigger club_rack_events_wrong
  after update of wrong on public.club_rack_events
  for each row execute function private.club_rack_count_wrong();

-- The pictures: a private bucket, one folder per player (their user id), JPEG only, small files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-rack', 'club-rack', false, 700000, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "players add their club rack pictures" on storage.objects;
create policy "players add their club rack pictures" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'club-rack' and (storage.foldername(name))[1] = (select auth.uid())::text and private.is_allowed_user());

drop policy if exists "players see their club rack pictures" on storage.objects;
create policy "players see their club rack pictures" on storage.objects
  for select to authenticated
  using (bucket_id = 'club-rack' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin_user()));

drop policy if exists "players delete their club rack pictures" on storage.objects;
create policy "players delete their club rack pictures" on storage.objects
  for delete to authenticated
  using (bucket_id = 'club-rack' and (storage.foldername(name))[1] = (select auth.uid())::text);
