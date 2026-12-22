-- SafeCordon test data: backfill per-point history metrics for older rows
-- Run in Supabase Dashboard -> SQL Editor after 0018_history_point_metrics.sql.
-- Safe to re-run: only fills NULL values and never overwrites stored metrics.
--
-- Older location_history rows only stored lat/lng/battery, so the columns
-- added in 0018 were never recorded for them. For testing the pin detail
-- card on past days this script synthesizes:
--   * battery_level: nearest reported battery when a row had none
--   * speed_mps: distance/time from adjacent samples (0 when stationary)
--   * accuracy_meters: stable deterministic 4-16 m value per row
--   * is_charging: rising battery / near-full charge, plus stable ~15%
--     15-minute charging windows so daytime pins also exercise the state
-- These are demo values, not recovered device readings.

begin;

-- 1. Carry the nearest reported battery into rows that have none.
update public.location_history lh
set battery_level = coalesce(
  (
    select prev.battery_level
    from public.location_history prev
    where prev.user_id = lh.user_id
      and prev.battery_level is not null
      and (prev.recorded_at, prev.id) < (lh.recorded_at, lh.id)
    order by prev.recorded_at desc, prev.id desc
    limit 1
  ),
  (
    select nxt.battery_level
    from public.location_history nxt
    where nxt.user_id = lh.user_id
      and nxt.battery_level is not null
      and (nxt.recorded_at, nxt.id) > (lh.recorded_at, lh.id)
    order by nxt.recorded_at asc, nxt.id asc
    limit 1
  ),
  80
)
where lh.battery_level is null;

-- 2. Derive speed, accuracy and charging for rows missing them.
with ordered as (
  select
    lh.id,
    lh.user_id,
    lh.client_point_id,
    lh.lat,
    lh.lng,
    lh.recorded_at,
    lh.battery_level,
    lag(lh.lat) over w as prev_lat,
    lag(lh.lng) over w as prev_lng,
    lag(lh.recorded_at) over w as prev_at,
    lag(lh.battery_level) over w as prev_battery,
    lead(lh.lat) over w as next_lat,
    lead(lh.lng) over w as next_lng,
    lead(lh.recorded_at) over w as next_at
  from public.location_history lh
  window w as (partition by lh.user_id order by lh.recorded_at, lh.id)
),
legs as (
  select
    o.*,
    extract(epoch from (o.recorded_at - o.prev_at)) as prev_dt,
    extract(epoch from (o.next_at - o.recorded_at)) as next_dt,
    case
      when o.prev_at is null then null
      else 2 * 6371000 * asin(sqrt(least(1.0,
        power(sin(radians((o.lat - o.prev_lat) / 2)), 2) +
        cos(radians(o.prev_lat)) * cos(radians(o.lat)) *
        power(sin(radians((o.lng - o.prev_lng) / 2)), 2)
      )))
    end as prev_dist,
    case
      when o.next_at is null then null
      else 2 * 6371000 * asin(sqrt(least(1.0,
        power(sin(radians((o.next_lat - o.lat) / 2)), 2) +
        cos(radians(o.lat)) * cos(radians(o.next_lat)) *
        power(sin(radians((o.next_lng - o.lng) / 2)), 2)
      )))
    end as next_dist
  from ordered o
),
metrics as (
  select
    l.id,
    case
      when l.prev_dt between 1 and 300 and l.prev_dist / l.prev_dt <= 60
        then round((l.prev_dist / l.prev_dt)::numeric, 2)::double precision
      when l.next_dt between 1 and 300 and l.next_dist / l.next_dt <= 60
        then round((l.next_dist / l.next_dt)::numeric, 2)::double precision
      else 0
    end as speed_mps,
    round(
      4 + (
        (
          'x' || substr(
            md5(coalesce(l.client_point_id::text, l.id::text)),
            1,
            15
          )
        )::bit(60)::bigint % 121
      ) / 10.0,
      1
    )::double precision as accuracy_meters,
    (
      coalesce(
        l.battery_level >= 98
        or (
          l.prev_battery is not null
          and l.battery_level > l.prev_battery
          and l.recorded_at - l.prev_at <= interval '30 minutes'
        ),
        false
      )
      or (
        (
          'x' || substr(
            md5(
              l.user_id::text || ':' ||
              floor(extract(epoch from l.recorded_at) / 900)::bigint::text
            ),
            1,
            15
          )
        )::bit(60)::bigint % 100
      ) < 15
    ) as is_charging
  from legs l
)
update public.location_history lh
set
  speed_mps = coalesce(lh.speed_mps, m.speed_mps),
  accuracy_meters = coalesce(lh.accuracy_meters, m.accuracy_meters),
  is_charging = coalesce(lh.is_charging, m.is_charging)
from metrics m
where lh.id = m.id
  and (
    lh.speed_mps is null
    or lh.accuracy_meters is null
    or lh.is_charging is null
  );

-- 3. Verification: coverage of the backfilled columns per member.
select
  user_id,
  count(*) as points,
  count(speed_mps) as with_speed,
  count(accuracy_meters) as with_accuracy,
  count(is_charging) as with_charging,
  count(battery_level) as with_battery,
  count(*) filter (where is_charging) as charging_points,
  round(min(speed_mps)::numeric, 2) as min_speed_mps,
  round(max(speed_mps)::numeric, 2) as max_speed_mps,
  round(min(accuracy_meters)::numeric, 1) as min_accuracy_m,
  round(max(accuracy_meters)::numeric, 1) as max_accuracy_m
from public.location_history
group by user_id;

commit;
