-- Your data, live (11 Dec 2026). A player makes a personal key on the "Your data" page and
-- gives it to their own AI assistant or their own page. The key reads that player's data and
-- nothing else, and can't change anything.
--
-- Nothing here needs a secret outside the database: the web function calls data_api() with the
-- public key every visitor already has, and the player's key decides whose rows come back.
-- Only a hash of each key is stored.

create table if not exists public.data_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  key_hash text not null unique,
  key_hint text not null,
  label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  use_count bigint not null default 0,
  revoked_at timestamptz
);
create index if not exists data_api_keys_user on public.data_api_keys (user_id);
alter table public.data_api_keys enable row level security;
drop policy if exists "own data keys" on public.data_api_keys;
create policy "own data keys" on public.data_api_keys for select using (auth.uid() = user_id);

create schema if not exists private;

create or replace function private.data_api_hash(p_key text) returns text
language sql immutable as $$ select encode(sha256(convert_to(coalesce(p_key, ''), 'utf8')), 'hex') $$;

-- A new key for the signed-in player. The key itself is returned once and never stored.
create or replace function public.create_data_api_key(p_label text default null)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_user uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if v_user is null then raise exception 'Sign in first.'; end if;
  if (select count(*) from data_api_keys where user_id = v_user and revoked_at is null) >= 10 then
    raise exception 'You have 10 keys already. Turn one off first.';
  end if;
  v_key := 'looper_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into data_api_keys (user_id, key_hash, key_hint, label)
  values (v_user, private.data_api_hash(v_key), right(v_key, 4), nullif(left(trim(coalesce(p_label, '')), 60), ''))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'key', v_key);
end $$;

create or replace function public.revoke_data_api_key(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update data_api_keys set revoked_at = now() where id = p_id and user_id = auth.uid() and revoked_at is null;
$$;

-- Read one kind of data for the player the key belongs to.
--   p_args: { "since": iso time, "until": iso time, "limit": 1..2000 (default 500), "offset": n,
--             "round": gspro round id, "course": course key, "club": club, "type": record type }
-- Every statement below filters on the key's own user_id; the user_id column is never returned.
create or replace function public.data_api(p_key text, p_resource text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_user uuid;
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_limit int := least(greatest(coalesce(nullif(v_args->>'limit', '')::int, 500), 1), 2000);
  v_offset int := greatest(coalesce(nullif(v_args->>'offset', '')::int, 0), 0);
  v_since timestamptz := nullif(v_args->>'since', '')::timestamptz;
  v_until timestamptz := nullif(v_args->>'until', '')::timestamptz;
  v_round bigint := nullif(v_args->>'round', '')::bigint;
  v_course text := nullif(v_args->>'course', '');
  v_club text := nullif(v_args->>'club', '');
  v_type text := nullif(v_args->>'type', '');
  v_rows jsonb;
  v_total bigint;
begin
  perform set_config('statement_timeout', '8000', true);
  update data_api_keys set last_used_at = now(), use_count = use_count + 1
   where key_hash = private.data_api_hash(p_key) and revoked_at is null
   returning user_id into v_user;
  if v_user is null then
    return jsonb_build_object('error', 'That key is not valid or has been turned off.');
  end if;

  if p_resource = 'summary' then
    return jsonb_build_object(
      'range_shots', (select count(*) from shots where user_id = v_user),
      'range_sessions', (select count(*) from sessions where user_id = v_user),
      'rounds', (select count(*) from live_course_rounds where user_id = v_user),
      'course_shots', (select count(*) from live_course_shots where user_id = v_user),
      'putts', (select count(*) from live_putt_details where user_id = v_user),
      'caddie_records', (select count(*) from live_caddie_lineage_records where user_id = v_user),
      'first_shot_at', (select least((select min(captured_at) from shots where user_id = v_user),
                                     (select min(observed_at) from live_course_shots where user_id = v_user))),
      'latest_shot_at', (select greatest((select max(captured_at) from shots where user_id = v_user),
                                         (select max(observed_at) from live_course_shots where user_id = v_user))),
      'courses', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from (select distinct course_key c from live_course_rounds where user_id = v_user and course_key is not null) x));

  elsif p_resource = 'bag' then
    return jsonb_build_object(
      'bags', (select coalesce(jsonb_agg(to_jsonb(b) - 'user_id'), '[]'::jsonb) from bags b where user_id = v_user),
      'starting_bag', (select to_jsonb(q) - 'user_id' from quick_bags q where user_id = v_user),
      'shot_variants', (select to_jsonb(s) - 'user_id' from shot_variant_sets s where user_id = v_user));

  elsif p_resource = 'range_sessions' then
    select count(*) into v_total from sessions where user_id = v_user
      and (v_since is null or started_at >= v_since) and (v_until is null or started_at < v_until);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from sessions t where user_id = v_user
        and (v_since is null or started_at >= v_since) and (v_until is null or started_at < v_until)
      order by started_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'range_shots' then
    select count(*) into v_total from shots where user_id = v_user
      and (v_since is null or captured_at >= v_since) and (v_until is null or captured_at < v_until)
      and (v_club is null or club = v_club);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from shots t where user_id = v_user
        and (v_since is null or captured_at >= v_since) and (v_until is null or captured_at < v_until)
        and (v_club is null or club = v_club)
      order by captured_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'rounds' then
    select count(*) into v_total from live_course_rounds where user_id = v_user
      and (v_since is null or last_observed_at >= v_since) and (v_until is null or first_observed_at < v_until)
      and (v_course is null or course_key = v_course);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from live_course_rounds t where user_id = v_user
        and (v_since is null or last_observed_at >= v_since) and (v_until is null or first_observed_at < v_until)
        and (v_course is null or course_key = v_course)
      order by first_observed_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'course_shots' then
    select count(*) into v_total from live_course_shots where user_id = v_user
      and (v_since is null or observed_at >= v_since) and (v_until is null or observed_at < v_until)
      and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course)
      and (v_club is null or coalesce(actual_club, inferred_club) = v_club);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from live_course_shots t where user_id = v_user
        and (v_since is null or observed_at >= v_since) and (v_until is null or observed_at < v_until)
        and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course)
        and (v_club is null or coalesce(actual_club, inferred_club) = v_club)
      order by observed_at desc, global_shot_number desc limit v_limit offset v_offset) x;

  elsif p_resource = 'putts' then
    select count(*) into v_total from live_putt_details where user_id = v_user
      and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
      and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from live_putt_details t where user_id = v_user
        and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
        and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course)
      order by created_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'caddie_records' then
    select count(*) into v_total from live_caddie_lineage_records where user_id = v_user
      and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
      and (v_round is null or gspro_round_id = v_round) and (v_type is null or record_type = v_type);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from live_caddie_lineage_records t where user_id = v_user
        and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
        and (v_round is null or gspro_round_id = v_round) and (v_type is null or record_type = v_type)
      order by created_at desc limit v_limit offset v_offset) x;

  else
    return jsonb_build_object('error', 'Unknown kind of data: ' || coalesce(p_resource, '(none)'),
      'kinds', jsonb_build_array('summary', 'bag', 'range_sessions', 'range_shots', 'rounds', 'course_shots', 'putts', 'caddie_records'));
  end if;

  return jsonb_build_object('rows', v_rows, 'total', v_total, 'limit', v_limit, 'offset', v_offset,
    'more', v_offset + jsonb_array_length(v_rows) < v_total);
end $$;

revoke all on function public.create_data_api_key(text) from public, anon;
revoke all on function public.revoke_data_api_key(uuid) from public, anon;
grant execute on function public.create_data_api_key(text) to authenticated;
grant execute on function public.revoke_data_api_key(uuid) to authenticated;
grant execute on function public.data_api(text, text, jsonb) to anon, authenticated;
