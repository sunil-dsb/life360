-- SafeCordon migration 0036: Expiring Live Location Links (BGeo-ready)
-- Run in Supabase Dashboard -> SQL Editor after 0035_insights_summary_rpc.sql.
-- Safe to re-run (idempotent constraints, IF NOT EXISTS, CREATE OR REPLACE).
--
-- What this does:
-- 1. Adds future-proof neutral age-gate fields on public.profiles
--    (birth_year, birth_month, age_verification_method, age_verified_at) plus
--    server-side locking RPCs (get_my_age_gate_status, set_my_birth_month_year).
-- 2. Creates public.live_links (stores SHA-256 token_hash only; raw token is
--    returned once at creation), public.live_link_viewers (hashed anonymous
--    viewer ids for unique viewer caps), and public.live_link_rate_limits.
-- 3. Locks RLS completely on all three tables (no direct client access).
-- 4. Adds authenticated RPCs: create_live_link (18+, TTL 15-480m, max 5 active,
--    max 10/hour), list_my_live_links, revoke_live_link.
-- 5. Adds service_role-only RPCs: get_public_live_link_state (minimal payload:
--    first name only, coordinates, accuracy, server ageSeconds, stale >180s,
--    remaining Haversine distance, arrived <=100m, viewer cap), has_active_live_link
--    (used by bgeo-ingest for 5-10s fast-pin updates without inflating history),
--    and check_live_link_rate_limit.
-- 6. Adds auto-revoke triggers when profiles.sharing_enabled turns false or
--    when a user leaves their last circle.
-- 7. Hooks prune_live_links into run_daily_retention (preserving 0023 tasks)
--    and extends export_my_data (preserving 0034 fields; never exports token_hash).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Neutral age-gate columns & helpers on public.profiles
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists birth_year smallint,
  add column if not exists birth_month smallint,
  add column if not exists age_verification_method text not null default 'unverified',
  add column if not exists age_verified_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_birth_year_range_chk'
  ) then
    alter table public.profiles
      add constraint profiles_birth_year_range_chk
      check (birth_year is null or (birth_year between 1900 and 2100));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_birth_month_range_chk'
  ) then
    alter table public.profiles
      add constraint profiles_birth_month_range_chk
      check (birth_month is null or (birth_month between 1 and 12));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_birth_pair_chk'
  ) then
    alter table public.profiles
      add constraint profiles_birth_pair_chk
      check ((birth_year is null) = (birth_month is null));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_age_method_chk'
  ) then
    alter table public.profiles
      add constraint profiles_age_method_chk
      check (
        age_verification_method in (
          'unverified',
          'self_declared',
          'parent_approved',
          'os_age_signal',
          'id_verified'
        )
      );
  end if;
end $$;

create schema if not exists private;

-- Conservative full-18 check: a person born in (birth_year, birth_month) is
-- guaranteed 18+ starting on the 1st of the following month 18 years later.
create or replace function private.is_user_adult(
  p_birth_year smallint,
  p_birth_month smallint,
  p_method text,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
immutable
as $$
declare
  v_today date := (p_now at time zone 'UTC')::date;
  v_adult_on date;
begin
  if p_birth_year is null or p_birth_month is null then
    return false;
  end if;
  if coalesce(p_method, 'unverified') = 'unverified' then
    return false;
  end if;
  if p_birth_year < 1900 or p_birth_year > 2100 or p_birth_month < 1 or p_birth_month > 12 then
    return false;
  end if;

  v_adult_on := (make_date(p_birth_year, p_birth_month, 1) + interval '18 years' + interval '1 month')::date;
  return v_today >= v_adult_on;
end $$;

revoke all on function private.is_user_adult(smallint, smallint, text, timestamptz)
  from public, anon, authenticated;

create or replace function private.haversine_distance_meters(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
returns double precision
language sql
immutable
as $$
  select 6371000.0 * 2.0 * asin(
    sqrt(
      least(
        1.0,
        power(sin(radians(p_lat2 - p_lat1) / 2.0), 2)
        + cos(radians(p_lat1))
          * cos(radians(p_lat2))
          * power(sin(radians(p_lng2 - p_lng1) / 2.0), 2)
      )
    )
  );
$$;

revoke all on function private.haversine_distance_meters(double precision, double precision, double precision, double precision)
  from public, anon, authenticated;

create or replace function public.get_my_age_gate_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select
    p.birth_year,
    p.birth_month,
    p.age_verification_method,
    p.age_verified_at
  into v_row
  from public.profiles p
  where p.id = v_uid;

  return jsonb_build_object(
    'hasBirthInfo', (v_row.birth_year is not null and v_row.birth_month is not null),
    'birthYear', v_row.birth_year,
    'birthMonth', v_row.birth_month,
    'method', coalesce(v_row.age_verification_method, 'unverified'),
    'verifiedAt', v_row.age_verified_at,
    'isAdult', private.is_user_adult(
      v_row.birth_year,
      v_row.birth_month,
      v_row.age_verification_method,
      now()
    )
  );
end $$;

grant execute on function public.get_my_age_gate_status() to authenticated;

create or replace function public.set_my_birth_month_year(
  p_birth_year integer,
  p_birth_month integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'UTC')::date;
  v_existing record;
  v_birth_date date;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_birth_year is null or p_birth_month is null then
    raise exception 'Enter both birth month and year.' using errcode = '22023';
  end if;
  if p_birth_year < 1900 or p_birth_year > extract(year from v_today)::integer then
    raise exception 'Enter a valid birth year.' using errcode = '22023';
  end if;
  if p_birth_month < 1 or p_birth_month > 12 then
    raise exception 'Enter a valid birth month.' using errcode = '22023';
  end if;

  v_birth_date := make_date(p_birth_year, p_birth_month, 1);
  if v_birth_date > v_today then
    raise exception 'Birth month and year cannot be in the future.' using errcode = '22023';
  end if;

  select p.birth_year, p.birth_month
  into v_existing
  from public.profiles p
  where p.id = v_uid
  for update;

  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;

  if v_existing.birth_year is not null or v_existing.birth_month is not null then
    raise exception 'AGE_LOCKED: Birth month and year are already saved and cannot be changed in the app.'
      using errcode = '22023';
  end if;

  update public.profiles
  set
    birth_year = p_birth_year::smallint,
    birth_month = p_birth_month::smallint,
    age_verification_method = 'self_declared',
    age_verified_at = now(),
    updated_at = now()
  where id = v_uid;

  return public.get_my_age_gate_status();
end $$;

grant execute on function public.set_my_birth_month_year(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Live links, unique viewers, and rate-limit tables
-- ---------------------------------------------------------------------------
create table if not exists public.live_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  destination_name text check (destination_name is null or char_length(destination_name) <= 80),
  destination_lat double precision check (destination_lat is null or (destination_lat between -90 and 90)),
  destination_lng double precision check (destination_lng is null or (destination_lng between -180 and 180)),
  max_viewers integer not null default 20 check (max_viewers between 1 and 100),
  ttl_minutes integer not null check (ttl_minutes between 15 and 480),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text check (
    revoked_reason is null or revoked_reason in (
      'manual',
      'sharing_paused',
      'left_all_circles',
      'account_deleted',
      'admin'
    )
  ),
  last_viewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint live_links_dest_pair_chk check ((destination_lat is null) = (destination_lng is null))
);

create index if not exists live_links_user_created_idx
  on public.live_links (user_id, created_at desc);

create index if not exists live_links_active_user_idx
  on public.live_links (user_id, expires_at)
  where revoked_at is null;

create index if not exists live_links_expires_idx
  on public.live_links (expires_at);

alter table public.live_links enable row level security;
revoke all on public.live_links from anon, authenticated;

create table if not exists public.live_link_viewers (
  link_id uuid not null references public.live_links (id) on delete cascade,
  viewer_hash text not null check (viewer_hash ~ '^[a-f0-9]{64}$'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (link_id, viewer_hash)
);

alter table public.live_link_viewers enable row level security;
revoke all on public.live_link_viewers from anon, authenticated;

create table if not exists public.live_link_rate_limits (
  bucket_key text primary key,
  hit_count integer not null default 1,
  window_expires_at timestamptz not null
);

create index if not exists live_link_rate_limits_expires_idx
  on public.live_link_rate_limits (window_expires_at);

alter table public.live_link_rate_limits enable row level security;
revoke all on public.live_link_rate_limits from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Authenticated create / list / revoke RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_live_link(
  p_ttl_minutes integer,
  p_destination_name text default null,
  p_destination_lat double precision default null,
  p_destination_lng double precision default null,
  p_max_viewers integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_profile record;
  v_active_count integer;
  v_recent_count integer;
  v_dest_name text;
  v_dest_lat double precision := p_destination_lat;
  v_dest_lng double precision := p_destination_lng;
  v_max_viewers integer := coalesce(p_max_viewers, 20);
  v_raw_token text;
  v_token_hash text;
  v_expires_at timestamptz;
  v_row public.live_links;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_ttl_minutes is null or p_ttl_minutes < 15 or p_ttl_minutes > 480 then
    raise exception 'Link duration must be between 15 minutes and 8 hours.' using errcode = '22023';
  end if;

  if v_max_viewers < 1 or v_max_viewers > 100 then
    raise exception 'Viewer limit must be between 1 and 100.' using errcode = '22023';
  end if;

  if (v_dest_lat is null) <> (v_dest_lng is null) then
    raise exception 'Destination requires both latitude and longitude.' using errcode = '22023';
  end if;

  if v_dest_lat is not null then
    if v_dest_lat < -90 or v_dest_lat > 90 or v_dest_lng < -180 or v_dest_lng > 180 then
      raise exception 'Destination coordinates are invalid.' using errcode = '22023';
    end if;
  end if;

  v_dest_name := nullif(btrim(coalesce(p_destination_name, '')), '');
  if v_dest_name is not null and char_length(v_dest_name) > 80 then
    v_dest_name := left(v_dest_name, 80);
  end if;
  if v_dest_lat is null then
    v_dest_name := null;
  end if;

  select
    p.sharing_enabled,
    p.birth_year,
    p.birth_month,
    p.age_verification_method
  into v_profile
  from public.profiles p
  where p.id = v_uid;

  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;

  if coalesce(v_profile.sharing_enabled, true) = false then
    raise exception 'SHARING_PAUSED: Turn on location sharing before creating a live link.'
      using errcode = '22023';
  end if;

  if v_profile.birth_year is null or v_profile.birth_month is null then
    raise exception 'AGE_UNVERIFIED: Please confirm your birth month and year first.'
      using errcode = '42501';
  end if;

  if not private.is_user_adult(
    v_profile.birth_year,
    v_profile.birth_month,
    v_profile.age_verification_method,
    now()
  ) then
    raise exception 'AGE_MINOR: Live location links are available for adults (18+) only.'
      using errcode = '42501';
  end if;

  -- Serialize concurrent creates per user so caps cannot race.
  perform pg_advisory_xact_lock(hashtext('live_link_create:' || v_uid::text));

  select count(*) into v_active_count
  from public.live_links ll
  where ll.user_id = v_uid
    and ll.revoked_at is null
    and ll.expires_at > now();

  if v_active_count >= 5 then
    raise exception 'MAX_ACTIVE_LINKS: You can have up to 5 active live links. Stop one before creating another.'
      using errcode = '22023';
  end if;

  select count(*) into v_recent_count
  from public.live_links ll
  where ll.user_id = v_uid
    and ll.created_at > now() - interval '1 hour';

  if v_recent_count >= 10 then
    raise exception 'RATE_LIMITED: Too many live links created recently. Please try again later.'
      using errcode = '22023';
  end if;

  v_raw_token := encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
  v_expires_at := now() + make_interval(mins => p_ttl_minutes);

  insert into public.live_links (
    user_id,
    token_hash,
    destination_name,
    destination_lat,
    destination_lng,
    max_viewers,
    ttl_minutes,
    expires_at
  )
  values (
    v_uid,
    v_token_hash,
    v_dest_name,
    v_dest_lat,
    v_dest_lng,
    v_max_viewers,
    p_ttl_minutes,
    v_expires_at
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'token', v_raw_token,
    'destinationName', v_row.destination_name,
    'destinationLat', v_row.destination_lat,
    'destinationLng', v_row.destination_lng,
    'ttlMinutes', v_row.ttl_minutes,
    'maxViewers', v_row.max_viewers,
    'viewerCount', 0,
    'expiresAt', v_row.expires_at,
    'createdAt', v_row.created_at
  );
end $$;

grant execute on function public.create_live_link(integer, text, double precision, double precision, integer)
  to authenticated;

create or replace function public.list_my_live_links()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', ll.id,
        'destinationName', ll.destination_name,
        'destinationLat', ll.destination_lat,
        'destinationLng', ll.destination_lng,
        'ttlMinutes', ll.ttl_minutes,
        'maxViewers', ll.max_viewers,
        'viewerCount', (
          select count(*)::integer
          from public.live_link_viewers lv
          where lv.link_id = ll.id
        ),
        'lastViewedAt', ll.last_viewed_at,
        'expiresAt', ll.expires_at,
        'createdAt', ll.created_at
      )
      order by ll.created_at desc
    )
    from public.live_links ll
    where ll.user_id = v_uid
      and ll.revoked_at is null
      and ll.expires_at > now()
  ), '[]'::jsonb);
end $$;

grant execute on function public.list_my_live_links() to authenticated;

create or replace function public.revoke_live_link(p_link_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  update public.live_links
  set
    revoked_at = now(),
    revoked_reason = 'manual'
  where id = p_link_id
    and user_id = v_uid
    and revoked_at is null;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end $$;

grant execute on function public.revoke_live_link(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Service-role-only helpers (Edge Functions only; never anon/authenticated)
-- ---------------------------------------------------------------------------
create or replace function public.has_active_live_link(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.live_links ll
    where ll.user_id = p_user_id
      and ll.revoked_at is null
      and ll.expires_at > now()
  );
$$;

revoke all on function public.has_active_live_link(uuid)
  from public, anon, authenticated;
grant execute on function public.has_active_live_link(uuid) to service_role;

create or replace function public.check_live_link_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_count integer;
begin
  if p_bucket_key is null or p_bucket_key = '' or p_limit < 1 or p_window_seconds < 1 then
    return false;
  end if;

  insert into public.live_link_rate_limits (bucket_key, hit_count, window_expires_at)
  values (p_bucket_key, 1, v_now + make_interval(secs => p_window_seconds))
  on conflict (bucket_key) do update
  set
    hit_count = case
      when public.live_link_rate_limits.window_expires_at <= v_now then 1
      else public.live_link_rate_limits.hit_count + 1
    end,
    window_expires_at = case
      when public.live_link_rate_limits.window_expires_at <= v_now
        then v_now + make_interval(secs => p_window_seconds)
      else public.live_link_rate_limits.window_expires_at
    end
  returning hit_count into v_count;

  return v_count <= p_limit;
end $$;

revoke all on function public.check_live_link_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_live_link_rate_limit(text, integer, integer)
  to service_role;

create or replace function public.get_public_live_link_state(
  p_token_hash text,
  p_viewer_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_now timestamptz := now();
  v_link public.live_links;
  v_profile record;
  v_loc record;
  v_viewer_exists boolean := false;
  v_viewer_count integer := 0;
  v_first_name text;
  v_age_seconds integer;
  v_distance_m double precision := null;
  v_arrived boolean := false;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into v_link
  from public.live_links
  where token_hash = p_token_hash;

  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_link.revoked_at is not null or v_link.expires_at <= v_now then
    return jsonb_build_object('status', 'ended');
  end if;

  select
    p.display_name,
    p.sharing_enabled,
    p.birth_year,
    p.birth_month,
    p.age_verification_method
  into v_profile
  from public.profiles p
  where p.id = v_link.user_id;

  if not found
     or coalesce(v_profile.sharing_enabled, true) = false
     or not private.is_user_adult(
       v_profile.birth_year,
       v_profile.birth_month,
       v_profile.age_verification_method,
       v_now
     ) then
    return jsonb_build_object('status', 'ended');
  end if;

  -- Unique viewer enforcement: existing registered viewers always keep access;
  -- only unseen viewers beyond max_viewers are blocked.
  if p_viewer_hash is not null and p_viewer_hash ~ '^[a-f0-9]{64}$' then
    select exists (
      select 1
      from public.live_link_viewers lv
      where lv.link_id = v_link.id
        and lv.viewer_hash = p_viewer_hash
    ) into v_viewer_exists;

    if v_viewer_exists then
      update public.live_link_viewers
      set last_seen_at = v_now
      where link_id = v_link.id
        and viewer_hash = p_viewer_hash;
    else
      perform pg_advisory_xact_lock(hashtext('live_link_view:' || v_link.id::text));

      select exists (
        select 1
        from public.live_link_viewers lv
        where lv.link_id = v_link.id
          and lv.viewer_hash = p_viewer_hash
      ) into v_viewer_exists;

      if not v_viewer_exists then
        select count(*)::integer into v_viewer_count
        from public.live_link_viewers lv
        where lv.link_id = v_link.id;

        if v_viewer_count >= v_link.max_viewers then
          return jsonb_build_object('status', 'viewer_limit');
        end if;

        insert into public.live_link_viewers (link_id, viewer_hash, first_seen_at, last_seen_at)
        values (v_link.id, p_viewer_hash, v_now, v_now)
        on conflict (link_id, viewer_hash) do update
        set last_seen_at = v_now;
      end if;
    end if;
  end if;

  -- Throttle last_viewed_at writes to reduce row churn during active polling.
  if v_link.last_viewed_at is null or v_link.last_viewed_at < v_now - interval '30 seconds' then
    update public.live_links
    set last_viewed_at = v_now
    where id = v_link.id;
  end if;

  v_first_name := nullif(split_part(btrim(coalesce(v_profile.display_name, '')), ' ', 1), '');
  if v_first_name is null then
    v_first_name := 'Someone';
  end if;

  select
    ll.lat,
    ll.lng,
    ll.accuracy_meters,
    ll.recorded_at
  into v_loc
  from public.live_locations ll
  where ll.user_id = v_link.user_id;

  if found and v_loc.lat is not null and v_loc.lng is not null then
    v_age_seconds := greatest(
      0,
      floor(extract(epoch from (v_now - v_loc.recorded_at)))::integer
    );

    if v_link.destination_lat is not null and v_link.destination_lng is not null then
      v_distance_m := round(
        private.haversine_distance_meters(
          v_loc.lat,
          v_loc.lng,
          v_link.destination_lat,
          v_link.destination_lng
        )::numeric,
        1
      )::double precision;
      v_arrived := v_distance_m <= 100.0;
    end if;
  end if;

  return jsonb_build_object(
    'status', 'active',
    'firstName', v_first_name,
    'expiresAt', v_link.expires_at,
    'serverTime', v_now,
    'destination', case
      when v_link.destination_lat is not null and v_link.destination_lng is not null then
        jsonb_build_object(
          'name', coalesce(v_link.destination_name, 'Destination'),
          'lat', v_link.destination_lat,
          'lng', v_link.destination_lng
        )
      else null
    end,
    'location', case
      when v_loc.lat is not null and v_loc.lng is not null then
        jsonb_build_object(
          'lat', v_loc.lat,
          'lng', v_loc.lng,
          'accuracyMeters', v_loc.accuracy_meters,
          'recordedAt', v_loc.recorded_at,
          'ageSeconds', v_age_seconds,
          'isStale', (v_age_seconds > 180)
        )
      else null
    end,
    'remainingDistanceM', v_distance_m,
    'arrived', v_arrived
  );
end $$;

revoke all on function public.get_public_live_link_state(text, text)
  from public, anon, authenticated;
grant execute on function public.get_public_live_link_state(text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Auto-revoke triggers (works identically for BGeo and expo-location)
-- ---------------------------------------------------------------------------
create or replace function private.revoke_live_links_on_sharing_pause()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(old.sharing_enabled, true) <> false and new.sharing_enabled = false then
    update public.live_links
    set
      revoked_at = now(),
      revoked_reason = 'sharing_paused'
    where user_id = new.id
      and revoked_at is null;
  end if;
  return new;
end $$;

drop trigger if exists trg_revoke_live_links_on_sharing_pause on public.profiles;
create trigger trg_revoke_live_links_on_sharing_pause
  after update of sharing_enabled on public.profiles
  for each row
  execute function private.revoke_live_links_on_sharing_pause();

create or replace function private.revoke_live_links_on_last_circle_leave()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.circle_members cm
    where cm.user_id = old.user_id
  ) then
    update public.live_links
    set
      revoked_at = now(),
      revoked_reason = 'left_all_circles'
    where user_id = old.user_id
      and revoked_at is null;
  end if;
  return old;
end $$;

drop trigger if exists trg_revoke_live_links_on_last_circle_leave on public.circle_members;
create trigger trg_revoke_live_links_on_last_circle_leave
  after delete on public.circle_members
  for each row
  execute function private.revoke_live_links_on_last_circle_leave();

-- ---------------------------------------------------------------------------
-- 6. Daily retention cleanup (preserves migration 0023 jobs)
-- ---------------------------------------------------------------------------
create or replace function public.prune_live_links(p_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 3650));
  v_deleted integer := 0;
begin
  delete from public.live_links
  where (revoked_at is not null and revoked_at < now() - make_interval(days => v_days))
     or (expires_at < now() - make_interval(days => v_days));
  get diagnostics v_deleted = row_count;

  delete from public.live_link_rate_limits
  where window_expires_at < now();

  return v_deleted;
end $$;

revoke all on function public.prune_live_links(integer)
  from public, anon, authenticated;

create or replace function public.run_daily_retention(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 3650));
  v_history integer := 0;
  v_notifications integer := 0;
  v_devices integer := 0;
  v_live_links integer := 0;
begin
  begin
    v_history := public.prune_location_history(v_days);
  exception when others then
    raise warning 'run_daily_retention: location history cleanup failed: %', sqlerrm;
  end;

  begin
    v_notifications := public.prune_user_notifications(v_days);
  exception when others then
    raise warning 'run_daily_retention: notification cleanup failed: %', sqlerrm;
  end;

  begin
    if to_regprocedure('public.prune_user_devices(integer)') is not null then
      execute 'select public.prune_user_devices($1)' into v_devices using v_days;
    end if;
  exception when others then
    raise warning 'run_daily_retention: device cleanup failed: %', sqlerrm;
  end;

  begin
    v_live_links := public.prune_live_links(v_days);
  exception when others then
    raise warning 'run_daily_retention: live link cleanup failed: %', sqlerrm;
  end;

  return jsonb_build_object(
    'days', v_days,
    'location_history_deleted', v_history,
    'user_notifications_deleted', v_notifications,
    'user_devices_deleted', v_devices,
    'live_links_deleted', v_live_links
  );
end $$;

revoke all on function public.run_daily_retention(integer)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. export_my_data: include age-gate metadata & live_links (never token_hash)
-- ---------------------------------------------------------------------------
create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'exported_at', now(),
    'retention_days', 30,
    'profile', (
      select jsonb_build_object(
        'id', p.id,
        'display_name', p.display_name,
        'phone', p.phone,
        'avatar_url', p.avatar_url,
        'sharing_enabled', p.sharing_enabled,
        'share_battery_enabled', coalesce(p.share_battery_enabled, true),
        'share_speed_enabled', coalesce(p.share_speed_enabled, true),
        'birth_year', p.birth_year,
        'birth_month', p.birth_month,
        'age_verification_method', p.age_verification_method,
        'age_verified_at', p.age_verified_at,
        'updated_at', p.updated_at
      )
      from public.profiles p
      where p.id = v_uid
    ),
    'circles', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'icon', c.icon,
          'role', cm.role,
          'location_sharing_enabled', cm.location_sharing_enabled,
          'joined_at', cm.joined_at,
          'created_at', c.created_at
        )
        order by cm.joined_at asc, c.created_at asc
      )
      from public.circle_members cm
      join public.circles c on c.id = cm.circle_id
      where cm.user_id = v_uid
    ), '[]'::jsonb),
    'places', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', pl.id,
          'circle_id', pl.circle_id,
          'name', pl.name,
          'lat', pl.lat,
          'lng', pl.lng,
          'radius_meters', pl.radius_meters,
          'created_by', pl.created_by,
          'created_at', pl.created_at,
          'assigned_to_all', pl.assigned_to_all,
          'assigned_member_ids', to_jsonb(private.place_assigned_member_ids(pl.id))
        )
        order by pl.created_at asc
      )
      from public.places pl
      where private.can_access_place(pl.id, v_uid)
    ), '[]'::jsonb),
    'emergency_contacts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', ec.id,
          'name', ec.name,
          'phone', ec.phone,
          'relationship', ec.relationship,
          'created_at', ec.created_at,
          'updated_at', ec.updated_at
        )
        order by ec.created_at asc, ec.id asc
      )
      from public.emergency_contacts ec
      where ec.user_id = v_uid
    ), '[]'::jsonb),
    'notification_preferences', (
      select jsonb_build_object(
        'place_alerts', np.place_alerts,
        'low_battery_alerts', np.low_battery_alerts,
        'quiet_hours_enabled', np.quiet_hours_enabled,
        'quiet_start', np.quiet_start,
        'quiet_end', np.quiet_end,
        'timezone', np.timezone,
        'updated_at', np.updated_at
      )
      from public.notification_preferences np
      where np.user_id = v_uid
    ),
    'devices', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'device_name', d.device_name,
          'platform', d.platform,
          'os_version', d.os_version,
          'app_version', d.app_version,
          'last_active_at', d.last_active_at,
          'revoked_at', d.revoked_at,
          'created_at', d.created_at
        )
        order by d.last_active_at desc, d.created_at desc
      )
      from public.user_devices d
      where d.user_id = v_uid
    ), '[]'::jsonb),
    'live_links', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', ll.id,
          'destination_name', ll.destination_name,
          'destination_lat', ll.destination_lat,
          'destination_lng', ll.destination_lng,
          'ttl_minutes', ll.ttl_minutes,
          'max_viewers', ll.max_viewers,
          'expires_at', ll.expires_at,
          'revoked_at', ll.revoked_at,
          'revoked_reason', ll.revoked_reason,
          'last_viewed_at', ll.last_viewed_at,
          'created_at', ll.created_at
        )
        order by ll.created_at desc
      )
      from public.live_links ll
      where ll.user_id = v_uid
    ), '[]'::jsonb),
    'live_location', (
      select jsonb_build_object(
        'lat', ll.lat,
        'lng', ll.lng,
        'battery_level', ll.battery_level,
        'is_charging', ll.is_charging,
        'accuracy_meters', ll.accuracy_meters,
        'speed_mps', ll.speed_mps,
        'recorded_at', ll.recorded_at,
        'updated_at', ll.updated_at
      )
      from public.live_locations ll
      where ll.user_id = v_uid
    ),
    'location_history', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'lat', lh.lat,
          'lng', lh.lng,
          'battery_level', lh.battery_level,
          'recorded_at', lh.recorded_at
        )
        order by lh.recorded_at asc, lh.id asc
      )
      from public.location_history lh
      where lh.user_id = v_uid
        and lh.recorded_at >= now() - interval '30 days'
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

grant execute on function public.export_my_data() to authenticated;
