-- Your data, by sign-in (15 Dec 2026). AI assistants (Claude, Gemini, ChatGPT) can sign a player
-- in with Supabase's OAuth server instead of a pasted key. The rows a key returns and the rows a
-- sign-in returns come from one function, so they can't drift apart:
--   private.data_api_rows(user, resource, args)  the reads, unchanged from the live data_api
--                                                (20261212_data_api_counts.sql, applied last on 12 Dec)
--   public.data_api(key, resource, args)         a key, as before (still counts the key's uses)
--   public.data_api_me(resource, args)           the signed-in player (auth.uid())
-- Read-only, the player's own rows only, as before.

create or replace function private.data_api_rows(p_user uuid, p_resource text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_user uuid := p_user;
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_limit int := least(greatest(coalesce(nullif(v_args->>'limit', '')::int, 500), 1), 2000);
  v_offset int := greatest(coalesce(nullif(v_args->>'offset', '')::int, 0), 0);
  v_since timestamptz := nullif(v_args->>'since', '')::timestamptz;
  v_until timestamptz := nullif(v_args->>'until', '')::timestamptz;
  v_round bigint := nullif(v_args->>'round', '')::bigint;
  v_course text := nullif(v_args->>'course', '');
  v_club text := nullif(v_args->>'club', '');
  v_type text := nullif(v_args->>'type', '');
  -- counts: 'true' = only rounds that count (and their shots), 'false' = only those that don't.
  v_counts boolean := case lower(coalesce(v_args->>'counts', '')) when 'true' then true when 'false' then false else null end;
  v_rows jsonb;
  v_total bigint;
  -- Each of the player's rounds as 'deleted', 'counts' or 'not', worked out once. A shot with no
  -- round row (the range inside GSPro, id -1) is 'not'.
  v_states jsonb := '{}'::jsonb;
begin
  perform set_config('statement_timeout', '8000', true);
  if v_user is null then
    return jsonb_build_object('error', 'No player.');
  end if;

  if p_resource in ('summary', 'course_shots', 'putts') then
    select coalesce(jsonb_object_agg(r.gspro_round_id::text,
      case when r.count_state = 'deleted' then 'deleted' when private.round_counts(r) then 'counts' else 'not' end), '{}'::jsonb)
    into v_states from live_course_rounds r where r.user_id = v_user;
  end if;

  if p_resource = 'summary' then
    return jsonb_build_object(
      'range_shots', (select count(*) from shots where user_id = v_user),
      'range_sessions', (select count(*) from sessions where user_id = v_user),
      'rounds', (select count(*) from live_course_rounds r where user_id = v_user and r.gspro_round_id >= 0 and r.count_state is distinct from 'deleted'),
      'rounds_that_count', (select count(*) from live_course_rounds r where user_id = v_user and r.count_state is distinct from 'deleted' and private.round_counts(r)),
      'course_shots', (select count(*) from live_course_shots s where s.user_id = v_user and coalesce(v_states->>((s.gspro_round_id)::text), 'not') is distinct from 'deleted'),
      'course_shots_in_rounds_that_count', (select count(*) from live_course_shots s where s.user_id = v_user and coalesce(v_states->>((s.gspro_round_id)::text), 'not') = 'counts'),
      'putts', (select count(*) from live_putt_details where user_id = v_user),
      'caddie_records', (select count(*) from live_caddie_lineage_records where user_id = v_user),
      'first_shot_at', (select least((select min(captured_at) from shots where user_id = v_user),
                                     (select min(observed_at) from live_course_shots where user_id = v_user))),
      'latest_shot_at', (select greatest((select max(captured_at) from shots where user_id = v_user),
                                         (select max(observed_at) from live_course_shots where user_id = v_user))),
      'courses', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from (select distinct course_key c from live_course_rounds where user_id = v_user and course_key is not null and count_state is distinct from 'deleted') x));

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
    select count(*) into v_total from live_course_rounds t where user_id = v_user
      and t.count_state is distinct from 'deleted'
      and (v_counts is null or private.round_counts(t) = v_counts)
      and (v_since is null or last_observed_at >= v_since) and (v_until is null or first_observed_at < v_until)
      and (v_course is null or course_key = v_course);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select (to_jsonb(t) - 'user_id' - 'looper_counts')
        || jsonb_build_object('counts', private.round_counts(t), 'counts_decided_by', private.round_counts_basis(t)) r
      from live_course_rounds t where user_id = v_user
        and t.count_state is distinct from 'deleted'
        and (v_counts is null or private.round_counts(t) = v_counts)
        and (v_since is null or last_observed_at >= v_since) and (v_until is null or first_observed_at < v_until)
        and (v_course is null or course_key = v_course)
      order by first_observed_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'course_shots' then
    select count(*) into v_total from live_course_shots where user_id = v_user
      and (v_since is null or observed_at >= v_since) and (v_until is null or observed_at < v_until)
      and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course)
      and (v_club is null or coalesce(actual_club, inferred_club) = v_club)
      and coalesce(v_states->>((gspro_round_id)::text), 'not') is distinct from 'deleted'
      and (v_counts is null or (coalesce(v_states->>((gspro_round_id)::text), 'not') = 'counts') = v_counts);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select (to_jsonb(t) - 'user_id') || jsonb_build_object('round_counts', coalesce(v_states->>((t.gspro_round_id)::text), 'not') = 'counts') r
      from live_course_shots t where user_id = v_user
        and coalesce(v_states->>((t.gspro_round_id)::text), 'not') is distinct from 'deleted'
        and (v_counts is null or (coalesce(v_states->>((t.gspro_round_id)::text), 'not') = 'counts') = v_counts)
        and (v_since is null or observed_at >= v_since) and (v_until is null or observed_at < v_until)
        and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course)
        and (v_club is null or coalesce(actual_club, inferred_club) = v_club)
      order by observed_at desc, global_shot_number desc limit v_limit offset v_offset) x;

  elsif p_resource = 'putts' then
    select count(*) into v_total from live_putt_details where user_id = v_user
      and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
      and (v_round is null or gspro_round_id = v_round) and (v_course is null or course_key = v_course)
      and coalesce(v_states->>((gspro_round_id)::text), 'not') is distinct from 'deleted'
      and (v_counts is null or (coalesce(v_states->>((gspro_round_id)::text), 'not') = 'counts') = v_counts);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select (to_jsonb(t) - 'user_id') || jsonb_build_object('round_counts', coalesce(v_states->>((t.gspro_round_id)::text), 'not') = 'counts') r
      from live_putt_details t where user_id = v_user
        and coalesce(v_states->>((t.gspro_round_id)::text), 'not') is distinct from 'deleted'
        and (v_counts is null or (coalesce(v_states->>((t.gspro_round_id)::text), 'not') = 'counts') = v_counts)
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

revoke all on function private.data_api_rows(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.data_api(p_key text, p_resource text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_user uuid;
begin
  update data_api_keys set last_used_at = now(), use_count = use_count + 1
   where key_hash = private.data_api_hash(p_key) and revoked_at is null
   returning user_id into v_user;
  if v_user is null then
    return jsonb_build_object('error', 'That key is not valid or has been turned off.');
  end if;
  return private.data_api_rows(v_user, p_resource, p_args);
end $$;

grant execute on function public.data_api(text, text, jsonb) to anon, authenticated;

create or replace function public.data_api_me(p_resource text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, private as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'Sign in to The Looper first.');
  end if;
  return private.data_api_rows(auth.uid(), p_resource, p_args);
end $$;

revoke all on function public.data_api_me(text, jsonb) from public, anon;
grant execute on function public.data_api_me(text, jsonb) to authenticated;
