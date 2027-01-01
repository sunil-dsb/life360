-- SafeCordon migration 0018: per-point metrics for location history
-- Run in Supabase Dashboard -> SQL Editor after 0017_user_notifications.sql.
-- Safe to re-run.
--
-- 1. Adds speed, GPS accuracy and charging state to location_history so each
--    point keeps the metrics the phone already uploads.
-- 2. Updates ingest_location_batch to persist those columns (previously they
--    were written only to live_locations).
-- 3. Updates get_member_day_history to return compact tuples
--    [lat, lng, ms, battery, speed, accuracy, charging]. Old clients ignore
--    the extra tuple fields; new clients tolerate the old 3-field shape, so
--    the app and SQL can be deployed in either order.
--
-- Existing rows keep null for the new columns; battery_level was already
-- stored, so battery history is available retroactively.

alter table public.location_history
  add column if not exists speed_mps double precision,
  add column if not exists accuracy_meters double precision,
  add column if not exists is_charging boolean;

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

  -- Validate every point before writing anything. This keeps the batch atomic
  -- from the client's point of view: one bad point rejects the whole batch.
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
        v_rec.battery_level,
        case when v_rec.speed >= 0 and v_rec.speed < 200 then v_rec.speed else null end,
        case when v_rec.accuracy >= 0 and v_rec.accuracy < 10000 then v_rec.accuracy else null end,
        v_rec.is_charging,
        v_rec.recorded_at
      )
    on conflict (user_id, client_point_id) do nothing;
    get diagnostics v_rows = row_count;
    v_inserted := v_inserted + v_rows;
  end loop;

  -- Pick the newest point in the batch and update the live pin only if it is
  -- not older than what is already stored.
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
    (v_uid, v_latest_lat, v_latest_lng, v_latest_battery, v_latest_charging,
     v_latest_accuracy, v_latest_speed, v_latest_at, now())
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

create or replace function public.get_member_day_history(
  p_user_id uuid,
  p_start timestamptz,
  p_end timestamptz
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

  if p_user_id <> v_uid and not exists (
    select 1
    from public.circle_members mine
    join public.circle_members theirs on theirs.circle_id = mine.circle_id
    where mine.user_id = v_uid
      and theirs.user_id = p_user_id
  ) then
    raise exception 'Not allowed to view this member''s history' using errcode = '42501';
  end if;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_array(
          lh.lat,
          lh.lng,
          floor(extract(epoch from lh.recorded_at) * 1000)::bigint,
          lh.battery_level,
          case when lh.speed_mps is not null then round(lh.speed_mps::numeric, 2) else null end,
          case when lh.accuracy_meters is not null then round(lh.accuracy_meters::numeric, 1) else null end,
          case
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
    'points', v_points
  );
end $$;

revoke all on function public.get_member_day_history(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_member_day_history(uuid, timestamptz, timestamptz) to authenticated;
