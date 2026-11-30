-- A GSPro player belongs to one Looper account (Brian, 30 Nov 2026).
-- On a shared sim a second account auto-claimed the first account's player
-- ("Brian") from a solo round and took 2,773 of his shots. Claims by GSPro id
-- ('mine' rows) are now one per player; claims made from a name alone
-- ('name:...' keys, records with no GSPro id) are not covered, since names
-- repeat across sims.

-- Which of these GSPro ids another account already claims. Returns only the
-- ids, never who owns them.
create or replace function public.gspro_players_owned_elsewhere(guids text[])
returns setof text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select distinct gp.player_guid
  from public.gspro_players gp
  where private.is_allowed_user()
    and gp.verdict = 'mine'
    and gp.user_id <> (select auth.uid())
    and gp.player_guid = any (guids)
    and gp.player_guid not like 'name:%';
$$;

revoke all on function public.gspro_players_owned_elsewhere(text[]) from public;
revoke all on function public.gspro_players_owned_elsewhere(text[]) from anon;
grant execute on function public.gspro_players_owned_elsewhere(text[]) to authenticated;

-- Backstop: a second 'mine' for the same GSPro id is refused.
create or replace function private.gspro_player_single_owner()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if new.verdict = 'mine'
    and new.player_guid not like 'name:%'
    and exists (
      select 1 from public.gspro_players gp
      where gp.player_guid = new.player_guid
        and gp.verdict = 'mine'
        and gp.user_id <> new.user_id
    )
  then
    raise exception 'This GSPro player belongs to another Looper account.'
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.gspro_player_single_owner() from public;

drop trigger if exists gspro_players_single_owner on public.gspro_players;
create trigger gspro_players_single_owner
  before insert or update on public.gspro_players
  for each row execute function private.gspro_player_single_owner();
