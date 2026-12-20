-- Assistant sign-ins are read-only (Brian, 15 Dec 2026).
--
-- Claude or Gemini signed in to The Looper through our OAuth server (the connector at /api/mcp)
-- hold a normal Looper access token with one extra claim, client_id. Normal Looper logins never
-- carry it (Supabase OAuth server docs: "(auth.jwt() ->> 'client_id') IS NULL -- Only direct user
-- sessions"). Assistants read through public.data_api_me, which runs as its owner and is not
-- touched by any of this. Everything else is closed to them:
--
-- 1. Every table in public gets a restrictive policy for signed-in tokens (assistant tokens are
--    always role authenticated): no rows for a token with a client_id, for reads and writes alike.
--    Restrictive policies are ANDed with the existing ones, so normal logins are unchanged, and
--    anon (the Insights quiz) isn't touched. The check is inline because anon can't use schema
--    private.
-- 2. private.is_allowed_user() answers false for them, which closes the four player-link
--    functions (and every policy that already asks it).
-- 3. The three writing functions that don't ask it get the same check.
--
-- A table added later needs the same policy (tools: see this file's loop).

create or replace function private.is_assistant_token()
returns boolean language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'client_id'), '') <> ''
$$;
grant execute on function private.is_assistant_token() to authenticated;

do $$
declare
  t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('drop policy if exists "assistant sign-ins read through the data API only" on public.%I', t.relname);
    execute format($p$create policy "assistant sign-ins read through the data API only" on public.%I
      as restrictive for all to authenticated
      using (coalesce((select auth.jwt() ->> 'client_id'), '') = '')
      with check (coalesce((select auth.jwt() ->> 'client_id'), '') = '')$p$, t.relname);
  end loop;
end $$;

create or replace function private.is_allowed_user()
returns boolean language sql stable security definer set search_path to 'public', 'extensions' as $function$
  select not private.is_assistant_token() and exists (
    select 1
    from public.allowed_users au
    where au.enabled = true
      and lower(au.email::text) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$function$;

create or replace function public.acknowledge_course_loads(request_ids uuid[])
returns integer language sql security definer set search_path to 'public' as $function$
  with done as (
    update public.course_load_requests
       set acknowledged_at = now()
     where id = any(request_ids)
       and requested_by = auth.uid()
       and finished_at is not null
       and acknowledged_at is null
       and not private.is_assistant_token()
    returning 1
  )
  select count(*)::integer from done;
$function$;

create or replace function public.create_data_api_key(p_label text default null::text)
returns jsonb language plpgsql security definer set search_path to 'public', 'private' as $function$
declare
  v_user uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if v_user is null then raise exception 'Sign in first.'; end if;
  if private.is_assistant_token() then raise exception 'Make keys on thelooper.golf/data.'; end if;
  if (select count(*) from data_api_keys where user_id = v_user and revoked_at is null) >= 10 then
    raise exception 'You have 10 keys already. Turn one off first.';
  end if;
  v_key := 'looper_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into data_api_keys (user_id, key_hash, key_hint, label)
  values (v_user, private.data_api_hash(v_key), right(v_key, 4), nullif(left(trim(coalesce(p_label, '')), 60), ''))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'key', v_key);
end $function$;

create or replace function public.revoke_data_api_key(p_id uuid)
returns void language sql security definer set search_path to 'public' as $function$
  update data_api_keys set revoked_at = now()
   where id = p_id and user_id = auth.uid() and revoked_at is null
     and not private.is_assistant_token();
$function$;
