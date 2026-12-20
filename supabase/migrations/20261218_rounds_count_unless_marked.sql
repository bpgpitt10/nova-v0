-- Every round counts unless it is marked as not counting (Brian, 15 Dec 2026: "You don't need any
-- signals for testing ... I'll just go in with count / doesn't count"). Looper no longer guesses which
-- rounds are tests, so its saved call (looper_counts) and the estimate are no longer used. The
-- practice range never counts; deleted rounds never count.

create or replace function private.round_counts(r public.live_course_rounds) returns boolean
language sql stable security definer set search_path = public, private as $$
  select case
    when r.gspro_round_id < 0 or r.course_key ~* 'range' then false
    when r.count_state in ('excluded', 'deleted') then false
    else true end
$$;

create or replace function private.round_counts_basis(r public.live_course_rounds) returns text
language sql stable as $$
  select case
    when r.count_state in ('counts', 'excluded') then 'player'
    else 'looper' end
$$;

revoke all on function private.round_counts(public.live_course_rounds) from public, anon, authenticated;
