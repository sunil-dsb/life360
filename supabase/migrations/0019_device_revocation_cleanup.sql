-- SafeCordon migration 0018: immediate push token cleanup on device revoke,
-- bulk sign-out of other sessions, live Realtime revocation, and retention pruning.
-- Run after 0006 and 0010. Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Live Realtime publication for user_devices (self-only SELECT RLS from 0006)
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.user_devices;
exception when duplicate_object then
  null;
when others then
  raise notice 'user_devices realtime publication skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Revocation RPCs (also stop push delivery immediately on revoked devices)
-- ---------------------------------------------------------------------------
create or replace function public.revoke_user_device(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_device_key text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select id, device_key into v_id, v_device_key
  from public.user_devices
  where id = p_device_id
    and user_id = v_uid
  for update;

  if not found then
    raise exception 'Device not found' using errcode = 'P0002';
  end if;

  update public.user_devices
  set revoked_at = coalesce(revoked_at, now())
  where id = p_device_id
    and user_id = v_uid;

  if v_device_key is not null and btrim(v_device_key) <> '' then
    delete from public.push_tokens
    where user_id = v_uid
      and device_id = v_device_key;
  end if;

  return true;
end $$;

create or replace function public.revoke_device_by_key(p_device_key text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_key text := btrim(coalesce(p_device_key, ''));
  v_revoked boolean := false;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if v_key = '' then
    return false;
  end if;

  update public.user_devices
  set revoked_at = coalesce(revoked_at, now())
  where user_id = v_uid
    and device_key = v_key;

  v_revoked := found;

  delete from public.push_tokens
  where user_id = v_uid
    and device_id = v_key;

  return v_revoked;
end $$;

create or replace function public.revoke_other_user_devices(p_current_device_key text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_key text := btrim(coalesce(p_current_device_key, ''));
  v_revoked_count integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if v_key = '' then
    raise exception 'Current device key is required' using errcode = '22023';
  end if;

  update public.user_devices
  set revoked_at = coalesce(revoked_at, now())
  where user_id = v_uid
    and revoked_at is null
    and device_key <> v_key;

  get diagnostics v_revoked_count = row_count;

  delete from public.push_tokens
  where user_id = v_uid
    and device_id is not null
    and device_id <> v_key;

  return v_revoked_count;
end $$;

grant execute on function public.revoke_user_device(uuid) to authenticated;
grant execute on function public.revoke_device_by_key(text) to authenticated;
grant execute on function public.revoke_other_user_devices(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Automatic 30-day table pruning for previously revoked device rows
-- ---------------------------------------------------------------------------
create or replace function public.prune_user_devices(p_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, coalesce(p_days, 30));
  v_deleted integer;
  v_total integer := 0;
begin
  loop
    delete from public.user_devices
    where id in (
      select id from public.user_devices
      where revoked_at is not null
        and revoked_at < now() - (v_days || ' days')::interval
      order by revoked_at
      limit 5000
    );
    get diagnostics v_deleted = row_count;
    v_total := v_total + v_deleted;
    exit when v_deleted = 0;
  end loop;
  return v_total;
end $$;

revoke all on function public.prune_user_devices(integer) from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'safecordon-devices-retention',
      '20 3 * * *',
      $cron$select public.prune_user_devices(30);$cron$
    );
  end if;
exception when others then
  raise notice 'user_devices cron schedule skipped: %', sqlerrm;
end $do$;
