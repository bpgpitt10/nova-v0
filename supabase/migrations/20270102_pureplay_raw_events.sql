-- What Pureplay sent for a player's own round, beside the shots Looper reads out of it (Brian, 1 Jan 2027).
-- The shots were already in the cloud; the messages they came from stayed on the sim PC, so a mistake in
-- how Looper read them could only be put right there. One row a message. Other players' data is left out
-- before it is sent (src/pureplay/pureplayRaw.ts).
create table if not exists public.pureplay_round_events (
  user_id uuid not null,
  gspro_round_id bigint not null,
  store_id text not null,
  seq integer not null,
  received_at timestamptz,
  frame jsonb not null,
  primary key (user_id, gspro_round_id, store_id, seq),
  foreign key (user_id, gspro_round_id) references public.live_course_rounds (user_id, gspro_round_id) on delete cascade
);

alter table public.pureplay_round_events enable row level security;
revoke all on public.pureplay_round_events from anon;
grant select, insert, delete on public.pureplay_round_events to authenticated;

drop policy if exists "users own pureplay round events" on public.pureplay_round_events;
create policy "users own pureplay round events" on public.pureplay_round_events
  for all to authenticated
  using (user_id = (select auth.uid()) and private.is_allowed_user())
  with check (user_id = (select auth.uid()) and private.is_allowed_user());

drop policy if exists "assistant sign-ins read through the data API only" on public.pureplay_round_events;
create policy "assistant sign-ins read through the data API only" on public.pureplay_round_events
  as restrictive for all to authenticated
  using (coalesce((select (auth.jwt() ->> 'client_id')), '') = '')
  with check (coalesce((select (auth.jwt() ->> 'client_id')), '') = '');

-- A round deleted in Looper keeps its row (marked deleted) but not what was recorded of it.
create or replace function private.drop_pureplay_events_of_deleted_round()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.pureplay_round_events e
   where e.user_id = new.user_id and e.gspro_round_id = new.gspro_round_id;
  return null;
end $$;
revoke all on function private.drop_pureplay_events_of_deleted_round() from public, anon, authenticated;

drop trigger if exists drop_pureplay_events_of_deleted_round on public.live_course_rounds;
create trigger drop_pureplay_events_of_deleted_round
  after update of count_state on public.live_course_rounds
  for each row when (new.sim = 'pureplay' and new.count_state = 'deleted')
  execute function private.drop_pureplay_events_of_deleted_round();
