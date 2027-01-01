-- SafeCordon migration 0026: store exact fence-crossing coordinates for place alerts
-- Run in Supabase Dashboard -> SQL Editor after 0025_phone_geofence.sql.
-- Safe to re-run (columns use IF NOT EXISTS; functions are replaced cleanly).
--
-- Adds zero extra network calls and ~16 bytes per place_events row. Existing
-- rows keep null coordinates and continue showing the saved place ring as before.

-- ---------------------------------------------------------------------------
-- 1. Nullable trigger coordinate columns on public.place_events
-- ---------------------------------------------------------------------------
alter table public.place_events
  add column if not exists event_lat double precision;
alter table public.place_events
  add column if not exists event_lng double precision;

-- ---------------------------------------------------------------------------
-- 2. Save p_lat / p_lng inside public.report_place_event (from migration 0025)
-- ---------------------------------------------------------------------------
create or replace function public.report_place_event(
  p_client_event_id uuid,
  p_place_id uuid,
  p_event_type text,
  p_occurred_at timestamptz,
  p_lat double precision,
  p_lng double precision,
  p_accuracy_meters double precision default null,
  p_is_pass_through boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_place public.places%rowtype;
  v_event_type text := lower(coalesce(p_event_type, ''));
  v_occurred_at timestamptz := coalesce(p_occurred_at, now());
  v_event_id bigint;
  v_existing_id bigint;
  v_distance double precision;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_client_event_id is null then
    raise exception 'clientEventId is required' using errcode = '22023';
  end if;
  if p_place_id is null then
    raise exception 'placeId is required' using errcode = '22023';
  end if;
  if v_event_type not in ('arrived', 'left') then
    raise exception 'Invalid event type' using errcode = '22023';
  end if;
  if v_occurred_at > now() + interval '5 minutes'
     or v_occurred_at < now() - interval '31 days' then
    raise exception 'occurredAt is outside the allowed window' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid coordinates' using errcode = '22023';
  end if;
  if p_accuracy_meters is not null
     and (p_accuracy_meters < 0 or p_accuracy_meters >= 10000) then
    raise exception 'Invalid accuracy' using errcode = '22023';
  end if;

  select * into v_place
  from public.places
  where id = p_place_id;

  if not found then
    raise exception 'Place not found' using errcode = 'P0002';
  end if;
  if not public.is_circle_member_of(v_place.circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;

  -- Paused sharing: accept as ignored so the phone drops the queued event.
  if exists (
    select 1 from public.profiles
    where id = v_uid and sharing_enabled = false
  ) then
    return jsonb_build_object(
      'status', 'ignored',
      'reason', 'sharing_paused'
    );
  end if;

  select id into v_existing_id
  from public.place_events
  where user_id = v_uid
    and client_event_id = p_client_event_id;

  if found then
    return jsonb_build_object(
      'status', 'duplicate',
      'eventId', v_existing_id,
      'placeId', v_place.id,
      'eventType', v_event_type
    );
  end if;

  v_distance := 6371008.8 * acos(greatest(-1, least(1,
    sin(radians(p_lat)) * sin(radians(v_place.lat))
    + cos(radians(p_lat)) * cos(radians(v_place.lat))
      * cos(radians(v_place.lng) - radians(p_lng))
  )));

  insert into public.place_events (
    user_id,
    place_id,
    circle_id,
    place_name,
    event_type,
    distance_meters,
    event_lat,
    event_lng,
    client_event_id,
    is_pass_through,
    occurred_at,
    created_at
  ) values (
    v_uid,
    v_place.id,
    v_place.circle_id,
    v_place.name,
    v_event_type,
    v_distance,
    p_lat,
    p_lng,
    p_client_event_id,
    coalesce(p_is_pass_through, false),
    v_occurred_at,
    v_occurred_at
  )
  on conflict (user_id, client_event_id) where client_event_id is not null
  do nothing
  returning id into v_event_id;

  if v_event_id is null then
    select id into v_existing_id
    from public.place_events
    where user_id = v_uid
      and client_event_id = p_client_event_id;

    return jsonb_build_object(
      'status', 'duplicate',
      'eventId', v_existing_id,
      'placeId', v_place.id,
      'eventType', v_event_type
    );
  end if;

  insert into public.place_states as ps (
    user_id,
    place_id,
    circle_id,
    is_inside,
    inside_since,
    candidate_is_inside,
    candidate_since,
    last_transition_at,
    updated_at
  ) values (
    v_uid,
    v_place.id,
    v_place.circle_id,
    (v_event_type = 'arrived'),
    case when v_event_type = 'arrived' then v_occurred_at else null end,
    (v_event_type = 'arrived'),
    v_occurred_at,
    v_occurred_at,
    now()
  )
  on conflict (user_id, place_id) do update set
    circle_id = excluded.circle_id,
    is_inside = excluded.is_inside,
    inside_since = case
      when excluded.is_inside and ps.is_inside
        then coalesce(ps.inside_since, excluded.inside_since)
      else excluded.inside_since
    end,
    candidate_is_inside = excluded.candidate_is_inside,
    candidate_since = excluded.candidate_since,
    last_transition_at = excluded.last_transition_at,
    updated_at = now()
  where ps.last_transition_at is null
     or excluded.last_transition_at >= ps.last_transition_at;

  return jsonb_build_object(
    'status', 'created',
    'eventId', v_event_id,
    'placeId', v_place.id,
    'eventType', v_event_type
  );
end $$;

revoke all on function public.report_place_event(
  uuid, uuid, text, timestamptz, double precision, double precision,
  double precision, boolean
) from public, anon, authenticated;
grant execute on function public.report_place_event(
  uuid, uuid, text, timestamptz, double precision, double precision,
  double precision, boolean
) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Forward event_lat / event_lng into inbox notification payloads
-- ---------------------------------------------------------------------------
create or replace function private.notify_place_event(p_event_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.place_events%rowtype;
  v_actor_name text;
  v_place text;
  v_title text;
  v_body text;
begin
  select * into v_event
  from public.place_events
  where id = p_event_id;

  if not found then
    return;
  end if;

  select display_name into v_actor_name
  from public.profiles
  where id = v_event.user_id;
  v_actor_name := left(coalesce(nullif(btrim(v_actor_name), ''), 'Someone'), 80);

  v_place := left(coalesce(nullif(btrim(v_event.place_name), ''), 'a place'), 120);
  v_title := 'Place alert';
  v_body := left(
    case
      when v_event.event_type = 'left' then v_actor_name || ' left ' || v_place
      else v_actor_name || ' arrived at ' || v_place
    end,
    220
  );

  insert into public.user_notifications (
    user_id,
    circle_id,
    kind,
    category,
    title,
    body,
    actor_user_id,
    actor_name,
    event_ref,
    action_url,
    payload,
    dedupe_key,
    created_at
  )
  select
    cm.user_id,
    v_event.circle_id,
    'place_event',
    'places',
    v_title,
    v_body,
    v_event.user_id,
    v_actor_name,
    v_event.id::text,
    'safecordon://map',
    jsonb_strip_nulls(
      jsonb_build_object(
        'event_id', v_event.id::text,
        'circle_id', v_event.circle_id::text,
        'user_id', v_event.user_id::text,
        'place_id', v_event.place_id::text,
        'place_name', v_place,
        'event_type', v_event.event_type,
        'lat', v_event.event_lat,
        'lng', v_event.event_lng
      )
    ),
    'place_event:' || v_event.id::text,
    v_event.created_at
  from public.circle_members cm
  left join public.notification_preferences np on np.user_id = cm.user_id
  where cm.circle_id = v_event.circle_id
    and cm.user_id <> v_event.user_id
    and coalesce(np.place_alerts, true)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

revoke all on function private.notify_place_event(bigint) from public, anon, authenticated;
