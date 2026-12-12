-- Multiplayer phase 2: linked players on one sim (claude/multiplayer-plan-2026-12-02.md).
-- Applied to production 9 Dec 2026 (Brian approved).
--
-- A Looper player lets a host add them to rounds on the host's sim, once. While the link is active the
-- host's browser may:
--   - read the player's bag, quick bag, shot variants, range sessions and shots, course shots, course
--     rounds and putt details (what their picks are worked out from);
--   - save the player's course shots, rounds, putt details and Live Caddie records to the player's own
--     account.
-- It sees nothing else of theirs (profile, email, settings). Either side can end the link at any time.
-- Purely additive: existing rows and rules are untouched.

create table if not exists public.player_links (
  id uuid primary key default gen_random_uuid(),
  host_user_id uuid not null references auth.users (id) on delete cascade,
  player_user_id uuid not null references auth.users (id) on delete cascade,
  -- Which GSPro player on the host's sim is this player (GSPro's own id; 'name:...' when the round has none).
  gspro_player_id text not null,
  gspro_player_name text,
  -- The name the host sees for them (from GSPro, or what they typed when approving).
  display_name text,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint player_links_not_self check (host_user_id <> player_user_id)
);
comment on table public.player_links is 'Multiplayer phase 2: a Looper player lets a host add them to rounds on the host''s sim. Active while ended_at is null.';

create unique index if not exists player_links_one_active
  on public.player_links (host_user_id, player_user_id) where ended_at is null;
create unique index if not exists player_links_one_gspro_player
  on public.player_links (host_user_id, gspro_player_id) where ended_at is null;
create index if not exists player_links_player on public.player_links (player_user_id) where ended_at is null;

alter table public.player_links enable row level security;

drop policy if exists "either side reads player links" on public.player_links;
create policy "either side reads player links" on public.player_links
  for select to authenticated
  using (private.is_allowed_user() and (select auth.uid()) in (host_user_id, player_user_id));
-- Created only through claim_player_link (below); ended through end_player_link.

-- Codes a host shows on the sim (QR + short code). Ten minutes, one use.
create table if not exists public.player_link_codes (
  code text primary key,
  host_user_id uuid not null references auth.users (id) on delete cascade,
  host_name text,
  -- GSPro players in the host's current round, so the approver can say which one they are: [{id, name}]
  gspro_players jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz
);
alter table public.player_link_codes enable row level security;

drop policy if exists "hosts manage their link codes" on public.player_link_codes;
create policy "hosts manage their link codes" on public.player_link_codes
  for all to authenticated
  using (private.is_allowed_user() and host_user_id = (select auth.uid()))
  with check (private.is_allowed_user() and host_user_id = (select auth.uid()));

-- True while the signed-in user is an active host for `target`.
create or replace function private.is_linked_host(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.player_links pl
    where pl.host_user_id = (select auth.uid())
      and pl.player_user_id = target
      and pl.ended_at is null
  );
$$;
revoke all on function private.is_linked_host(uuid) from public;
grant execute on function private.is_linked_host(uuid) to authenticated;

-- A new code for the signed-in host.
create or replace function public.create_player_link_code(p_host_name text, p_gspro_players jsonb)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  i int;
begin
  if not private.is_allowed_user() then raise exception 'not allowed'; end if;
  delete from public.player_link_codes where host_user_id = (select auth.uid()) and (expires_at < now() or claimed_at is not null);
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.player_link_codes where code = v_code);
  end loop;
  insert into public.player_link_codes (code, host_user_id, host_name, gspro_players)
  values (v_code, (select auth.uid()), left(coalesce(p_host_name, ''), 60), coalesce(p_gspro_players, '[]'::jsonb));
  return v_code;
end;
$$;
revoke all on function public.create_player_link_code(text, jsonb) from public, anon;
grant execute on function public.create_player_link_code(text, jsonb) to authenticated;

-- What the approver sees for a code: the host's name and the round's GSPro players. Nothing else.
create or replace function public.peek_player_link_code(p_code text)
returns table (host_name text, gspro_players jsonb, expired boolean, own boolean)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select c.host_name, c.gspro_players,
         (c.expires_at < now() or c.claimed_at is not null) as expired,
         (c.host_user_id = (select auth.uid())) as own
  from public.player_link_codes c
  where private.is_allowed_user() and c.code = upper(trim(p_code));
$$;
revoke all on function public.peek_player_link_code(text) from public, anon;
grant execute on function public.peek_player_link_code(text) to authenticated;

-- The approver allows the link: "let <host> add me to rounds on their sim; I'm <GSPro player>".
create or replace function public.claim_player_link(p_code text, p_gspro_player_id text, p_gspro_player_name text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code public.player_link_codes;
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if not private.is_allowed_user() then raise exception 'not allowed'; end if;
  select * into v_code from public.player_link_codes where code = upper(trim(p_code)) for update;
  if not found or v_code.expires_at < now() or v_code.claimed_at is not null then
    raise exception 'code expired';
  end if;
  if v_code.host_user_id = v_me then raise exception 'that is your own code'; end if;
  if coalesce(trim(p_gspro_player_id), '') = '' then raise exception 'pick which GSPro player is you'; end if;
  -- One active link per pair and per GSPro player on that sim: a new approval replaces the old.
  update public.player_links set ended_at = now()
    where ended_at is null and host_user_id = v_code.host_user_id
      and (player_user_id = v_me or gspro_player_id = p_gspro_player_id);
  insert into public.player_links (host_user_id, player_user_id, gspro_player_id, gspro_player_name, display_name)
  values (v_code.host_user_id, v_me, p_gspro_player_id, left(p_gspro_player_name, 60), left(p_gspro_player_name, 60))
  returning id into v_id;
  update public.player_link_codes set claimed_by = v_me, claimed_at = now() where code = v_code.code;
  -- That GSPro player is now the approver's (their shots go to their account), not the host's.
  update public.gspro_players set verdict = 'not-mine', updated_at = now()
    where user_id = v_code.host_user_id and player_guid = p_gspro_player_id and verdict = 'mine';
  begin
    insert into public.gspro_players (user_id, player_guid, player_name, verdict)
    values (v_me, p_gspro_player_id, left(p_gspro_player_name, 60), 'mine')
    on conflict (user_id, player_guid) do update set verdict = 'mine', player_name = excluded.player_name, updated_at = now();
  exception when others then
    -- A third account already owns that GSPro player: the link stands; the claim is theirs to sort out.
    null;
  end;
  return v_id;
end;
$$;
revoke all on function public.claim_player_link(text, text, text) from public, anon;
grant execute on function public.claim_player_link(text, text, text) to authenticated;

-- Either side ends a link.
create or replace function public.end_player_link(p_link_id uuid)
returns void
language sql
security definer
set search_path = public, extensions
as $$
  update public.player_links set ended_at = now()
  where id = p_link_id and ended_at is null
    and (select auth.uid()) in (host_user_id, player_user_id)
    and private.is_allowed_user();
$$;
revoke all on function public.end_player_link(uuid) from public, anon;
grant execute on function public.end_player_link(uuid) to authenticated;

-- A linked host reads what the player's picks are worked out from.
do $$
declare t text;
begin
  foreach t in array array['bags', 'quick_bags', 'shot_variant_sets', 'sessions', 'shots',
                           'live_course_shots', 'live_course_rounds', 'live_putt_details'] loop
    execute format('drop policy if exists "linked host reads" on public.%I', t);
    execute format('create policy "linked host reads" on public.%I for select to authenticated
                    using (private.is_allowed_user() and private.is_linked_host(user_id))', t);
  end loop;
  -- ...and saves the player's own course shots, rounds, putt details and Live Caddie records to them.
  foreach t in array array['live_course_shots', 'live_course_rounds', 'live_putt_details', 'live_caddie_lineage_records'] loop
    execute format('drop policy if exists "linked host saves" on public.%I', t);
    execute format('create policy "linked host saves" on public.%I for insert to authenticated
                    with check (private.is_allowed_user() and private.is_linked_host(user_id))', t);
  end loop;
  -- Upserts: a retried save meets its own row (lineage records are sent again after a failed batch).
  foreach t in array array['live_course_shots', 'live_course_rounds', 'live_putt_details', 'live_caddie_lineage_records'] loop
    execute format('drop policy if exists "linked host updates" on public.%I', t);
    execute format('create policy "linked host updates" on public.%I for update to authenticated
                    using (private.is_allowed_user() and private.is_linked_host(user_id))
                    with check (private.is_allowed_user() and private.is_linked_host(user_id))', t);
  end loop;
end;
$$;
