-- SafeCordon migration 0025: phone-side arrival/departure events + history thinning
-- Run in Supabase Dashboard -> SQL Editor after 0024_low_battery_inbox_fanout.sql.
-- Safe to re-run.
--
-- What this does:
-- 1. Fixes the legacy NOT NULL place_states.last_transition_at column.
-- 2. Stops the per-minute server geofence cron (arrival/departure now comes
--    from the phone, immediately, with client event ids for idempotency).
-- 3. Extends place_events and adds public.report_place_event(...) which stores
--    the event and updates place_states; existing insert triggers handle the
--    notification inbox + FCM push.
-- 4. Updates daily retention: history older than 48h is thinned to one point
--    per minute; history older than 30 days is still deleted.

-- ---------------------------------------------------------------------------
-- 1. place_states legacy column fix
-- ---------------------------------------------------------------------------
alter table public.place_states
  add column if not exists circle_id uuid;
alter table public.place_states
  add column if not exists is_inside boolean not null default false;
alter table public.place_states
  add column if not exists inside_since timestamptz;
alter table public.place_states
  add column if not exists candidate_is_inside boolean;
alter table public.place_states
  add column if not exists candidate_since timestamptz;
alter table public.place_states
  add column if not exists updated_at timestamptz not null default now();
alter table public.place_states
  add column if not exists last_transition_at timestamptz;

update public.place_states
set last_transition_at = coalesce(updated_at, now())
where last_transition_at is null;

alter table public.place_states
  alter column last_transition_at set default now();

-- ---------------------------------------------------------------------------
-- 2. Stop server-side geofence evaluation (phone owns detection now)
-- ---------------------------------------------------------------------------
do $cron$
declare
  r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in
      select jobid
      from cron.job
      where jobname = 'safecordon-geofence-eval'
    loop
      perform cron.unschedule(r.jobid);
    end loop;
  end if;
end $cron$;

-- ---------------------------------------------------------------------------
-- 3. place_events: idempotent client event metadata
-- ---------------------------------------------------------------------------
alter table public.place_events
  add column if not exists client_event_id uuid;
alter table public.place_events
  add column if not exists is_pass_through boolean not null default false;
alter table public.place_events
  add column if not exists occurred_at timestamptz;

update public.place_events
set occurred_at = created_at
where occurred_at is null;

create unique index if not exists place_events_user_client_event_uidx
  on public.place_events (user_id, client_event_id)
  where client_event_id is not null;

-- ---------------------------------------------------------------------------
-- 4. report_place_event: phone-detected event -> place_events + state.
--    Existing triggers on place_events insert still create inbox rows and
--    dispatch FCM pushes, so no push code changes are needed.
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
-- 5. History thinning: keep 48h full detail, older rows 1/minute, delete 30d+
-- ---------------------------------------------------------------------------
create table if not exists private.location_history_thin_state (
  id smallint primary key default 1 check (id = 1),
  thinned_before timestamptz not null default (now() - interval '30 days'),
  updated_at timestamptz not null default now()
);

insert into private.location_history_thin_state (id, thinned_before)
values (1, now() - interval '30 days')
on conflict (id) do nothing;

revoke all on table private.location_history_thin_state
  from public, anon, authenticated;

create or replace function public.thin_location_history(
  p_keep_hours integer default 48,
  p_days integer default 30
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 3650));
  v_keep_hours integer := greatest(1, least(coalesce(p_keep_hours, 48), v_days * 24));
  v_cutoff timestamptz := date_trunc('minute', now() - make_interval(hours => v_keep_hours));
  v_floor timestamptz := date_trunc('minute', now() - make_interval(days => v_days));
  v_cursor timestamptz;
  v_end timestamptz;
  v_batch integer;
  v_total integer := 0;
begin
  select date_trunc('minute', greatest(thinned_before, v_floor))
  into v_cursor
  from private.location_history_thin_state
  where id = 1;

  v_cursor := coalesce(v_cursor, v_floor);
  if v_cursor >= v_cutoff then
    return 0;
  end if;

  while v_cursor < v_cutoff loop
    v_end := least(v_cursor + interval '1 day', v_cutoff);

    loop
      delete from public.location_history lh
      where lh.id in (
        select ranked.id
        from (
          select
            id,
            row_number() over (
              partition by user_id, date_trunc('minute', recorded_at)
              order by recorded_at asc, id asc
            ) as rn
          from public.location_history
          where recorded_at >= v_cursor
            and recorded_at < v_end
        ) ranked
        where ranked.rn > 1
        limit 5000
      );

      get diagnostics v_batch = row_count;
      v_total := v_total + v_batch;
      exit when v_batch = 0;
    end loop;

    v_cursor := v_end;
  end loop;

  update private.location_history_thin_state
  set thinned_before = v_cutoff,
      updated_at = now()
  where id = 1;

  return v_total;
end $$;

revoke all on function public.thin_location_history(integer, integer)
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
  v_thinned integer := 0;
  v_notifications integer := 0;
  v_devices integer := 0;
begin
  begin
    v_history := public.prune_location_history(v_days);
  exception when others then
    raise warning 'run_daily_retention: location history cleanup failed: %', sqlerrm;
  end;

  begin
    v_thinned := public.thin_location_history(48, v_days);
  exception when others then
    raise warning 'run_daily_retention: location history thinning failed: %', sqlerrm;
  end;

  begin
    v_notifications := public.prune_user_notifications(v_days);
  exception when others then
    raise warning 'run_daily_retention: notification cleanup failed: %', sqlerrm;
  end;

  begin
    -- prune_user_devices is deployed in the live database but has no source
    -- migration in this repo yet. Guard the call so fresh installs still work.
    if to_regprocedure('public.prune_user_devices(integer)') is not null then
      execute 'select public.prune_user_devices($1)' into v_devices using v_days;
    end if;
  exception when others then
    raise warning 'run_daily_retention: device cleanup failed: %', sqlerrm;
  end;

  return jsonb_build_object(
    'days', v_days,
    'location_history_deleted', v_history,
    'location_history_thinned', v_thinned,
    'user_notifications_deleted', v_notifications,
    'user_devices_deleted', v_devices
  );
end $$;

revoke all on function public.run_daily_retention(integer)
  from public, anon, authenticated;
