-- Warm-up swings on the Practice Range: flagged, kept out of the bag, deleted after 7 days unless kept.
alter table public.shots add column if not exists warmup boolean not null default false;

create or replace function public.delete_expired_warmup_shots() returns integer
language sql security definer set search_path = public as $$
  with gone as (
    delete from public.shots
    where warmup and not included and captured_at < now() - interval '7 days'
    returning 1
  )
  select count(*)::integer from gone;
$$;
revoke all on function public.delete_expired_warmup_shots() from public, anon, authenticated;

-- Nightly, 08:10 UTC. (The column above is already applied; the job is applied when this merges.)
create extension if not exists pg_cron;
select cron.schedule('delete-expired-warmup-shots', '10 8 * * *', $$select public.delete_expired_warmup_shots()$$);
