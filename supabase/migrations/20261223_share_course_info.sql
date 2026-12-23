-- Multiplayer phase 2: a linked player's round on the host's sim shows its pars and shot map.
-- Their own devices may never have seen the course, so the host's row for it (name, pars, how GSPro's
-- positions sit on the map) is copied to their account. Only what theirs is missing is filled in, and
-- only while the link is active. Nothing about the host is in that row.
create or replace function public.share_course_info(p_player uuid, p_course_key text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not (private.is_allowed_user() and private.is_linked_host(p_player)) then
    raise exception 'Not linked to this player.' using errcode = '42501';
  end if;
  insert into public.live_course_info as theirs
    (user_id, course_key, course_name, pars, par_source, course_id, registration, style_keywords, altitude_ft)
  select p_player, mine.course_key, mine.course_name, mine.pars, mine.par_source, mine.course_id,
         mine.registration, mine.style_keywords, mine.altitude_ft
  from public.live_course_info mine
  where mine.user_id = (select auth.uid()) and mine.course_key = p_course_key
  on conflict (user_id, course_key) do update set
    course_name = coalesce(theirs.course_name, excluded.course_name),
    pars = case when theirs.pars = '{}'::jsonb then excluded.pars else theirs.pars end,
    par_source = case when theirs.pars = '{}'::jsonb then excluded.par_source else theirs.par_source end,
    course_id = case when theirs.registration is null then excluded.course_id else theirs.course_id end,
    registration = coalesce(theirs.registration, excluded.registration),
    style_keywords = coalesce(theirs.style_keywords, excluded.style_keywords),
    altitude_ft = coalesce(theirs.altitude_ft, excluded.altitude_ft),
    updated_at = now();
end;
$$;
comment on function public.share_course_info(uuid, text) is 'Multiplayer phase 2: copies the host''s course name, pars and map match to a linked player who lacks them.';
revoke all on function public.share_course_info(uuid, text) from public, anon;
grant execute on function public.share_course_info(uuid, text) to authenticated;
