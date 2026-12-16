-- Rounds GSPro sent with no round id (-1, the id of its practice range) on a real course: the Rounds
-- page numbers each sitting as a round (src/lib/roundHistory.ts, splitSessionsWithoutRoundId, 16 Dec
-- 2026). The data API now does the same, so Your data and AI assistants see those rounds, their shots
-- and whether they count. The rule is the same: shots with round id -1 on a course whose key has no
-- "range", from GSPro (not Muni or Pureplay); one course with no gap over 2 hours; at least 3 holes.
-- The round's number is minus its first shot's time in seconds (one less for each earlier sitting
-- that started in the same second). The shots themselves are not changed.

create or replace function private.no_round_id_sittings(p_user uuid)
returns table (round_id bigint, course_key text, first_at timestamptz, last_at timestamptz, shots bigint)
language sql stable security definer set search_path = public, private as $$
  with loose as (
    select s.course_key, s.observed_at, s.hole_number,
      lag(s.observed_at) over w as prev_at, lag(s.course_key) over w as prev_course
    from live_course_shots s
    where s.user_id = p_user and s.gspro_round_id = -1 and s.course_key is not null and s.course_key !~* 'range'
      and s.observed_at is not null and coalesce(s.raw_metrics->>'sim', 'gspro') not in ('muni', 'pureplay')
    window w as (order by s.observed_at, s.global_shot_number)
  ), numbered as (
    select l.*, sum(case when l.prev_at is null or l.course_key is distinct from l.prev_course
        or l.observed_at - l.prev_at > interval '2 hours' then 1 else 0 end)
      over (order by l.observed_at rows between unbounded preceding and current row) as sitting
    from loose l
  ), sittings as (
    select n.sitting, min(n.course_key) as course_key, min(n.observed_at) as first_at, max(n.observed_at) as last_at, count(*) as shots
    from numbered n group by n.sitting having count(distinct n.hole_number) >= 3
  )
  select (-floor(extract(epoch from s.first_at)))::bigint
      - (row_number() over (partition by floor(extract(epoch from s.first_at)) order by s.sitting) - 1),
    s.course_key, s.first_at, s.last_at, s.shots
  from sittings s
$$;

revoke all on function private.no_round_id_sittings(uuid) from public, anon, authenticated;

-- The round a shot belongs to: its own round id, or the sitting Looper numbered for a -1 shot.
create or replace function private.data_api_shot_round(p_round bigint, p_course text, p_at timestamptz, p_sittings jsonb)
returns bigint language sql immutable as $$
  select case when p_round <> -1 or p_sittings is null or jsonb_array_length(p_sittings) = 0 then p_round
    else coalesce((select (e->>'round_id')::bigint from jsonb_array_elements(p_sittings) e
      where e->>'course_key' = p_course and p_at between (e->>'first_at')::timestamptz and (e->>'last_at')::timestamptz
      limit 1), p_round) end
$$;

revoke all on function private.data_api_shot_round(bigint, text, timestamptz, jsonb) from public, anon, authenticated;

-- Every round the API lists: the saved round rows (not the rows saved for a numbered sitting's
-- choice) and the numbered sittings, each with whether it counts.
create or replace function private.data_api_round_list(p_user uuid)
returns table (first_at timestamptz, last_at timestamptz, course_key text, counts boolean, row_data jsonb)
language sql stable security definer set search_path = public, private as $$
  select t.first_observed_at, t.last_observed_at, t.course_key, private.round_counts(t),
    (to_jsonb(t) - 'user_id' - 'looper_counts')
      || jsonb_build_object('counts', private.round_counts(t), 'counts_decided_by', private.round_counts_basis(t))
  from live_course_rounds t
  where t.user_id = p_user and t.count_state is distinct from 'deleted' and t.gspro_round_id > -1000000000
  union all
  select s.first_at, s.last_at, s.course_key, coalesce(r.count_state, '') <> 'excluded',
    jsonb_build_object('gspro_round_id', s.round_id, 'course_key', s.course_key,
      'first_observed_at', s.first_at, 'last_observed_at', s.last_at, 'shot_count', s.shots,
      'count_state', r.count_state, 'sim', 'gspro', 'hole_scores', null, 'round_settings', null,
      'numbered_by_looper', true,
      'counts', coalesce(r.count_state, '') <> 'excluded',
      'counts_decided_by', case when r.count_state in ('counts', 'excluded') then 'player' else 'looper' end)
  from private.no_round_id_sittings(p_user) s
  left join live_course_rounds r on r.user_id = p_user and r.gspro_round_id = s.round_id
  where r.count_state is distinct from 'deleted'
$$;

revoke all on function private.data_api_round_list(uuid) from public, anon, authenticated;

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
  -- Sittings Looper numbered (no_round_id_sittings), as a list, for the shots that belong to them.
  v_sittings jsonb := '[]'::jsonb;
begin
  perform set_config('statement_timeout', '8000', true);
  if v_user is null then
    return jsonb_build_object('error', 'No player.');
  end if;

  if p_resource in ('summary', 'course_shots', 'putts') then
    select coalesce(jsonb_object_agg(r.gspro_round_id::text,
      case when r.count_state = 'deleted' then 'deleted' when private.round_counts(r) then 'counts' else 'not' end), '{}'::jsonb)
    into v_states from live_course_rounds r where r.user_id = v_user;
    select coalesce(jsonb_agg(jsonb_build_object('round_id', s.round_id, 'course_key', s.course_key, 'first_at', s.first_at, 'last_at', s.last_at)), '[]'::jsonb)
    into v_sittings from private.no_round_id_sittings(v_user) s;
    -- A numbered sitting counts unless the player marked it; a saved row for it holds the choice.
    select v_states || coalesce(jsonb_object_agg(e->>'round_id',
      case v_states->>(e->>'round_id') when 'deleted' then 'deleted' when 'not' then
        (select case when r.count_state = 'excluded' then 'not' else 'counts' end from live_course_rounds r
          where r.user_id = v_user and r.gspro_round_id = (e->>'round_id')::bigint)
        else 'counts' end), '{}'::jsonb)
    into v_states from jsonb_array_elements(v_sittings) e;
  end if;

  if p_resource = 'summary' then
    return jsonb_build_object(
      'range_shots', (select count(*) from shots where user_id = v_user),
      'range_sessions', (select count(*) from sessions where user_id = v_user),
      'rounds', (select count(*) from private.data_api_round_list(v_user) l where (l.row_data->>'gspro_round_id')::bigint >= 0 or l.row_data ? 'numbered_by_looper'),
      'rounds_that_count', (select count(*) from private.data_api_round_list(v_user) l where l.counts),
      'course_shots', (select count(*) from live_course_shots s where s.user_id = v_user
        and coalesce(v_states->>(private.data_api_shot_round(s.gspro_round_id, s.course_key, s.observed_at, v_sittings)::text), 'not') is distinct from 'deleted'),
      'course_shots_in_rounds_that_count', (select count(*) from live_course_shots s where s.user_id = v_user
        and coalesce(v_states->>(private.data_api_shot_round(s.gspro_round_id, s.course_key, s.observed_at, v_sittings)::text), 'not') = 'counts'),
      'putts', (select count(*) from live_putt_details where user_id = v_user),
      'caddie_records', (select count(*) from live_caddie_lineage_records where user_id = v_user),
      'first_shot_at', (select least((select min(captured_at) from shots where user_id = v_user),
                                     (select min(observed_at) from live_course_shots where user_id = v_user))),
      'latest_shot_at', (select greatest((select max(captured_at) from shots where user_id = v_user),
                                         (select max(observed_at) from live_course_shots where user_id = v_user))),
      'courses', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from (select distinct l.course_key c from private.data_api_round_list(v_user) l where l.course_key is not null) x));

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
    select count(*) into v_total from private.data_api_round_list(v_user) l
      where (v_counts is null or l.counts = v_counts)
      and (v_since is null or l.last_at >= v_since) and (v_until is null or l.first_at < v_until)
      and (v_course is null or l.course_key = v_course);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select l.row_data
        || jsonb_build_object(
             'course_name', (select i.course_name from live_course_info i where i.user_id = v_user and i.course_key = l.course_key),
             'course_pars', (select i.pars from live_course_info i where i.user_id = v_user and i.course_key = l.course_key)) r
      from private.data_api_round_list(v_user) l
      where (v_counts is null or l.counts = v_counts)
        and (v_since is null or l.last_at >= v_since) and (v_until is null or l.first_at < v_until)
        and (v_course is null or l.course_key = v_course)
      order by l.first_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'course_shots' then
    -- round_id: the round the shot belongs to; for a -1 shot in a sitting Looper numbered, that sitting.
    select count(*) into v_total from (
      select t.*, private.data_api_shot_round(t.gspro_round_id, t.course_key, t.observed_at, v_sittings) as rid
      from live_course_shots t where t.user_id = v_user
        and (v_since is null or t.observed_at >= v_since) and (v_until is null or t.observed_at < v_until)
        and (v_course is null or t.course_key = v_course)
        and (v_club is null or coalesce(t.actual_club, t.inferred_club) = v_club)) t
      where (v_round is null or t.rid = v_round)
        and coalesce(v_states->>(t.rid::text), 'not') is distinct from 'deleted'
        and (v_counts is null or (coalesce(v_states->>(t.rid::text), 'not') = 'counts') = v_counts);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select (to_jsonb(t) - 'user_id' - 'rid') || jsonb_build_object('round_id', t.rid, 'round_counts', coalesce(v_states->>(t.rid::text), 'not') = 'counts') r
      from (
        select t.*, private.data_api_shot_round(t.gspro_round_id, t.course_key, t.observed_at, v_sittings) as rid
        from live_course_shots t where t.user_id = v_user
          and (v_since is null or t.observed_at >= v_since) and (v_until is null or t.observed_at < v_until)
          and (v_course is null or t.course_key = v_course)
          and (v_club is null or coalesce(t.actual_club, t.inferred_club) = v_club)) t
      where (v_round is null or t.rid = v_round)
        and coalesce(v_states->>(t.rid::text), 'not') is distinct from 'deleted'
        and (v_counts is null or (coalesce(v_states->>(t.rid::text), 'not') = 'counts') = v_counts)
      order by t.observed_at desc, t.global_shot_number desc limit v_limit offset v_offset) x;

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
    -- Picks and arms are written before GSPro's round is known, so most carry no round of their own:
    -- for a round, they are the ones its shots point at (15 Dec: 977 of 977 picks had no round).
    select count(*) into v_total from live_caddie_lineage_records t where user_id = v_user
      and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
      and (v_round is null or gspro_round_id = v_round or exists (
        select 1 from live_caddie_lineage_records a where a.user_id = v_user and a.record_type = 'shot_attempt'
          and a.gspro_round_id = v_round and (a.decision_id = t.id or a.shot_spec_id = t.id)))
      and (v_type is null or record_type = v_type);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from live_caddie_lineage_records t where user_id = v_user
        and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
        and (v_round is null or gspro_round_id = v_round or exists (
          select 1 from live_caddie_lineage_records a where a.user_id = v_user and a.record_type = 'shot_attempt'
            and a.gspro_round_id = v_round and (a.decision_id = t.id or a.shot_spec_id = t.id)))
        and (v_type is null or record_type = v_type)
      order by created_at desc limit v_limit offset v_offset) x;

  else
    return jsonb_build_object('error', 'Unknown kind of data: ' || coalesce(p_resource, '(none)'),
      'kinds', jsonb_build_array('summary', 'bag', 'range_sessions', 'range_shots', 'rounds', 'course_shots', 'putts', 'caddie_records'));
  end if;

  return jsonb_build_object('rows', v_rows, 'total', v_total, 'limit', v_limit, 'offset', v_offset,
    'more', v_offset + jsonb_array_length(v_rows) < v_total);
end $$;

revoke all on function private.data_api_rows(uuid, text, jsonb) from public, anon, authenticated;
