-- SafeCordon migration 0006: User profile fields, avatars bucket, and signed-in devices registry
-- Run in Supabase Dashboard -> SQL Editor after 0001-0005. Safe to re-run.
--
-- What this does:
-- 1. Adds profiles.phone and profiles.updated_at plus update_my_profile() RPC.
-- 2. Creates public Storage bucket 'avatars' with per-user folder RLS (<user_id>/...).
-- 3. Creates public.user_devices + RLS + RPCs for device registration, active device list,
--    and remote sign-out (supports remote session revocation without self-reviving).

-- ---------------------------------------------------------------------------
-- 1. Profiles phone + updated_at + update_my_profile RPC
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists phone text,
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.update_my_profile(
  p_display_name text default null,
  p_phone text default null,
  p_clear_phone boolean default false,
  p_avatar_url text default null,
  p_clear_avatar boolean default false
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_phone text;
  v_avatar text;
  v_clear_phone boolean := coalesce(p_clear_phone, false);
  v_clear_avatar boolean := coalesce(p_clear_avatar, false);
  v_profile public.profiles;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_display_name is not null then
    v_name := btrim(p_display_name);
    if char_length(v_name) < 1 or char_length(v_name) > 50 then
      raise exception 'Display name must be between 1 and 50 characters' using errcode = '22023';
    end if;
  end if;

  if p_phone is not null then
    v_phone := btrim(p_phone);
    if v_phone = '' then
      v_clear_phone := true;
      v_phone := null;
    elsif v_phone !~ '^[+]?[0-9 ()-]{6,20}$' then
      raise exception 'Enter a valid phone number' using errcode = '22023';
    end if;
  end if;

  if p_avatar_url is not null then
    v_avatar := btrim(p_avatar_url);
    if v_avatar = '' then
      v_clear_avatar := true;
      v_avatar := null;
    elsif v_avatar !~* '^https?://' then
      raise exception 'Invalid avatar URL' using errcode = '22023';
    end if;
  end if;

  update public.profiles
  set
    display_name = coalesce(v_name, display_name),
    phone = case when v_clear_phone then null else coalesce(v_phone, phone) end,
    avatar_url = case when v_clear_avatar then null else coalesce(v_avatar, avatar_url) end,
    updated_at = now()
  where id = v_uid
  returning * into v_profile;

  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  return v_profile;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Storage bucket & RLS for profile avatars
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Public read avatars" on storage.objects;
create policy "Public read avatars"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "Users upload own avatars" on storage.objects;
create policy "Users upload own avatars"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users update own avatars" on storage.objects;
create policy "Users update own avatars"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users delete own avatars" on storage.objects;
create policy "Users delete own avatars"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- 3. Signed-in devices & active sessions registry (T-011)
-- ---------------------------------------------------------------------------
create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_key text not null,
  device_name text not null,
  platform text not null check (platform in ('android', 'ios', 'web', 'unknown')),
  os_version text,
  app_version text,
  last_active_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, device_key)
);

create index if not exists user_devices_user_active_idx
  on public.user_devices (user_id, last_active_at desc)
  where revoked_at is null;

alter table public.user_devices enable row level security;

drop policy if exists "Users read own devices" on public.user_devices;
create policy "Users read own devices"
  on public.user_devices for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users insert own devices" on public.user_devices;
create policy "Users insert own devices"
  on public.user_devices for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users update own devices" on public.user_devices;
create policy "Users update own devices"
  on public.user_devices for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users delete own devices" on public.user_devices;
create policy "Users delete own devices"
  on public.user_devices for delete
  to authenticated
  using (user_id = auth.uid());

create or replace function public.register_user_device(
  p_device_key text,
  p_device_name text,
  p_platform text,
  p_os_version text default null,
  p_app_version text default null,
  p_is_login boolean default false
)
returns public.user_devices
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_key text := btrim(coalesce(p_device_key, ''));
  v_name text := btrim(coalesce(p_device_name, ''));
  v_platform text := lower(btrim(coalesce(p_platform, 'unknown')));
  v_row public.user_devices;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if v_key = '' then
    raise exception 'Device key is required' using errcode = '22023';
  end if;

  if v_name = '' then
    v_name := 'Unknown device';
  end if;

  if v_platform not in ('android', 'ios', 'web', 'unknown') then
    v_platform := 'unknown';
  end if;

  select * into v_row
  from public.user_devices
  where user_id = v_uid
    and device_key = v_key
  for update;

  -- If another device remotely revoked this session, keep revoked_at set on
  -- passive launch/heartbeat checks so this device logs itself out cleanly.
  if found and v_row.revoked_at is not null and not coalesce(p_is_login, false) then
    return v_row;
  end if;

  insert into public.user_devices (
    user_id,
    device_key,
    device_name,
    platform,
    os_version,
    app_version,
    last_active_at,
    revoked_at
  )
  values (
    v_uid,
    v_key,
    left(v_name, 80),
    v_platform,
    nullif(left(btrim(coalesce(p_os_version, '')), 30), ''),
    nullif(left(btrim(coalesce(p_app_version, '')), 30), ''),
    now(),
    null
  )
  on conflict (user_id, device_key) do update
  set
    device_name = excluded.device_name,
    platform = excluded.platform,
    os_version = excluded.os_version,
    app_version = excluded.app_version,
    last_active_at = now(),
    revoked_at = null
  returning * into v_row;

  return v_row;
end $$;

create or replace function public.get_my_devices()
returns setof public.user_devices
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.user_devices
  where user_id = auth.uid()
    and revoked_at is null
  order by last_active_at desc, created_at desc;
$$;

create or replace function public.revoke_user_device(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select id into v_id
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

  return found;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.update_my_profile(text, text, boolean, text, boolean) to authenticated;
grant execute on function public.register_user_device(text, text, text, text, text, boolean) to authenticated;
grant execute on function public.get_my_devices() to authenticated;
grant execute on function public.revoke_user_device(uuid) to authenticated;
grant execute on function public.revoke_device_by_key(text) to authenticated;
