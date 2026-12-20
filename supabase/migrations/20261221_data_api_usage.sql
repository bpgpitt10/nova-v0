-- Who uses the data API, and how much (Brian, 17 Dec 2026): one line per request, so the daily
-- findings can say whether anyone uses it enough to need a change (a daily cap, say). Never the data
-- itself: the account, which assistant (the sign-in's OAuth client, or a data key), what kind of data
-- was asked for, how many rows came back, and when. Kept 90 days.
--
-- Written inside the two entry points (data_api_me for sign-ins, data_api for keys), which run as
-- their owner, so assistant tokens (read-only everywhere else, 20261216_assistants_read_only) never
-- write to it themselves. A failed write never fails the read.

create table if not exists private.data_api_calls (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  -- The OAuth client (auth.oauth_clients.id) for an assistant sign-in, 'key' for a data key,
  -- 'looper' for a normal Looper sign-in.
  client text not null,
  resource text not null,
  rows_returned integer,
  called_at timestamptz not null default now()
);

create index if not exists data_api_calls_called_at on private.data_api_calls (called_at);
create index if not exists data_api_calls_user on private.data_api_calls (user_id, called_at);

revoke all on table private.data_api_calls from public, anon, authenticated;

create or replace function private.note_data_api_call(p_user uuid, p_client text, p_resource text, p_result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into private.data_api_calls (user_id, client, resource, rows_returned)
  values (p_user, p_client, left(coalesce(p_resource, ''), 40),
    case when jsonb_typeof(p_result -> 'rows') = 'array' then jsonb_array_length(p_result -> 'rows') else null end);
  -- 90 days, trimmed now and then rather than on every call.
  if random() < 0.02 then
    delete from private.data_api_calls where called_at < now() - interval '90 days';
  end if;
exception when others then
  null;
end $$;

revoke all on function private.note_data_api_call(uuid, text, text, jsonb) from public, anon, authenticated;

create or replace function public.data_api_me(p_resource text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'Sign in to The Looper first.');
  end if;
  v_result := private.data_api_rows(auth.uid(), p_resource, p_args);
  perform private.note_data_api_call(auth.uid(), coalesce(nullif(auth.jwt() ->> 'client_id', ''), 'looper'), p_resource, v_result);
  return v_result;
end $$;

revoke all on function public.data_api_me(text, jsonb) from public, anon;
grant execute on function public.data_api_me(text, jsonb) to authenticated;

create or replace function public.data_api(p_key text, p_resource text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_user uuid;
  v_result jsonb;
begin
  update data_api_keys set last_used_at = now(), use_count = use_count + 1
   where key_hash = private.data_api_hash(p_key) and revoked_at is null
   returning user_id into v_user;
  if v_user is null then
    return jsonb_build_object('error', 'That key is not valid or has been turned off.');
  end if;
  v_result := private.data_api_rows(v_user, p_resource, p_args);
  perform private.note_data_api_call(v_user, 'key', p_resource, v_result);
  return v_result;
end $$;

grant execute on function public.data_api(text, text, jsonb) to anon, authenticated;

-- For the daily findings: each account's use since a time, heaviest first, with the assistant's name.
create or replace function private.data_api_usage(p_since timestamptz)
returns table (user_id uuid, assistants text, requests bigint, rows_returned bigint, first_call timestamptz, last_call timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.user_id,
    string_agg(distinct coalesce(o.client_name, c.client), ', '),
    count(*), coalesce(sum(c.rows_returned), 0), min(c.called_at), max(c.called_at)
  from private.data_api_calls c
  left join auth.oauth_clients o on o.id::text = c.client
  where c.called_at >= p_since
  group by c.user_id
  order by count(*) desc
$$;

revoke all on function private.data_api_usage(timestamptz) from public, anon, authenticated;
