-- SafeCordon migration 0034: Battery & speed sharing pause toggles
-- Run in Supabase Dashboard -> SQL Editor after 0033_sos_circle_context.sql.
-- Safe to re-run (IF NOT EXISTS, CREATE OR REPLACE, safe DROP before return-table change).
--
-- Product rules:
--   * Two global toggles on public.profiles:
--       share_battery_enabled boolean not null default true
--       share_speed_enabled   boolean not null default true
--   * When share_battery_enabled = false:
--       - ingest_location_batch stores null battery_level / charging state
--       - get_circle_member_status masks battery/charging for other members
--       - get_member_day_history masks past & live battery/charging for other members
--       - broadcast_live_location strips battery/charging
--       - evaluate_low_battery_alert stops emitting low_battery_events
--   * When share_speed_enabled = false:
--       - ingest_location_batch stores null speed_mps
--       - get_member_day_history masks past & live speed_mps for other members
--       - broadcast_live_location strips speed_mps
--       - Movement status ("On the move" / "Idle" / "At Place") continues to work
--   * Both flags are returned as battery_sharing_paused / speed_sharing_paused
--     so client UIs explicitly display "Battery paused" / "Speed paused".

-- ---------------------------------------------------------------------------
-- 1. Columns on public.profiles (default true for all existing and new users)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists share_battery_enabled boolean not null default true,
  add column if not exists share_speed_enabled boolean not null default true;

-- ---------------------------------------------------------------------------
-- 2. ingest_location_batch: mask battery/speed server-side when paused
--    (preserves all validation & columns from migration 0018)
-- ---------------------------------------------------------------------------
create or replace function public.ingest_location_batch(p_points jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rec record;
  v_count integer := 0;
  v_inserted integer := 0;
  v_latest_id uuid;
  v_latest_at timestamptz;
  v_latest_lat double precision;
  v_latest_lng double precision;
  v_latest_battery integer;
  v_latest_charging boolean;
  v_latest_accuracy double precision;
  v_latest_speed double precision;
  v_rows integer;
  v_share_battery boolean := true;
  v_share_speed boolean := true;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_points is null or jsonb_typeof(p_points) <> 'array' then
    raise exception 'p_points must be a JSON array' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(p_points);
  if v_count < 1 or v_count > 200 then
    raise exception 'Batch must contain between 1 and 200 points' using errcode = '22023';
  end if;

  select
    coalesce(p.share_battery_enabled, true),
    coalesce(p.share_speed_enabled, true)
  into v_share_battery, v_share_speed
  from public.profiles p
  where p.id = v_uid;

  v_share_battery := coalesce(v_share_battery, true);
  v_share_speed := coalesce(v_share_speed, true);

  for v_rec in
    select
      coalesce(nullif(p ->> 'pointId', '')::uuid, gen_random_uuid()) as point_id,
      (p ->> 'lat')::double precision as lat,
      (p ->> 'lng')::double precision as lng,
      nullif(p ->> 'batteryLevel', '')::integer as battery_level,
      coalesce((p ->> 'isCharging')::boolean, false) as is_charging,
      nullif(p ->> 'accuracy', '')::double precision as accuracy,
      nullif(p ->> 'speed', '')::double precision as speed,
      coalesce((p ->> 'recordedAt')::timestamptz, now()) as recorded_at
    from jsonb_array_elements(p_points) as p
  loop
    if v_rec.point_id is null then
      raise exception 'Each point needs a valid pointId UUID' using errcode = '22023';
    end if;
    if v_rec.lat is null or v_rec.lng is null
       or v_rec.lat < -90 or v_rec.lat > 90
       or v_rec.lng < -180 or v_rec.lng > 180 then
      raise exception 'Invalid coordinates' using errcode = '22023';
    end if;
    if v_rec.recorded_at > now() + interval '5 minutes'
       or v_rec.recorded_at < now() - interval '31 days' then
      raise exception 'recordedAt is outside the allowed window' using errcode = '22023';
    end if;
    if v_rec.battery_level is not null and (v_rec.battery_level < 0 or v_rec.battery_level > 100) then
      raise exception 'batteryLevel must be between 0 and 100' using errcode = '22023';
    end if;
  end loop;

  for v_rec in
    select
      coalesce(nullif(p ->> 'pointId', '')::uuid, gen_random_uuid()) as point_id,
      (p ->> 'lat')::double precision as lat,
      (p ->> 'lng')::double precision as lng,
      nullif(p ->> 'batteryLevel', '')::integer as battery_level,
      case
        when p ? 'isCharging' and nullif(p ->> 'isCharging', '') is not null
          then (p ->> 'isCharging')::boolean
        else null
      end as is_charging,
      nullif(p ->> 'accuracy', '')::double precision as accuracy,
      nullif(p ->> 'speed', '')::double precision as speed,
      coalesce((p ->> 'recordedAt')::timestamptz, now()) as recorded_at
    from jsonb_array_elements(p_points) as p
  loop
    insert into public.location_history
      (user_id, client_point_id, lat, lng, battery_level, speed_mps, accuracy_meters, is_charging, recorded_at)
    values
      (
        v_uid,
        v_rec.point_id,
        v_rec.lat,
        v_rec.lng,
        case when v_share_battery then v_rec.battery_level else null end,
        case when v_share_speed and v_rec.speed >= 0 and v_rec.speed < 200 then v_rec.speed else null end,
        case when v_rec.accuracy >= 0 and v_rec.accuracy < 10000 then v_rec.accuracy else null end,
        case when v_share_battery then v_rec.is_charging else null end,
        v_rec.recorded_at
      )
    on conflict (user_id, client_point_id) do nothing;
    get diagnostics v_rows = row_count;
    v_inserted := v_inserted + v_rows;
  end loop;

  select
    coalesce(nullif(p ->> 'pointId', '')::uuid, gen_random_uuid()),
    (p ->> 'lat')::double precision,
    (p ->> 'lng')::double precision,
    nullif(p ->> 'batteryLevel', '')::integer,
    coalesce((p ->> 'isCharging')::boolean, false),
    nullif(p ->> 'accuracy', '')::double precision,
    nullif(p ->> 'speed', '')::double precision,
    coalesce((p ->> 'recordedAt')::timestamptz, now())
  into
    v_latest_id, v_latest_lat, v_latest_lng, v_latest_battery,
    v_latest_charging, v_latest_accuracy, v_latest_speed, v_latest_at
  from jsonb_array_elements(p_points) as p
  order by coalesce((p ->> 'recordedAt')::timestamptz, now()) desc
  limit 1;

  insert into public.live_locations
    (user_id, lat, lng, battery_level, is_charging, accuracy_meters, speed_mps, recorded_at, updated_at)
  values
    (
      v_uid,
      v_latest_lat,
      v_latest_lng,
      case when v_share_battery then v_latest_battery else null end,
      case when v_share_battery then v_latest_charging else false end,
      v_latest_accuracy,
      case when v_share_speed then v_latest_speed else null end,
      v_latest_at,
      now()
    )
  on conflict (user_id) do update set
    lat = excluded.lat,
    lng = excluded.lng,
    battery_level = excluded.battery_level,
    is_charging = excluded.is_charging,
    accuracy_meters = excluded.accuracy_meters,
    speed_mps = excluded.speed_mps,
    recorded_at = excluded.recorded_at,
    updated_at = now()
  where excluded.recorded_at >= public.live_locations.recorded_at;

  return jsonb_build_object(
    'accepted', v_count,
    'inserted', v_inserted,
    'duplicates', v_count - v_inserted,
    'latestRecordedAt', v_latest_at,
    'serverTime', now()
  );
end $$;

revoke all on function public.ingest_location_batch(jsonb) from public, anon;
grant execute on function public.ingest_location_batch(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. broadcast_live_location: strip battery/speed & emit pause flags
-- ---------------------------------------------------------------------------
create or replace function public.broadcast_live_location()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle_id uuid;
  v_master_enabled boolean := true;
  v_share_battery boolean := true;
  v_share_speed boolean := true;
  v_payload jsonb;
begin
  select
    coalesce(p.sharing_enabled, true),
    coalesce(p.share_battery_enabled, true),
    coalesce(p.share_speed_enabled, true)
  into v_master_enabled, v_share_battery, v_share_speed
  from public.profiles p
  where p.id = new.user_id;

  if not coalesce(v_master_enabled, true) then
    return new;
  end if;

  v_share_battery := coalesce(v_share_battery, true);
  v_share_speed := coalesce(v_share_speed, true);

  v_payload := jsonb_build_object(
    'user_id', new.user_id,
    'lat', new.lat,
    'lng', new.lng,
    'battery_level', case when v_share_battery then new.battery_level else null end,
    'is_charging', case when v_share_battery then new.is_charging else false end,
    'accuracy_meters', new.accuracy_meters,
    'speed_mps', case when v_share_speed then new.speed_mps else null end,
    'battery_sharing_paused', (not v_share_battery),
    'speed_sharing_paused', (not v_share_speed),
    'recorded_at', new.recorded_at,
    'updated_at', new.updated_at
  );

  for v_circle_id in
    select cm.circle_id
    from public.circle_members cm
    where cm.user_id = new.user_id
      and cm.location_sharing_enabled = true
  loop
    begin
      perform realtime.send(
        v_payload,
        'location',
        'circle:' || v_circle_id::text || ':locations',
        true
      );
    exception when others then
      raise warning 'live location broadcast failed for circle %: %', v_circle_id, sqlerrm;
    end;
  end loop;

  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 4. broadcast_my_sharing_state: include battery/speed pause state
-- ---------------------------------------------------------------------------
create or replace function public.broadcast_my_sharing_state(p_paused boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_share_battery boolean := true;
  v_share_speed boolean := true;
  r record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if coalesce(p_paused, false) then
    delete from public.place_states where user_id = v_uid;
  end if;

  select
    coalesce(p.share_battery_enabled, true),
    coalesce(p.share_speed_enabled, true)
  into v_share_battery, v_share_speed
  from public.profiles p
  where p.id = v_uid;

  v_share_battery := coalesce(v_share_battery, true);
  v_share_speed := coalesce(v_share_speed, true);

  for r in
    select cm.circle_id, cm.location_sharing_enabled
    from public.circle_members cm
    where cm.user_id = v_uid
  loop
    begin
      perform realtime.send(
        jsonb_build_object(
          'userId', v_uid,
          'circleId', r.circle_id,
          'sharingPaused', (coalesce(p_paused, false) or not r.location_sharing_enabled),
          'batterySharingPaused', (not v_share_battery),
          'speedSharingPaused', (not v_share_speed),
          'updatedAt', now()
        ),
        'sharing_state',
        'circle:' || r.circle_id::text || ':sos',
        true
      );
    exception when others then
      raise warning 'sharing_state broadcast failed for circle %: %', r.circle_id, sqlerrm;
    end;
  end loop;
end $$;

revoke all on function public.broadcast_my_sharing_state(boolean)
  from public, anon, authenticated;
grant execute on function public.broadcast_my_sharing_state(boolean)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5. get_circle_member_status: mask battery & return battery/speed pause flags
-- ---------------------------------------------------------------------------
drop function if exists public.get_circle_member_status(uuid);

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
  tracking_reason text,
  battery_sharing_paused boolean,
  speed_sharing_paused boolean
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
    case
      when cm.user_id <> v_uid
           and (coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false)
        then null::double precision
      else l.lat
    end as lat,
    case
      when cm.user_id <> v_uid
           and (coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false)
        then null::double precision
      else l.lng
    end as lng,
    case
      when cm.user_id <> v_uid
           and (
             coalesce(p.sharing_enabled, true) = false
             or cm.location_sharing_enabled = false
             or coalesce(p.share_battery_enabled, true) = false
           )
        then null::integer
      else l.battery_level
    end as battery_level,
    case
      when cm.user_id <> v_uid
           and (
             coalesce(p.sharing_enabled, true) = false
             or cm.location_sharing_enabled = false
             or coalesce(p.share_battery_enabled, true) = false
           )
        then false
      else coalesce(l.is_charging, false)
    end as is_charging,
    case
      when cm.user_id <> v_uid
           and (coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false)
        then null::timestamptz
      else l.recorded_at
    end as recorded_at,
    case
      when cm.user_id <> v_uid
           and (coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false)
        then null::timestamptz
      else l.updated_at
    end as updated_at,
    dh.reported_at as last_health_at,
    dh.tracking_state as health_tracking_state,
    dh.sampling_mode,
    case
      when coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false then 'stopped_updating'
      when dh.tracking_state in ('paused', 'permission_denied', 'service_stopped') then 'stopped_updating'
      when l.updated_at is not null and l.updated_at >= now() - interval '4 minutes' then 'live'
      when dh.reported_at is not null and dh.reported_at >= now() - interval '3 minutes'
           and dh.tracking_state = 'running'
           and (l.updated_at is null or l.updated_at < now() - interval '5 minutes') then 'stopped_updating'
      when l.updated_at is not null and l.updated_at >= now() - interval '10 minutes' then 'stale'
      else 'offline'
    end as tracking_status,
    case
      when coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false then 'sharing_paused'
      when dh.tracking_state = 'paused' then 'sharing_paused'
      when dh.tracking_state = 'permission_denied' then 'permission_denied'
      when dh.tracking_state = 'service_stopped' then 'service_stopped'
      when dh.reported_at is not null and dh.reported_at >= now() - interval '3 minutes'
           and dh.tracking_state = 'running'
           and (l.updated_at is null or l.updated_at < now() - interval '5 minutes') then 'no_recent_location'
      else null
    end as tracking_reason,
    (coalesce(p.share_battery_enabled, true) = false) as battery_sharing_paused,
    (coalesce(p.share_speed_enabled, true) = false) as speed_sharing_paused
  from public.circle_members cm
  left join public.profiles p on p.id = cm.user_id
  left join public.live_locations l on l.user_id = cm.user_id
  left join public.device_health dh on dh.user_id = cm.user_id
  where cm.circle_id = p_circle_id;
end $$;

revoke all on function public.get_circle_member_status(uuid) from public, anon;
grant execute on function public.get_circle_member_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. get_member_day_history: mask past battery/speed for others when paused
-- ---------------------------------------------------------------------------
create or replace function public.get_member_day_history(
  p_user_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_circle_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_points jsonb;
  v_count integer := 0;
  v_first timestamptz;
  v_last timestamptz;
  v_share_battery boolean := true;
  v_share_speed boolean := true;
  v_mask_battery boolean := false;
  v_mask_speed boolean := false;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_user_id is null or p_start is null or p_end is null then
    raise exception 'Missing history range' using errcode = '22023';
  end if;

  if p_end <= p_start or p_end - p_start > interval '2 days' then
    raise exception 'Invalid history range' using errcode = '22023';
  end if;

  if p_user_id <> v_uid then
    if p_circle_id is not null then
      if not exists (
        select 1
        from public.circle_members mine
        join public.circle_members theirs on theirs.circle_id = mine.circle_id
        left join public.profiles tp on tp.id = theirs.user_id
        where mine.circle_id = p_circle_id
          and mine.user_id = v_uid
          and theirs.user_id = p_user_id
          and coalesce(tp.sharing_enabled, true) = true
          and theirs.location_sharing_enabled = true
      ) then
        raise exception 'Location sharing is paused for this circle' using errcode = '42501';
      end if;
    elsif not private.can_view_member_location(p_user_id) then
      raise exception 'Not allowed to view this member''s history' using errcode = '42501';
    end if;
  end if;

  select
    coalesce(p.share_battery_enabled, true),
    coalesce(p.share_speed_enabled, true)
  into v_share_battery, v_share_speed
  from public.profiles p
  where p.id = p_user_id;

  v_share_battery := coalesce(v_share_battery, true);
  v_share_speed := coalesce(v_share_speed, true);
  v_mask_battery := (p_user_id <> v_uid) and (not v_share_battery);
  v_mask_speed := (p_user_id <> v_uid) and (not v_share_speed);

  select
    coalesce(
      jsonb_agg(
        jsonb_build_array(
          lh.lat,
          lh.lng,
          floor(extract(epoch from lh.recorded_at) * 1000)::bigint,
          case when v_mask_battery then null else lh.battery_level end,
          case
            when v_mask_speed then null
            when lh.speed_mps is not null then round(lh.speed_mps::numeric, 2)
            else null
          end,
          case when lh.accuracy_meters is not null then round(lh.accuracy_meters::numeric, 1) else null end,
          case
            when v_mask_battery then null
            when lh.is_charging is null then null
            when lh.is_charging then 1
            else 0
          end
        )
        order by lh.recorded_at asc, lh.id asc
      ),
      '[]'::jsonb
    ),
    count(*)::integer,
    min(lh.recorded_at),
    max(lh.recorded_at)
  into v_points, v_count, v_first, v_last
  from public.location_history lh
  where lh.user_id = p_user_id
    and lh.recorded_at >= p_start
    and lh.recorded_at < p_end;

  return jsonb_build_object(
    'totalPoints', v_count,
    'firstAt', v_first,
    'lastAt', v_last,
    'batterySharingPaused', (not v_share_battery),
    'speedSharingPaused', (not v_share_speed),
    'points', v_points
  );
end $$;

revoke all on function public.get_member_day_history(uuid, timestamptz, timestamptz, uuid)
  from public, anon;
grant execute on function public.get_member_day_history(uuid, timestamptz, timestamptz, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 7. evaluate_low_battery_alert: stop creating low-battery alerts when paused
-- ---------------------------------------------------------------------------
create or replace function public.evaluate_low_battery_alert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state public.battery_alert_states%rowtype;
  v_sharing_enabled boolean := true;
  v_share_battery_enabled boolean := true;
  v_has_circle boolean := false;
  v_is_charging boolean := coalesce(new.is_charging, false);
  v_recorded_at timestamptz := coalesce(new.recorded_at, new.updated_at, now());
begin
  if new.battery_level is null then
    return new;
  end if;

  insert into public.battery_alert_states (user_id, last_battery_level)
  values (new.user_id, new.battery_level)
  on conflict (user_id) do nothing;

  select * into v_state
  from public.battery_alert_states
  where user_id = new.user_id
  for update;

  if v_state.is_low_alerted then
    if new.battery_level >= 20 or (v_is_charging and new.battery_level >= 15) then
      update public.battery_alert_states
      set is_low_alerted = false,
          last_battery_level = new.battery_level,
          updated_at = now()
      where user_id = new.user_id;
    else
      update public.battery_alert_states
      set last_battery_level = new.battery_level,
          updated_at = now()
      where user_id = new.user_id;
    end if;
    return new;
  end if;

  if new.battery_level < 15
     and not v_is_charging
     and v_recorded_at >= now() - interval '15 minutes'
     and (v_state.last_alerted_at is null or v_state.last_alerted_at <= now() - interval '3 hours') then
    select
      coalesce(p.sharing_enabled, true),
      coalesce(p.share_battery_enabled, true)
    into v_sharing_enabled, v_share_battery_enabled
    from public.profiles p
    where p.id = new.user_id;

    select exists (
      select 1 from public.circle_members cm
      where cm.user_id = new.user_id
        and cm.location_sharing_enabled = true
    ) into v_has_circle;

    if coalesce(v_sharing_enabled, true)
       and coalesce(v_share_battery_enabled, true)
       and v_has_circle then
      update public.battery_alert_states
      set is_low_alerted = true,
          last_alerted_at = now(),
          last_battery_level = new.battery_level,
          updated_at = now()
      where user_id = new.user_id;

      insert into public.low_battery_events (
        user_id, battery_level, is_charging, lat, lng
      ) values (
        new.user_id, new.battery_level, v_is_charging, new.lat, new.lng
      );
      return new;
    end if;
  end if;

  update public.battery_alert_states
  set last_battery_level = new.battery_level,
      updated_at = now()
  where user_id = new.user_id;

  return new;
exception when others then
  raise warning 'evaluate_low_battery_alert failed for %: %', new.user_id, sqlerrm;
  return new;
end $$;

revoke all on function public.evaluate_low_battery_alert() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. export_my_data: include share_battery_enabled & share_speed_enabled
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

-- ---------------------------------------------------------------------------
-- 9. Security-definer RPCs for updating sharing flags without granting direct
--    UPDATE on public.profiles to authenticated clients (mirrors update_my_profile
--    and set_my_circle_sharing).
-- ---------------------------------------------------------------------------
create or replace function public.set_my_sharing_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_share_battery boolean := true;
  v_share_speed boolean := true;
  v_updated integer := 0;
  r record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'enabled is required' using errcode = '22023';
  end if;

  update public.profiles
  set
    sharing_enabled = p_enabled,
    updated_at = now()
  where id = v_uid
  returning
    coalesce(share_battery_enabled, true),
    coalesce(share_speed_enabled, true)
  into v_share_battery, v_share_speed;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  if not p_enabled then
    delete from public.place_states where user_id = v_uid;
  end if;

  v_share_battery := coalesce(v_share_battery, true);
  v_share_speed := coalesce(v_share_speed, true);

  for r in
    select cm.circle_id, cm.location_sharing_enabled
    from public.circle_members cm
    where cm.user_id = v_uid
  loop
    begin
      perform realtime.send(
        jsonb_build_object(
          'userId', v_uid,
          'circleId', r.circle_id,
          'sharingPaused', (not p_enabled or not r.location_sharing_enabled),
          'batterySharingPaused', (not v_share_battery),
          'speedSharingPaused', (not v_share_speed),
          'updatedAt', now()
        ),
        'sharing_state',
        'circle:' || r.circle_id::text || ':sos',
        true
      );
    exception when others then
      raise warning 'sharing_state broadcast failed for circle %: %', r.circle_id, sqlerrm;
    end;
  end loop;

  return jsonb_build_object('sharingEnabled', p_enabled);
end $$;

revoke all on function public.set_my_sharing_enabled(boolean)
  from public, anon, authenticated;
grant execute on function public.set_my_sharing_enabled(boolean)
  to authenticated;

create or replace function public.set_my_metric_sharing(
  p_share_battery boolean,
  p_share_speed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_master_enabled boolean := true;
  v_updated integer := 0;
  r record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_share_battery is null or p_share_speed is null then
    raise exception 'shareBattery and shareSpeed are required' using errcode = '22023';
  end if;

  update public.profiles
  set
    share_battery_enabled = p_share_battery,
    share_speed_enabled = p_share_speed,
    updated_at = now()
  where id = v_uid
  returning coalesce(sharing_enabled, true)
  into v_master_enabled;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  v_master_enabled := coalesce(v_master_enabled, true);

  for r in
    select cm.circle_id, cm.location_sharing_enabled
    from public.circle_members cm
    where cm.user_id = v_uid
  loop
    begin
      perform realtime.send(
        jsonb_build_object(
          'userId', v_uid,
          'circleId', r.circle_id,
          'sharingPaused', (not v_master_enabled or not r.location_sharing_enabled),
          'batterySharingPaused', (not p_share_battery),
          'speedSharingPaused', (not p_share_speed),
          'updatedAt', now()
        ),
        'sharing_state',
        'circle:' || r.circle_id::text || ':sos',
        true
      );
    exception when others then
      raise warning 'sharing_state broadcast failed for circle %: %', r.circle_id, sqlerrm;
    end;
  end loop;

  return jsonb_build_object(
    'shareBatteryEnabled', p_share_battery,
    'shareSpeedEnabled', p_share_speed
  );
end $$;

revoke all on function public.set_my_metric_sharing(boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.set_my_metric_sharing(boolean, boolean)
  to authenticated;
