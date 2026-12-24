-- SafeCordon migration 0030: per-circle location sharing (default all circles)
-- Run in Supabase Dashboard -> SQL Editor AFTER 0029_sos_alarm_mute.sql.
-- Safe to re-run (uses IF NOT EXISTS, DROP IF EXISTS, and CREATE OR REPLACE).
--
-- Two-layer model:
--   1. public.profiles.sharing_enabled           -> Master switch (all circles, stops GPS)
--   2. public.circle_members.location_sharing_enabled -> Per-circle switch (default true)
--
-- Safety & privacy rules:
--   - Hidden circles receive null coordinates, no live Realtime pings, no new
--     place alerts, no new low-battery pushes or inbox lat/lng, and blocked history.
--   - Old activity/inbox rows recorded before pausing stay visible.
--   - Emergency SOS always bypasses sharing pause for the circle where triggered.
--   - Turning sharing OFF for a circle clears place_states for that circle so
--     re-enabling never emits stale false arrival/departure alerts.

-- ---------------------------------------------------------------------------
-- 1. Column on public.circle_members (defaults to true for all existing/new rows)
-- ---------------------------------------------------------------------------
alter table public.circle_members
  add column if not exists location_sharing_enabled boolean not null default true;

-- ---------------------------------------------------------------------------
-- 2. Dedicated helper for live_locations & location_history RLS
--    (leaves private.shares_circle_with untouched for profiles/names/avatars)
-- ---------------------------------------------------------------------------
create or replace function private.can_view_member_location(p_target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_target_user_id = auth.uid()
    or exists (
      select 1
      from public.circle_members mine
      join public.circle_members theirs on theirs.circle_id = mine.circle_id
      left join public.profiles p on p.id = theirs.user_id
      where mine.user_id = auth.uid()
        and theirs.user_id = p_target_user_id
        and coalesce(p.sharing_enabled, true) = true
        and theirs.location_sharing_enabled = true
    );
$$;

revoke all on function private.can_view_member_location(uuid)
  from public, anon, authenticated;
grant execute on function private.can_view_member_location(uuid)
  to authenticated;

-- Replace exact existing SELECT policies verified via pg_policies.
drop policy if exists "Read own and circle live locations" on public.live_locations;
create policy "Read own and circle live locations"
  on public.live_locations for select
  using (
    (user_id = (select auth.uid()))
    or (select private.can_view_member_location(live_locations.user_id))
  );

drop policy if exists "Read own and circle history" on public.location_history;
create policy "Read own and circle history"
  on public.location_history for select
  using (
    (user_id = (select auth.uid()))
    or (select private.can_view_member_location(location_history.user_id))
  );

-- ---------------------------------------------------------------------------
-- 3. RPCs: get_my_circle_sharing, set_my_circle_sharing, broadcast_my_sharing_state
-- ---------------------------------------------------------------------------
create or replace function public.get_my_circle_sharing()
returns table (
  circle_id uuid,
  name text,
  icon text,
  member_count integer,
  location_sharing_enabled boolean
)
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

  return query
  select
    c.id as circle_id,
    c.name,
    coalesce(c.icon, 'family') as icon,
    (
      select count(*)::integer
      from public.circle_members peers
      where peers.circle_id = c.id
    ) as member_count,
    cm.location_sharing_enabled
  from public.circle_members cm
  join public.circles c on c.id = cm.circle_id
  where cm.user_id = v_uid
  order by cm.joined_at asc, c.created_at asc;
end $$;

revoke all on function public.get_my_circle_sharing()
  from public, anon, authenticated;
grant execute on function public.get_my_circle_sharing()
  to authenticated;

create or replace function public.set_my_circle_sharing(
  p_circle_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_master_enabled boolean := true;
  v_paused boolean;
  v_updated integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_circle_id is null or p_enabled is null then
    raise exception 'circleId and enabled are required' using errcode = '22023';
  end if;

  update public.circle_members
  set location_sharing_enabled = p_enabled
  where circle_id = p_circle_id
    and user_id = v_uid;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;

  -- Clear geofence state when hiding a circle so re-enabling later never
  -- emits stale false arrival/departure alerts.
  if not p_enabled then
    delete from public.place_states
    where user_id = v_uid
      and circle_id = p_circle_id;
  end if;

  select coalesce(p.sharing_enabled, true) into v_master_enabled
  from public.profiles p
  where p.id = v_uid;
  v_master_enabled := coalesce(v_master_enabled, true);
  v_paused := (not p_enabled) or (not v_master_enabled);

  -- Server-side broadcast on the private circle:<id>:sos channel that MapScreen listens on.
  begin
    perform realtime.send(
      jsonb_build_object(
        'userId', v_uid,
        'circleId', p_circle_id,
        'sharingPaused', v_paused,
        'updatedAt', now()
      ),
      'sharing_state',
      'circle:' || p_circle_id::text || ':sos',
      true
    );
  exception when others then
    raise warning 'sharing_state broadcast failed for circle %: %', p_circle_id, sqlerrm;
  end;

  return jsonb_build_object(
    'circleId', p_circle_id,
    'locationSharingEnabled', p_enabled,
    'masterSharingEnabled', v_master_enabled
  );
end $$;

revoke all on function public.set_my_circle_sharing(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_my_circle_sharing(uuid, boolean)
  to authenticated;

create or replace function public.broadcast_my_sharing_state(p_paused boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  r record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if coalesce(p_paused, false) then
    delete from public.place_states where user_id = v_uid;
  end if;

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
-- 4. Realtime live location broadcast: only to circles with sharing enabled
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
  v_payload jsonb;
begin
  select coalesce(p.sharing_enabled, true) into v_master_enabled
  from public.profiles p
  where p.id = new.user_id;

  if not coalesce(v_master_enabled, true) then
    return new;
  end if;

  v_payload := jsonb_build_object(
    'user_id', new.user_id,
    'lat', new.lat,
    'lng', new.lng,
    'battery_level', new.battery_level,
    'is_charging', new.is_charging,
    'accuracy_meters', new.accuracy_meters,
    'speed_mps', new.speed_mps,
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
-- 5. get_circle_member_status: circle-scoped masking of coords & battery
-- ---------------------------------------------------------------------------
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
           and (coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false)
        then null::integer
      else l.battery_level
    end as battery_level,
    case
      when cm.user_id <> v_uid
           and (coalesce(p.sharing_enabled, true) = false or cm.location_sharing_enabled = false)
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
    end as tracking_reason
  from public.circle_members cm
  left join public.profiles p on p.id = cm.user_id
  left join public.live_locations l on l.user_id = cm.user_id
  left join public.device_health dh on dh.user_id = cm.user_id
  where cm.circle_id = p_circle_id;
end $$;

revoke all on function public.get_circle_member_status(uuid) from public, anon;
grant execute on function public.get_circle_member_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. get_member_day_history: circle-scoped check + exact 7-tuple format (0018)
-- ---------------------------------------------------------------------------
drop function if exists public.get_member_day_history(uuid, timestamptz, timestamptz);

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

revoke all on function public.get_member_day_history(uuid, timestamptz, timestamptz, uuid)
  from public, anon;
grant execute on function public.get_member_day_history(uuid, timestamptz, timestamptz, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 7. report_place_event & evaluate_geofences: honor per-circle sharing
--    (preserves all checks and columns from 0026 + 0028)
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

  if not private.is_place_assignee(v_place.id, v_uid) then
    return jsonb_build_object(
      'status', 'ignored',
      'reason', 'not_assigned'
    );
  end if;

  -- Master or per-circle sharing paused: accept as ignored so the phone drops
  -- any offline-queued event cleanly without creating an alert.
  if exists (
    select 1 from public.profiles
    where id = v_uid and sharing_enabled = false
  ) or exists (
    select 1 from public.circle_members
    where circle_id = v_place.circle_id
      and user_id = v_uid
      and location_sharing_enabled = false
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

create or replace function public.evaluate_geofences()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_dist double precision;
  v_tol double precision;
  v_raw boolean;
  v_is_first boolean;
begin
  for r in
    select
      l.user_id,
      l.lat as lat,
      l.lng as lng,
      l.accuracy_meters,
      p.id as place_id,
      p.lat as place_lat,
      p.lng as place_lng,
      p.circle_id,
      p.name as place_name,
      p.radius_meters,
      ps.user_id as state_user_id,
      ps.is_inside as confirmed_inside,
      ps.candidate_is_inside,
      ps.candidate_since
    from public.live_locations l
    join public.circle_members cm on cm.user_id = l.user_id
    join public.places p on p.circle_id = cm.circle_id
    left join public.profiles pr on pr.id = l.user_id
    left join public.place_states ps
      on ps.user_id = l.user_id and ps.place_id = p.id
    where l.updated_at >= now() - interval '15 minutes'
      and coalesce(pr.sharing_enabled, true) = true
      and cm.location_sharing_enabled = true
      and private.is_place_assignee(p.id, l.user_id)
  loop
    v_dist := 6371008.8 * acos(greatest(-1, least(1,
      sin(radians(r.lat)) * sin(radians(r.place_lat))
      + cos(radians(r.lat)) * cos(radians(r.place_lat)) * cos(radians(r.place_lng) - radians(r.lng))
    )));
    v_tol := least(coalesce(r.accuracy_meters, 0), 50);
    v_raw := v_dist <= r.radius_meters + v_tol;
    if coalesce(r.confirmed_inside, false) and v_dist <= (r.radius_meters * 1.25) + v_tol then
      v_raw := true;
    end if;

    v_is_first := r.state_user_id is null;

    if v_is_first then
      insert into public.place_states (
        user_id, place_id, circle_id, is_inside, inside_since,
        candidate_is_inside, candidate_since, updated_at
      ) values (
        r.user_id, r.place_id, r.circle_id, v_raw,
        case when v_raw then now() end,
        v_raw, now(), now()
      )
      on conflict (user_id, place_id) do nothing;
    elsif v_raw = r.confirmed_inside then
      update public.place_states
      set candidate_is_inside = v_raw, candidate_since = now(), updated_at = now()
      where user_id = r.user_id and place_id = r.place_id;
    elsif r.candidate_is_inside is distinct from v_raw or r.candidate_since is null then
      update public.place_states
      set candidate_is_inside = v_raw, candidate_since = now(), updated_at = now()
      where user_id = r.user_id and place_id = r.place_id;
    elsif now() - r.candidate_since >= interval '2 minutes' then
      update public.place_states
      set is_inside = v_raw,
          inside_since = case when v_raw then now() else null end,
          candidate_is_inside = v_raw,
          candidate_since = now(),
          updated_at = now()
      where user_id = r.user_id and place_id = r.place_id;

      insert into public.place_events (
        user_id, place_id, circle_id, place_name, event_type, distance_meters
      ) values (
        r.user_id, r.place_id, r.circle_id, r.place_name,
        case when v_raw then 'arrived' else 'left' end,
        v_dist
      );
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Low-battery creation & inbox fan-out: only circles with sharing enabled
--    (prevents lat/lng inbox leak in migration 0024)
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
    select coalesce(p.sharing_enabled, true) into v_sharing_enabled
    from public.profiles p
    where p.id = new.user_id;

    select exists (
      select 1 from public.circle_members cm
      where cm.user_id = new.user_id
        and cm.location_sharing_enabled = true
    ) into v_has_circle;

    if coalesce(v_sharing_enabled, true) and v_has_circle then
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

create or replace function private.notify_low_battery_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.low_battery_events%rowtype;
  v_actor_name text;
  v_title text;
  v_body text;
begin
  select * into v_event
  from public.low_battery_events
  where id = p_event_id;

  if not found then
    return;
  end if;

  select display_name into v_actor_name
  from public.profiles
  where id = v_event.user_id;
  v_actor_name := left(coalesce(nullif(btrim(v_actor_name), ''), 'Someone'), 80);

  v_title := 'Low battery alert';
  v_body := left(
    case
      when v_event.battery_level is not null then
        v_actor_name || '''s phone battery is at ' || v_event.battery_level::text || '%'
      else
        v_actor_name || '''s phone battery is below 15%'
    end,
    220
  );

  with recipients as (
    select distinct on (cm.user_id)
      cm.user_id,
      cm.circle_id
    from public.circle_members cm
    left join public.notification_preferences np on np.user_id = cm.user_id
    where cm.circle_id in (
        select actor_cm.circle_id
        from public.circle_members actor_cm
        where actor_cm.user_id = v_event.user_id
          and actor_cm.location_sharing_enabled = true
      )
      and cm.user_id <> v_event.user_id
      and coalesce(np.low_battery_alerts, true)
    order by cm.user_id, cm.joined_at asc
  )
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
    r.user_id,
    r.circle_id,
    'low_battery',
    'battery',
    v_title,
    v_body,
    v_event.user_id,
    v_actor_name,
    v_event.id::text,
    'safecordon://map',
    jsonb_build_object(
      'event_id', v_event.id::text,
      'circle_id', r.circle_id::text,
      'user_id', v_event.user_id::text,
      'battery_level', v_event.battery_level,
      'lat', v_event.lat,
      'lng', v_event.lng
    ),
    'low_battery:' || v_event.id::text,
    v_event.created_at
  from recipients r
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

revoke all on function private.notify_low_battery_event(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. export_my_data: include per-circle location_sharing_enabled (keeps 0028 fields)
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
