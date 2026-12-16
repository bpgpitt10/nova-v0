-- Putts and Live Caddie records in rounds GSPro sent with no round id (20261219): GSPro saved them
-- under -1 too. Both carry GSPro's shot id, so they belong to the round of that shot: a putt is
-- listed with round_id (and round_counts) from its shot, and asking for caddie records of one of
-- these rounds returns the attempts and outcomes of its shots and the picks, arms and states they
-- point at. Rounds GSPro numbered are read exactly as before.

-- The round of the shot a -1 record points at; null when there is no such shot.
create or replace function private.data_api_record_round(p_user uuid, p_round bigint, p_shot text, p_sittings jsonb)
returns bigint language sql stable security definer set search_path = public, private as $$
  select case when p_round is distinct from -1 or p_shot is null then p_round
    else coalesce((select private.data_api_shot_round(s.gspro_round_id, s.course_key, s.observed_at, p_sittings)
      from live_course_shots s where s.user_id = p_user and s.gspro_round_id = -1 and s.shot_id = p_shot), p_round) end
$$;

revoke all on function private.data_api_record_round(uuid, bigint, text, jsonb) from public, anon, authenticated;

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
  -- Caddie records of a round Looper numbered: the ids that belong to it.
  v_record_ids uuid[];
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

  if p_resource = 'caddie_records' and v_round is not null and v_round <= -1000000000 then
    select coalesce(jsonb_agg(jsonb_build_object('round_id', s.round_id, 'course_key', s.course_key, 'first_at', s.first_at, 'last_at', s.last_at)), '[]'::jsonb)
    into v_sittings from private.no_round_id_sittings(v_user) s;
    -- Attempts and outcomes of the round's shots, and the picks, arms, states and attempts they name.
    with own as (
      select t.* from live_caddie_lineage_records t
      where t.user_id = v_user and t.gspro_round_id = -1 and t.gspro_shot_id is not null
        and private.data_api_record_round(v_user, t.gspro_round_id, t.gspro_shot_id, v_sittings) = v_round)
    select coalesce(array_agg(distinct x), '{}') into v_record_ids from (
      select id x from own
      union all select decision_id from own union all select shot_spec_id from own
      union all select state_id from own union all select attempt_id from own) y
    where x is not null;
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
    -- round_id: the round of the putt's shot (a putt GSPro saved under -1 in a round Looper numbered).
    select count(*) into v_total from (
      select t.*, private.data_api_record_round(v_user, t.gspro_round_id, t.shot_id, v_sittings) as rid
      from live_putt_details t where t.user_id = v_user
        and (v_since is null or t.created_at >= v_since) and (v_until is null or t.created_at < v_until)
        and (v_course is null or t.course_key = v_course)) t
      where (v_round is null or t.rid = v_round)
        and coalesce(v_states->>(t.rid::text), 'not') is distinct from 'deleted'
        and (v_counts is null or (coalesce(v_states->>(t.rid::text), 'not') = 'counts') = v_counts);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select (to_jsonb(t) - 'user_id' - 'rid') || jsonb_build_object('round_id', t.rid, 'round_counts', coalesce(v_states->>(t.rid::text), 'not') = 'counts') r
      from (
        select t.*, private.data_api_record_round(v_user, t.gspro_round_id, t.shot_id, v_sittings) as rid
        from live_putt_details t where t.user_id = v_user
          and (v_since is null or t.created_at >= v_since) and (v_until is null or t.created_at < v_until)
          and (v_course is null or t.course_key = v_course)) t
      where (v_round is null or t.rid = v_round)
        and coalesce(v_states->>(t.rid::text), 'not') is distinct from 'deleted'
        and (v_counts is null or (coalesce(v_states->>(t.rid::text), 'not') = 'counts') = v_counts)
      order by t.created_at desc limit v_limit offset v_offset) x;

  elsif p_resource = 'caddie_records' then
    -- Picks and arms are written before GSPro's round is known, so most carry no round of their own:
    -- for a round, they are the ones its shots point at (15 Dec: 977 of 977 picks had no round).
    select count(*) into v_total from live_caddie_lineage_records t where user_id = v_user
      and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
      and (v_round is null or (v_record_ids is not null and t.id = any(v_record_ids))
        or (v_record_ids is null and (gspro_round_id = v_round or exists (
        select 1 from live_caddie_lineage_records a where a.user_id = v_user and a.record_type = 'shot_attempt'
          and a.gspro_round_id = v_round and (a.decision_id = t.id or a.shot_spec_id = t.id)))))
      and (v_type is null or record_type = v_type);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
      select to_jsonb(t) - 'user_id' r from live_caddie_lineage_records t where user_id = v_user
        and (v_since is null or created_at >= v_since) and (v_until is null or created_at < v_until)
        and (v_round is null or (v_record_ids is not null and t.id = any(v_record_ids))
          or (v_record_ids is null and (gspro_round_id = v_round or exists (
          select 1 from live_caddie_lineage_records a where a.user_id = v_user and a.record_type = 'shot_attempt'
            and a.gspro_round_id = v_round and (a.decision_id = t.id or a.shot_spec_id = t.id)))))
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
