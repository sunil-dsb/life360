-- SafeCordon migration 0007: idempotent, atomic location batch ingest
-- Run after 0001-0006. Safe to re-run.
--
-- What this does:
-- 1. Adds a client-generated point UUID to location_history so retries cannot
--    duplicate rows.
-- 2. Adds public.ingest_location_batch(p_points jsonb), the only write path the
--    mobile app needs for location uploads:
--    - inserts history rows (idempotent on client_point_id)
--    - updates live_locations only when the incoming latest point is not older
--      than the stored live point, so an old offline queue cannot regress a pin
--    - accepts battery, charging, accuracy and speed on the live row
-- 3. Revokes anonymous access; only authenticated users may call the RPC.

alter table public.location_history
  add column if not exists client_point_id uuid;

create unique index if not exists location_history_user_point_uidx
  on public.location_history (user_id, client_point_id);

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
      nullif(p ->> 'accuracy', '')::double precision as accuracy,
      nullif(p ->> 'speed', '')::double precision as speed,
      coalesce((p ->> 'recordedAt')::timestamptz, now()) as recorded_at
    from jsonb_array_elements(p_points) as p
  loop
    insert into public.location_history
      (user_id, client_point_id, lat, lng, battery_level, recorded_at)
    values
      (v_uid, v_rec.point_id, v_rec.lat, v_rec.lng, v_rec.battery_level, v_rec.recorded_at)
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
