-- SafeCordon migration 0021: place/circle activity feed + SOS place association
-- Run in Supabase Dashboard -> SQL Editor after migrations 0019 and 0020.
-- Safe to re-run (existing functions are replaced; backfill only fills null place_id).
--
-- What this does:
-- 1. Adds sos_events.place_id so an SOS triggered inside a saved place is tied
--    to that place even if the place radius later changes.
-- 2. Updates send_sos to store the best matching place (confirmed geofence
--    state first, then closest distance relative to radius).
-- 3. Backfills place_id for existing SOS events, best effort, using the current
--    place geofence.
-- 4. Adds get_circle_activity, a single keyset-paginated feed combining place
--    arrivals/departures and SOS alerts (with resolved state). Passing
--    p_place_id scopes the feed to one place; passing null returns the whole
--    circle's activity.

-- ---------------------------------------------------------------------------
-- 1. SOS -> place association
-- ---------------------------------------------------------------------------
alter table public.sos_events
  add column if not exists place_id uuid references public.places(id) on delete set null;

create index if not exists sos_events_place_created_idx
  on public.sos_events (place_id, created_at desc)
  where place_id is not null;

-- ---------------------------------------------------------------------------
-- 2. send_sos: persist the saved place containing the trigger point
-- ---------------------------------------------------------------------------
create or replace function public.send_sos(
  p_circle_id uuid,
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_event_id uuid;
  v_place_id uuid;
  v_place_name text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.is_circle_member_of(p_circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;
  if p_lat is null or p_lng is null or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid coordinates' using errcode = '22023';
  end if;

  select display_name into v_name from public.profiles where id = v_uid;

  -- Associate with the place whose geofence contains the trigger point.
  -- Prefer a place the member is already confirmed inside (handles overlapping
  -- places), then the closest point relative to the place radius.
  select p.id, p.name
  into v_place_id, v_place_name
  from public.places p
  left join public.place_states ps
    on ps.user_id = v_uid and ps.place_id = p.id
  where p.circle_id = p_circle_id
    and (
      6371008.8 * acos(greatest(-1, least(1,
        sin(radians(p_lat)) * sin(radians(p.lat))
        + cos(radians(p_lat)) * cos(radians(p.lat)) * cos(radians(p.lng) - radians(p_lng))
      )))
    ) <= p.radius_meters
  order by
    coalesce(ps.is_inside, false) desc,
    (
      6371008.8 * acos(greatest(-1, least(1,
        sin(radians(p_lat)) * sin(radians(p.lat))
        + cos(radians(p_lat)) * cos(radians(p.lat)) * cos(radians(p.lng) - radians(p_lng))
      )))
    ) / greatest(p.radius_meters, 1) asc,
    p.id asc
  limit 1;

  insert into public.sos_events (
    circle_id, user_id, display_name, lat, lng, place_id
  ) values (
    p_circle_id, v_uid, v_name, p_lat, p_lng, v_place_id
  )
  returning id into v_event_id;

  begin
    perform realtime.send(
      jsonb_build_object(
        'eventId', v_event_id,
        'userId', v_uid,
        'displayName', v_name,
        'circleId', p_circle_id,
        'lat', p_lat,
        'lng', p_lng,
        'placeId', v_place_id,
        'placeName', v_place_name,
        'sentAt', now()
      ),
      'sos',
      'circle:' || p_circle_id::text || ':sos',
      true
    );
  exception when others then
    -- Realtime is best-effort. The persisted event still drives FCM delivery.
    raise warning 'SOS realtime broadcast failed for circle %: %', p_circle_id, sqlerrm;
  end;

  return jsonb_build_object(
    'status', 'ok',
    'eventId', v_event_id,
    'placeId', v_place_id,
    'placeName', v_place_name
  );
end $$;

revoke all on function public.send_sos(uuid, double precision, double precision) from public, anon;
grant execute on function public.send_sos(uuid, double precision, double precision) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Backfill place_id on existing SOS events (best effort)
-- ---------------------------------------------------------------------------
update public.sos_events s
set place_id = (
  select p.id
  from public.places p
  left join public.place_states ps
    on ps.user_id = s.user_id and ps.place_id = p.id
  where p.circle_id = s.circle_id
    and (
      6371008.8 * acos(greatest(-1, least(1,
        sin(radians(s.lat)) * sin(radians(p.lat))
        + cos(radians(s.lat)) * cos(radians(p.lat)) * cos(radians(p.lng) - radians(s.lng))
      )))
    ) <= p.radius_meters
  order by
    coalesce(ps.is_inside, false) desc,
    (
      6371008.8 * acos(greatest(-1, least(1,
        sin(radians(s.lat)) * sin(radians(p.lat))
        + cos(radians(s.lat)) * cos(radians(p.lat)) * cos(radians(p.lng) - radians(s.lng))
      )))
    ) / greatest(p.radius_meters, 1) asc,
    p.id asc
  limit 1
)
where s.place_id is null;

-- ---------------------------------------------------------------------------
-- 4. Unified activity feed (arrivals, departures, SOS alerts)
-- ---------------------------------------------------------------------------
create or replace function public.get_circle_activity(
  p_circle_id uuid,
  p_place_id uuid default null,
  p_limit integer default 50,
  p_before_created_at timestamptz default null,
  p_before_key text default null
)
returns table (
  event_key text,
  event_kind text,
  user_id uuid,
  actor_name text,
  actor_avatar_url text,
  place_id uuid,
  place_name text,
  occurred_at timestamptz,
  resolved_at timestamptz,
  resolved_by_name text,
  lat double precision,
  lng double precision,
  source_event_id text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.is_circle_member_of(p_circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;
  if p_place_id is not null and not exists (
    select 1
    from public.places p
    where p.id = p_place_id
      and p.circle_id = p_circle_id
  ) then
    raise exception 'Place is not part of this circle' using errcode = '22023';
  end if;

  return query
  with events as (
    select
      'place:' || pe.id::text as event_key,
      pe.event_type::text as event_kind,
      pe.user_id,
      coalesce(nullif(btrim(pr.display_name), ''), 'Someone') as actor_name,
      pr.avatar_url as actor_avatar_url,
      pe.place_id,
      coalesce(nullif(btrim(pe.place_name), ''), p.name, 'a place') as place_name,
      pe.created_at as occurred_at,
      null::timestamptz as resolved_at,
      null::text as resolved_by_name,
      null::double precision as lat,
      null::double precision as lng,
      pe.id::text as source_event_id
    from public.place_events pe
    left join public.profiles pr on pr.id = pe.user_id
    left join public.places p on p.id = pe.place_id
    where pe.circle_id = p_circle_id
      and (p_place_id is null or pe.place_id = p_place_id)

    union all

    select
      'sos:' || s.id::text as event_key,
      'sos'::text as event_kind,
      s.user_id,
      coalesce(
        nullif(btrim(s.display_name), ''),
        nullif(btrim(pr.display_name), ''),
        'Someone'
      ) as actor_name,
      pr.avatar_url as actor_avatar_url,
      s.place_id,
      p.name as place_name,
      s.created_at as occurred_at,
      s.cancelled_at as resolved_at,
      case
        when s.cancelled_at is not null then
          coalesce(nullif(btrim(canceller.display_name), ''), 'Someone')
        else null
      end as resolved_by_name,
      s.lat,
      s.lng,
      s.id::text as source_event_id
    from public.sos_events s
    left join public.profiles pr on pr.id = s.user_id
    left join public.places p on p.id = s.place_id
    left join public.profiles canceller on canceller.id = s.cancelled_by
    where s.circle_id = p_circle_id
      and (p_place_id is null or s.place_id = p_place_id)
  )
  select
    e.event_key,
    e.event_kind,
    e.user_id,
    e.actor_name,
    e.actor_avatar_url,
    e.place_id,
    e.place_name,
    e.occurred_at,
    e.resolved_at,
    e.resolved_by_name,
    e.lat,
    e.lng,
    e.source_event_id
  from events e
  where p_before_created_at is null
     or e.occurred_at < p_before_created_at
     or (
       e.occurred_at = p_before_created_at
       and (p_before_key is null or e.event_key < p_before_key)
     )
  order by e.occurred_at desc, e.event_key desc
  limit v_limit;
end $$;

revoke all on function public.get_circle_activity(uuid, uuid, integer, timestamptz, text) from public, anon;
grant execute on function public.get_circle_activity(uuid, uuid, integer, timestamptz, text) to authenticated;
