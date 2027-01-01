-- SafeCordon migration 0008: background health reporting + member tracking status
-- Run after 0001-0007. Safe to re-run.
--
-- What this does:
-- 1. Creates public.device_health (one latest row per user) so background tasks
--    can report whether tracking is actually running, even without movement.
-- 2. Adds public.report_device_health(p_health jsonb), writable only for auth.uid().
-- 3. Adds public.get_circle_member_status(p_circle_id uuid), a circle-member-only
--    API that returns tracking status:
--      live              recent location (<= 4 minutes; covers 3-min stationary heartbeat)
--      stale             location 4-10 minutes old
--      stopped_updating  explicit stop/pause, or service alive but no location >5m
--      offline           no fresh health report and no recent location
-- 4. Keeps raw device_health rows private to their owner.

create table if not exists public.device_health (
  user_id uuid primary key references auth.users(id) on delete cascade,
  device_id text,
  platform text,
  app_state text,
  tracking_state text not null default 'unknown'
    check (tracking_state in ('running', 'paused', 'permission_denied', 'service_stopped', 'unknown')),
  sampling_mode text
    check (sampling_mode is null or sampling_mode in ('moving', 'stationary')),
  foreground_service_running boolean not null default false,
  background_permission boolean not null default false,
  notifications_permission boolean not null default false,
  battery_optimization_exempt boolean,
  queue_depth integer not null default 0,
  dropped_count integer not null default 0,
  last_location_at timestamptz,
  last_upload_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  reported_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.device_health enable row level security;

drop policy if exists "device_health_select_own" on public.device_health;
create policy "device_health_select_own"
  on public.device_health for select
  to authenticated
  using (user_id = auth.uid());

revoke all on public.device_health from anon, authenticated;
grant select on public.device_health to authenticated;

create or replace function public.report_device_health(p_health jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_state text;
  v_mode text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_state := coalesce(nullif(p_health ->> 'trackingState', ''), 'unknown');
  if v_state not in ('running', 'paused', 'permission_denied', 'service_stopped', 'unknown') then
    v_state := 'unknown';
  end if;

  v_mode := nullif(p_health ->> 'samplingMode', '');
  if v_mode is not null and v_mode not in ('moving', 'stationary') then
    v_mode := null;
  end if;

  insert into public.device_health (
    user_id, device_id, platform, app_state, tracking_state, sampling_mode,
    foreground_service_running, background_permission, notifications_permission,
    battery_optimization_exempt, queue_depth, dropped_count,
    last_location_at, last_upload_at, last_success_at, last_error,
    reported_at, updated_at
  ) values (
    v_uid,
    nullif(p_health ->> 'deviceId', ''),
    nullif(p_health ->> 'platform', ''),
    nullif(p_health ->> 'appState', ''),
    v_state,
    v_mode,
    coalesce((p_health ->> 'foregroundServiceRunning')::boolean, false),
    coalesce((p_health ->> 'backgroundPermission')::boolean, false),
    coalesce((p_health ->> 'notificationsPermission')::boolean, false),
    nullif(p_health ->> 'batteryOptimizationExempt', '')::boolean,
    greatest(0, coalesce((p_health ->> 'queueDepth')::integer, 0)),
    greatest(0, coalesce((p_health ->> 'droppedCount')::integer, 0)),
    nullif(p_health ->> 'lastLocationAt', '')::timestamptz,
    nullif(p_health ->> 'lastUploadAt', '')::timestamptz,
    nullif(p_health ->> 'lastSuccessAt', '')::timestamptz,
    left(nullif(p_health ->> 'lastError', ''), 500),
    now(),
    now()
  )
  on conflict (user_id) do update set
    device_id = coalesce(excluded.device_id, public.device_health.device_id),
    platform = coalesce(excluded.platform, public.device_health.platform),
    app_state = coalesce(excluded.app_state, public.device_health.app_state),
    tracking_state = excluded.tracking_state,
    sampling_mode = coalesce(excluded.sampling_mode, public.device_health.sampling_mode),
    foreground_service_running = excluded.foreground_service_running,
    background_permission = excluded.background_permission,
    notifications_permission = excluded.notifications_permission,
    battery_optimization_exempt = coalesce(excluded.battery_optimization_exempt, public.device_health.battery_optimization_exempt),
    queue_depth = excluded.queue_depth,
    dropped_count = excluded.dropped_count,
    last_location_at = coalesce(excluded.last_location_at, public.device_health.last_location_at),
    last_upload_at = coalesce(excluded.last_upload_at, public.device_health.last_upload_at),
    last_success_at = coalesce(excluded.last_success_at, public.device_health.last_success_at),
    last_error = excluded.last_error,
    reported_at = now(),
    updated_at = now();

  return jsonb_build_object('reportedAt', now());
end $$;

revoke all on function public.report_device_health(jsonb) from public, anon;
grant execute on function public.report_device_health(jsonb) to authenticated;

create or replace function public.get_circle_member_status(p_circle_id uuid)
returns table (
  user_id uuid,
  display_name text,
  avatar_url text,
  lat double precision,
  lng double precision,
  battery_level integer,
  is_charging boolean,
  recorded_at timestamptz,
  updated_at timestamptz,
  last_health_at timestamptz,
  health_tracking_state text,
  sampling_mode text,
  tracking_status text,
  tracking_reason text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.circle_members cm
    where cm.circle_id = p_circle_id and cm.user_id = v_uid
  ) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;

  return query
  select
    cm.user_id,
    p.display_name,
    p.avatar_url,
    l.lat,
    l.lng,
    l.battery_level,
    coalesce(l.is_charging, false),
    l.recorded_at,
    l.updated_at,
    dh.reported_at as last_health_at,
    dh.tracking_state as health_tracking_state,
    dh.sampling_mode,
    case
      when coalesce(p.sharing_enabled, true) = false then 'stopped_updating'
      when dh.tracking_state in ('paused', 'permission_denied', 'service_stopped') then 'stopped_updating'
      when l.updated_at is not null and l.updated_at >= now() - interval '4 minutes' then 'live'
      -- Only classify "service alive but no location" when health itself is
      -- fresh. A phone that lost network has stale health and should move
      -- through stale -> offline, not show stopped_updating for 5-10 minutes.
      when dh.reported_at is not null and dh.reported_at >= now() - interval '3 minutes'
           and dh.tracking_state = 'running'
           and (l.updated_at is null or l.updated_at < now() - interval '5 minutes') then 'stopped_updating'
      when l.updated_at is not null and l.updated_at >= now() - interval '10 minutes' then 'stale'
      else 'offline'
    end as tracking_status,
    case
      when coalesce(p.sharing_enabled, true) = false then 'sharing_paused'
      when dh.tracking_state = 'paused' then 'sharing_paused'
      when dh.tracking_state = 'permission_denied' then 'permission_denied'
      when dh.tracking_state = 'service_stopped' then 'service_stopped'
      when dh.reported_at is not null and dh.reported_at >= now() - interval '3 minutes'
           and dh.tracking_state = 'running'
           and (l.updated_at is null or l.updated_at < now() - interval '5 minutes') then 'no_recent_location'
      else null
    end as tracking_reason
  from public.circle_members cm
  left join public.profiles p on p.id = cm.user_id
  left join public.live_locations l on l.user_id = cm.user_id
  left join public.device_health dh on dh.user_id = cm.user_id
  where cm.circle_id = p_circle_id;
end $$;

revoke all on function public.get_circle_member_status(uuid) from public, anon;
grant execute on function public.get_circle_member_status(uuid) to authenticated;
