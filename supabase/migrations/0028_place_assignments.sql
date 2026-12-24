-- SafeCordon migration 0028: assign saved places to specific circle members
-- Run after 0027_member_invite_issue.sql. Safe to re-run.
--
-- Product rules:
--   * A place is available to its assigned members.
--   * The place creator and current circle admins always keep access so they
--     can manage the place (even when not assigned themselves).
--   * Only assigned members trigger arrival/leave geofences and appear in
--     place activity ("Here now", events, history labels, SOS matching).
--   * "All members" is stored as places.assigned_to_all = true so future
--     circle members are included automatically. Restricted places keep
--     explicit rows in public.place_assignments.
--   * Removing/leaving a member cascades their assignment rows. A restricted
--     place with no assignees becomes dormant (creator/admins only); it never
--     silently widens back to everyone.

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------
alter table public.places
  add column if not exists assigned_to_all boolean not null default true;

create unique index if not exists circle_members_circle_user_uidx
  on public.circle_members (circle_id, user_id);

create table if not exists public.place_assignments (
  place_id uuid not null references public.places (id) on delete cascade,
  circle_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'place_assignments_member_fk'
  ) then
    alter table public.place_assignments
      add constraint place_assignments_member_fk
      foreign key (circle_id, user_id)
      references public.circle_members (circle_id, user_id)
      on delete cascade;
  end if;
end $$;

create index if not exists place_assignments_circle_user_idx
  on public.place_assignments (circle_id, user_id);
create index if not exists place_assignments_user_idx
  on public.place_assignments (user_id);

-- ---------------------------------------------------------------------------
-- 2. Access helpers
-- ---------------------------------------------------------------------------
-- True when the user is currently assigned to the place. This is the stricter
-- predicate used for geofence events, activity, history labels and SOS
-- matching. It requires current circle membership.
create or replace function private.is_place_assignee(
  p_place_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.places p
    join public.circle_members cm
      on cm.circle_id = p.circle_id
     and cm.user_id = p_user_id
    where p.id = p_place_id
      and (
        p.assigned_to_all
        or exists (
          select 1
          from public.place_assignments pa
          where pa.place_id = p.id
            and pa.user_id = p_user_id
        )
      )
  );
$$;

-- Visibility/management predicate: assigned members plus the current circle
-- admin(s) and the place creator (while still a member of the circle).
create or replace function private.can_access_place(
  p_place_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.places p
    join public.circle_members cm
      on cm.circle_id = p.circle_id
     and cm.user_id = p_user_id
    where p.id = p_place_id
      and (
        p.created_by = p_user_id
        or cm.role = 'admin'
        or p.assigned_to_all
        or exists (
          select 1
          from public.place_assignments pa
          where pa.place_id = p.id
            and pa.user_id = p_user_id
        )
      )
  );
$$;

create or replace function private.can_manage_place(
  p_place_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.places p
    join public.circle_members cm
      on cm.circle_id = p.circle_id
     and cm.user_id = p_user_id
    where p.id = p_place_id
      and (p.created_by = p_user_id or cm.role = 'admin')
  );
$$;

-- Recipients of a place alert: members who can access the place, minus the
-- member who triggered the event. Used by inbox fan-out and FCM delivery so
-- both channels share one source of truth.
create or replace function private.place_alert_recipient_ids(
  p_place_id uuid,
  p_actor_id uuid
)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select cm.user_id
  from public.places p
  join public.circle_members cm on cm.circle_id = p.circle_id
  where p.id = p_place_id
    and cm.user_id <> p_actor_id
    and private.can_access_place(p.id, cm.user_id);
$$;

-- Effective assignee list for a place. In "all members" mode this expands to
-- the current circle membership; in restricted mode it returns explicit rows.
create or replace function private.place_assigned_member_ids(p_place_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p.assigned_to_all then coalesce((
      select array_agg(cm.user_id order by cm.joined_at, cm.user_id)
      from public.circle_members cm
      where cm.circle_id = p.circle_id
    ), '{}'::uuid[])
    else coalesce((
      select array_agg(pa.user_id order by pa.user_id)
      from public.place_assignments pa
      where pa.place_id = p.id
    ), '{}'::uuid[])
  end
  from public.places p
  where p.id = p_place_id;
$$;

revoke all on function private.is_place_assignee(uuid, uuid) from public, anon;
revoke all on function private.can_access_place(uuid, uuid) from public, anon;
revoke all on function private.can_manage_place(uuid, uuid) from public, anon;
revoke all on function private.place_alert_recipient_ids(uuid, uuid) from public, anon, authenticated;
revoke all on function private.place_assigned_member_ids(uuid) from public, anon, authenticated;
grant execute on function private.is_place_assignee(uuid, uuid) to authenticated;
grant execute on function private.can_access_place(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. RLS: places, assignments and events follow can_access_place
-- ---------------------------------------------------------------------------
alter table public.place_assignments enable row level security;

do $policies$
declare
  r record;
begin
  for r in
    select policyname
    from pg_policies
    where schemaname = 'public' and tablename = 'places'
  loop
    execute format('drop policy if exists %I on public.places', r.policyname);
  end loop;
  for r in
    select policyname
    from pg_policies
    where schemaname = 'public' and tablename = 'place_assignments'
  loop
    execute format('drop policy if exists %I on public.place_assignments', r.policyname);
  end loop;
end $policies$;

create policy "places_select_accessible"
  on public.places for select
  to authenticated
  using (private.can_access_place(id, auth.uid()));

-- Legacy app builds insert all-members places directly. Restricted places
-- must go through create_place_with_assignments / update_place_with_assignments.
create policy "places_insert_all_members"
  on public.places for insert
  to authenticated
  with check (
    assigned_to_all = true
    and created_by = auth.uid()
    and public.is_circle_member_of(circle_id)
  );

create policy "place_assignments_select_accessible"
  on public.place_assignments for select
  to authenticated
  using (private.can_access_place(place_id, auth.uid()));

revoke all on public.place_assignments from public, anon, authenticated;
grant select on public.place_assignments to authenticated;

drop policy if exists "place_events_select_circle" on public.place_events;
drop policy if exists "place_events_select_accessible" on public.place_events;
create policy "place_events_select_accessible"
  on public.place_events for select
  to authenticated
  using (private.can_access_place(place_id, auth.uid()));

-- ---------------------------------------------------------------------------
-- 4. Realtime: lightweight "places changed" broadcast for circle members.
--    A removed member cannot receive an RLS-filtered places UPDATE/DELETE, so
--    the broadcast wakes every circle member to refetch through RLS instead.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "safecordon_circle_receive" on realtime.messages';
    execute $policy$
      create policy "safecordon_circle_receive"
        on realtime.messages for select
        to authenticated
        using (
          extension in ('broadcast', 'presence')
          and split_part(realtime.topic(), ':', 1) = 'circle'
          and split_part(realtime.topic(), ':', 3) in ('locations', 'status', 'sos', 'places')
          and public.is_circle_member_of(
            case
              when split_part(realtime.topic(), ':', 2) ~*
                '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(realtime.topic(), ':', 2)::uuid
              else null
            end
          )
        )
    $policy$;
  end if;
end $$;

create or replace function private.places_broadcast_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle_id uuid;
  v_place_id uuid;
  v_action text := lower(tg_op);
begin
  if tg_op = 'DELETE' then
    v_circle_id := old.circle_id;
    v_place_id := old.id;
  else
    v_circle_id := new.circle_id;
    v_place_id := new.id;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object(
        'circle_id', v_circle_id::text,
        'place_id', v_place_id::text,
        'action', v_action
      ),
      'places_changed',
      'circle:' || v_circle_id::text || ':places',
      true
    );
  exception when others then
    raise warning 'places broadcast failed for circle %: %', v_circle_id, sqlerrm;
  end;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

revoke all on function private.places_broadcast_change() from public, anon, authenticated;

drop trigger if exists places_broadcast_change on public.places;
create trigger places_broadcast_change
  after insert or update or delete on public.places
  for each row execute function private.places_broadcast_change();

-- ---------------------------------------------------------------------------
-- 5. Create/update RPCs with atomic assignment writes
-- ---------------------------------------------------------------------------
create or replace function public.create_place_with_assignments(
  p_circle_id uuid,
  p_name text,
  p_lat double precision,
  p_lng double precision,
  p_radius_meters integer default 150,
  p_assign_all boolean default true,
  p_member_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := left(btrim(coalesce(p_name, '')), 60);
  v_radius integer := greatest(50, least(coalesce(p_radius_meters, 150), 2000));
  v_assign_all boolean := coalesce(p_assign_all, true);
  v_member_ids uuid[] := '{}'::uuid[];
  v_place public.places%rowtype;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.is_circle_member_of(p_circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'Place name is required' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid coordinates' using errcode = '22023';
  end if;

  if not v_assign_all then
    if p_member_ids is null or cardinality(p_member_ids) = 0 then
      raise exception 'Choose at least one member for this place' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(p_member_ids) x where x is null) then
      raise exception 'Invalid member selection' using errcode = '22023';
    end if;
    select array_agg(distinct x order by x)
    into v_member_ids
    from unnest(p_member_ids) x;

    if exists (
      select 1
      from unnest(v_member_ids) x
      where not exists (
        select 1 from public.circle_members cm
        where cm.circle_id = p_circle_id and cm.user_id = x
      )
    ) then
      raise exception 'All assigned members must belong to this circle' using errcode = '22023';
    end if;
  end if;

  insert into public.places (
    circle_id, name, lat, lng, radius_meters, created_by, assigned_to_all
  ) values (
    p_circle_id, v_name, p_lat, p_lng, v_radius, v_uid, v_assign_all
  )
  returning * into v_place;

  if not v_assign_all then
    insert into public.place_assignments (place_id, circle_id, user_id)
    select v_place.id, v_place.circle_id, x
    from unnest(v_member_ids) x;
  end if;

  return jsonb_build_object(
    'place', to_jsonb(v_place),
    'assigned_member_ids', to_jsonb(private.place_assigned_member_ids(v_place.id))
  );
end $$;

create or replace function public.update_place_with_assignments(
  p_place_id uuid,
  p_name text,
  p_lat double precision,
  p_lng double precision,
  p_radius_meters integer,
  p_assign_all boolean,
  p_member_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_place public.places%rowtype;
  v_name text := left(btrim(coalesce(p_name, '')), 60);
  v_radius integer := greatest(50, least(coalesce(p_radius_meters, 150), 2000));
  v_assign_all boolean := coalesce(p_assign_all, true);
  v_member_ids uuid[] := '{}'::uuid[];
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_place from public.places where id = p_place_id;
  if not found then
    raise exception 'Place not found' using errcode = 'P0002';
  end if;
  if not private.can_manage_place(v_place.id, v_uid) then
    raise exception 'Only the creator or a circle admin can edit this place'
      using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'Place name is required' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid coordinates' using errcode = '22023';
  end if;

  if not v_assign_all then
    if p_member_ids is null or cardinality(p_member_ids) = 0 then
      raise exception 'Choose at least one member for this place' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(p_member_ids) x where x is null) then
      raise exception 'Invalid member selection' using errcode = '22023';
    end if;
    select array_agg(distinct x order by x)
    into v_member_ids
    from unnest(p_member_ids) x;

    if exists (
      select 1
      from unnest(v_member_ids) x
      where not exists (
        select 1 from public.circle_members cm
        where cm.circle_id = v_place.circle_id and cm.user_id = x
      )
    ) then
      raise exception 'All assigned members must belong to this circle' using errcode = '22023';
    end if;
  end if;

  update public.places
  set name = v_name,
      lat = p_lat,
      lng = p_lng,
      radius_meters = v_radius,
      assigned_to_all = v_assign_all
  where id = p_place_id
  returning * into v_place;

  delete from public.place_assignments where place_id = v_place.id;
  if not v_assign_all then
    insert into public.place_assignments (place_id, circle_id, user_id)
    select v_place.id, v_place.circle_id, x
    from unnest(v_member_ids) x;
  end if;

  return jsonb_build_object(
    'place', to_jsonb(v_place),
    'assigned_member_ids', to_jsonb(private.place_assigned_member_ids(v_place.id))
  );
end $$;

revoke all on function public.create_place_with_assignments(
  uuid, text, double precision, double precision, integer, boolean, uuid[]
) from public, anon, authenticated;
grant execute on function public.create_place_with_assignments(
  uuid, text, double precision, double precision, integer, boolean, uuid[]
) to authenticated;

revoke all on function public.update_place_with_assignments(
  uuid, text, double precision, double precision, integer, boolean, uuid[]
) from public, anon, authenticated;
grant execute on function public.update_place_with_assignments(
  uuid, text, double precision, double precision, integer, boolean, uuid[]
) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Phone-reported geofence events must come from assigned members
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

  -- Reassigned away while the phone had an offline-queued event: accept as
  -- ignored so the queue drops it without creating an event or alert.
  if not private.is_place_assignee(v_place.id, v_uid) then
    return jsonb_build_object(
      'status', 'ignored',
      'reason', 'not_assigned'
    );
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
-- 7. Place alert fan-out (inbox + FCM recipient list)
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
    r.user_id,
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
  from private.place_alert_recipient_ids(v_event.place_id, v_event.user_id) r
  left join public.notification_preferences np on np.user_id = r.user_id
  where coalesce(np.place_alerts, true)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

revoke all on function private.notify_place_event(bigint) from public, anon, authenticated;

-- Service-role RPC used by the send-push Edge Function so FCM recipients use
-- the exact same assignment + creator/admin rule as the inbox fan-out.
create or replace function public.get_place_event_alert_recipient_ids(p_event_id bigint)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(r.user_id order by r.user_id), '{}'::uuid[])
  from public.place_events pe
  cross join lateral private.place_alert_recipient_ids(pe.place_id, pe.user_id) r
  where pe.id = p_event_id;
$$;

revoke all on function public.get_place_event_alert_recipient_ids(bigint)
  from public, anon, authenticated;
grant execute on function public.get_place_event_alert_recipient_ids(bigint)
  to service_role;

-- SOS stays circle-wide, but a place association is only included in each
-- recipient's inbox payload when that recipient can access the place.
create or replace function private.notify_sos_event(
  p_sos_id uuid,
  p_phase text default 'sos'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sos public.sos_events%rowtype;
  v_is_cancel boolean := (p_phase = 'cancel');
  v_actor_id uuid;
  v_actor_name text;
  v_place_name text;
  v_title text;
  v_body text;
  v_action_url text;
begin
  select * into v_sos
  from public.sos_events
  where id = p_sos_id;

  if not found then
    return;
  end if;
  if v_is_cancel and v_sos.cancelled_at is null then
    return;
  end if;

  v_actor_id := case
    when v_is_cancel then coalesce(v_sos.cancelled_by, v_sos.user_id)
    else v_sos.user_id
  end;

  select display_name into v_actor_name
  from public.profiles
  where id = v_actor_id;
  v_actor_name := left(coalesce(nullif(btrim(v_actor_name), ''), 'Someone'), 80);

  select name into v_place_name
  from public.places
  where id = v_sos.place_id;

  if v_is_cancel then
    v_title := 'SOS cancelled';
    v_body := v_actor_name || ' cancelled the SOS alert.';
    v_action_url := 'safecordon://map';
  else
    v_title := left('SOS from ' || v_actor_name, 100);
    v_body := left(v_actor_name || ' needs help. Tap to see their location.', 220);
    v_action_url :=
      'safecordon://map?focus=sos'
      || '&eventId=' || v_sos.id::text
      || '&circleId=' || v_sos.circle_id::text
      || '&userId=' || v_sos.user_id::text
      || '&lat=' || v_sos.lat::text
      || '&lng=' || v_sos.lng::text;
  end if;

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
    v_sos.circle_id,
    case when v_is_cancel then 'sos_cancel' else 'sos' end,
    'sos',
    v_title,
    v_body,
    v_actor_id,
    v_actor_name,
    v_sos.id::text,
    v_action_url,
    case
      when v_is_cancel then jsonb_build_object(
        'event_id', v_sos.id::text,
        'circle_id', v_sos.circle_id::text,
        'user_id', v_sos.user_id::text,
        'actor_id', v_actor_id::text
      )
      else jsonb_strip_nulls(
        jsonb_build_object(
          'event_id', v_sos.id::text,
          'circle_id', v_sos.circle_id::text,
          'user_id', v_sos.user_id::text,
          'lat', v_sos.lat,
          'lng', v_sos.lng,
          'place_id', case
            when v_sos.place_id is not null
              and private.can_access_place(v_sos.place_id, cm.user_id)
              then v_sos.place_id::text
            else null
          end,
          'place_name', case
            when v_sos.place_id is not null
              and private.can_access_place(v_sos.place_id, cm.user_id)
              then v_place_name
            else null
          end
        )
      )
    end,
    case
      when v_is_cancel then 'sos_cancel:' || v_sos.id::text
      else 'sos:' || v_sos.id::text
    end,
    case
      when v_is_cancel then coalesce(v_sos.cancelled_at, now())
      else v_sos.created_at
    end
  from public.circle_members cm
  where cm.circle_id = v_sos.circle_id
    and cm.user_id <> v_actor_id
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

revoke all on function private.notify_sos_event(uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Legacy server geofence evaluator: keep assignment-safe if re-enabled
-- ---------------------------------------------------------------------------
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
-- 9. Activity feed: hide place events/associations the caller cannot access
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
      and private.can_access_place(p.id, v_uid)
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
      and private.can_access_place(pe.place_id, v_uid)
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
      case
        when s.place_id is not null and private.can_access_place(s.place_id, v_uid)
          then s.place_id
        else null
      end as place_id,
      case
        when s.place_id is not null and private.can_access_place(s.place_id, v_uid)
          then p.name
        else null
      end as place_name,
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

revoke all on function public.get_circle_activity(uuid, uuid, integer, timestamptz, text)
  from public, anon;
grant execute on function public.get_circle_activity(uuid, uuid, integer, timestamptz, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 10. SOS -> place association only uses places assigned to the sender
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

  select p.id, p.name
  into v_place_id, v_place_name
  from public.places p
  left join public.place_states ps
    on ps.user_id = v_uid and ps.place_id = p.id
  where p.circle_id = p_circle_id
    and private.is_place_assignee(p.id, v_uid)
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
        -- Place association is intentionally not broadcast: this channel is
        -- circle-wide and the place may only be visible to some members.
        'sentAt', now()
      ),
      'sos',
      'circle:' || p_circle_id::text || ':sos',
      true
    );
  exception when others then
    raise warning 'SOS realtime broadcast failed for circle %: %', p_circle_id, sqlerrm;
  end;

  return jsonb_build_object(
    'status', 'ok',
    'eventId', v_event_id,
    'placeId', v_place_id,
    'placeName', v_place_name
  );
end $$;

revoke all on function public.send_sos(uuid, double precision, double precision)
  from public, anon;
grant execute on function public.send_sos(uuid, double precision, double precision)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Data export: only accessible places, with assignment details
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
-- 12. History stop labels: accessible to caller AND assigned to the member
-- ---------------------------------------------------------------------------
create or replace function public.get_places_for_member(p_user_id uuid)
returns table (
  id uuid,
  name text,
  lat double precision,
  lng double precision,
  radius_meters integer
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
  if p_user_id is null then
    return;
  end if;

  return query
  select p.id, p.name, p.lat, p.lng, p.radius_meters
  from public.places p
  where private.can_access_place(p.id, v_uid)
    and private.is_place_assignee(p.id, p_user_id)
    and exists (
      select 1
      from public.circle_members mine
      join public.circle_members theirs on theirs.circle_id = mine.circle_id
      where mine.user_id = v_uid
        and theirs.user_id = p_user_id
        and mine.circle_id = p.circle_id
    )
  order by p.created_at asc, p.id asc;
end $$;

revoke all on function public.get_places_for_member(uuid) from public, anon;
grant execute on function public.get_places_for_member(uuid) to authenticated;
