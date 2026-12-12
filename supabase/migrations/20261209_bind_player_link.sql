-- Applied to production 9 Dec 2026 (Brian approved).
-- A link made from a typed GSPro name ('name:...') is locked to the GSPro profile itself the first time
-- that name hits a shot on the host's sim, so a later name change in GSPro doesn't break it. Either side
-- of the link may call it; only a name link can be bound, once.
create or replace function public.bind_player_link(p_link_id uuid, p_gspro_player_id text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_link public.player_links;
begin
  if not private.is_allowed_user() then return false; end if;
  if coalesce(trim(p_gspro_player_id), '') = '' or p_gspro_player_id like 'name:%' then return false; end if;
  select * into v_link from public.player_links
    where id = p_link_id and ended_at is null and (select auth.uid()) in (host_user_id, player_user_id)
    for update;
  if not found or v_link.gspro_player_id not like 'name:%' then return false; end if;
  -- That profile already belongs to another active link on this sim: leave both as they are.
  if exists (select 1 from public.player_links where host_user_id = v_link.host_user_id and ended_at is null
             and gspro_player_id = p_gspro_player_id and id <> v_link.id) then
    return false;
  end if;
  update public.player_links set gspro_player_id = p_gspro_player_id where id = v_link.id;
  -- The profile is the player's: their shots go to them, not the host.
  update public.gspro_players set verdict = 'not-mine', updated_at = now()
    where user_id = v_link.host_user_id and player_guid = p_gspro_player_id and verdict = 'mine';
  begin
    insert into public.gspro_players (user_id, player_guid, player_name, verdict)
    values (v_link.player_user_id, p_gspro_player_id, v_link.gspro_player_name, 'mine')
    on conflict (user_id, player_guid) do update set verdict = 'mine', updated_at = now();
  exception when others then
    null;
  end;
  return true;
end;
$$;
revoke all on function public.bind_player_link(uuid, text) from public, anon;
grant execute on function public.bind_player_link(uuid, text) to authenticated;
