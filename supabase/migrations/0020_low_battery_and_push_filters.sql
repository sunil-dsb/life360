-- SafeCordon migration 0020: low-battery (< 15%) server alerts with hysteresis/cooldown,
-- geofence paused-sharing safety guard, and push retry/cleanup support.
-- Run in Supabase Dashboard -> SQL Editor after 0019. Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Allow 'low_battery' in push_deliveries ledger
-- ---------------------------------------------------------------------------
alter table public.push_deliveries
  drop constraint if exists push_deliveries_event_kind_check;
alter table public.push_deliveries
  add constraint push_deliveries_event_kind_check
  check (event_kind in ('place_event', 'sos', 'sos_cancel', 'low_battery'));

-- ---------------------------------------------------------------------------
-- 2. Low-battery state & events (server-managed; no direct client writes)
-- ---------------------------------------------------------------------------
create table if not exists public.battery_alert_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  is_low_alerted boolean not null default false,
  last_alerted_at timestamptz,
  last_battery_level integer,
  updated_at timestamptz not null default now()
);

alter table public.battery_alert_states enable row level security;
revoke all on table public.battery_alert_states from public, anon, authenticated;

create table if not exists public.low_battery_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  battery_level integer not null check (battery_level >= 0 and battery_level <= 100),
  is_charging boolean not null default false,
  lat double precision,
  lng double precision,
  notified_at timestamptz,
  push_claimed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists low_battery_events_user_created_idx
  on public.low_battery_events (user_id, created_at desc);
create index if not exists low_battery_events_push_pending_idx
  on public.low_battery_events (created_at)
  where notified_at is null;

alter table public.low_battery_events enable row level security;
revoke all on table public.low_battery_events from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Server-side low-battery (< 15%) detection with hysteresis + 3h cooldown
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

  -- Recovery hysteresis: require >= 20% (or >= 15% while charging) before
  -- re-arming so fluctuating percentages around 15% never spam circle members.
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
      select 1 from public.circle_members cm where cm.user_id = new.user_id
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
  -- Alert evaluation must never abort location ingest.
  raise warning 'evaluate_low_battery_alert failed for %: %', new.user_id, sqlerrm;
  return new;
end $$;

revoke all on function public.evaluate_low_battery_alert() from public, anon, authenticated;

drop trigger if exists live_locations_low_battery_eval on public.live_locations;
create trigger live_locations_low_battery_eval
  after insert or update on public.live_locations
  for each row
  execute function public.evaluate_low_battery_alert();

-- ---------------------------------------------------------------------------
-- 4. Trigger push dispatch on low_battery_events insert
-- ---------------------------------------------------------------------------
create or replace function private.low_battery_event_push_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.send_push_dispatch('low_battery', new.id::text);
  return new;
end $$;

revoke all on function private.low_battery_event_push_trigger() from public, anon, authenticated;

drop trigger if exists low_battery_events_push_dispatch on public.low_battery_events;
create trigger low_battery_events_push_dispatch
  after insert on public.low_battery_events
  for each row
  execute function private.low_battery_event_push_trigger();

-- ---------------------------------------------------------------------------
-- 5. Skip paused members during geofence evaluation (keeps 0001 hysteresis)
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
-- 6. Extend claim, complete, and retry RPCs to support 'low_battery'
-- ---------------------------------------------------------------------------
create or replace function public.claim_push_event(p_kind text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_place public.place_events%rowtype;
  v_sos public.sos_events%rowtype;
  v_battery public.low_battery_events%rowtype;
  v_name text;
  v_actor_name text;
  v_circle_id uuid;
  v_result jsonb;
begin
  if p_kind = 'place_event' then
    begin
      update public.place_events
      set push_claimed_at = now()
      where id = p_id::bigint
        and notified_at is null
        and (push_claimed_at is null or push_claimed_at < now() - interval '2 minutes')
      returning * into v_place;
    exception when invalid_text_representation then
      return null;
    end;

    if not found then
      return null;
    end if;

    select display_name into v_name
    from public.profiles
    where id = v_place.user_id;

    v_result := jsonb_build_object(
      'kind', 'place_event',
      'id', v_place.id::text,
      'circle_id', v_place.circle_id,
      'user_id', v_place.user_id,
      'actor_name', coalesce(nullif(btrim(v_name), ''), 'Someone'),
      'place_name', v_place.place_name,
      'event_type', v_place.event_type,
      'created_at', v_place.created_at
    );
  elsif p_kind = 'sos' then
    begin
      update public.sos_events
      set push_claimed_at = now()
      where id = p_id::uuid
        and notified_at is null
        and cancelled_at is null
        and (push_claimed_at is null or push_claimed_at < now() - interval '2 minutes')
      returning * into v_sos;
    exception when invalid_text_representation then
      return null;
    end;

    if not found then
      return null;
    end if;

    v_name := coalesce(nullif(btrim(v_sos.display_name), ''), 'Someone');
    v_result := jsonb_build_object(
      'kind', 'sos',
      'id', v_sos.id::text,
      'circle_id', v_sos.circle_id,
      'user_id', v_sos.user_id,
      'display_name', v_name,
      'lat', v_sos.lat,
      'lng', v_sos.lng,
      'created_at', v_sos.created_at
    );
  elsif p_kind = 'sos_cancel' then
    begin
      update public.sos_events
      set cancel_push_claimed_at = now()
      where id = p_id::uuid
        and cancelled_at is not null
        and cancel_notified_at is null
        and (cancel_push_claimed_at is null or cancel_push_claimed_at < now() - interval '2 minutes')
      returning * into v_sos;
    exception when invalid_text_representation then
      return null;
    end;

    if not found then
      return null;
    end if;

    select display_name into v_actor_name
    from public.profiles
    where id = v_sos.cancelled_by;

    v_result := jsonb_build_object(
      'kind', 'sos_cancel',
      'id', v_sos.id::text,
      'circle_id', v_sos.circle_id,
      'user_id', v_sos.user_id,
      'actor_id', v_sos.cancelled_by,
      'actor_name', coalesce(nullif(btrim(v_actor_name), ''), 'Someone'),
      'created_at', v_sos.cancelled_at
    );
  elsif p_kind = 'low_battery' then
    begin
      update public.low_battery_events
      set push_claimed_at = now()
      where id = p_id::uuid
        and notified_at is null
        and (push_claimed_at is null or push_claimed_at < now() - interval '2 minutes')
      returning * into v_battery;
    exception when invalid_text_representation then
      return null;
    end;

    if not found then
      return null;
    end if;

    select display_name into v_name
    from public.profiles
    where id = v_battery.user_id;

    select cm.circle_id into v_circle_id
    from public.circle_members cm
    where cm.user_id = v_battery.user_id
    order by cm.joined_at asc
    limit 1;

    v_result := jsonb_build_object(
      'kind', 'low_battery',
      'id', v_battery.id::text,
      'circle_id', v_circle_id,
      'user_id', v_battery.user_id,
      'actor_name', coalesce(nullif(btrim(v_name), ''), 'Someone'),
      'battery_level', v_battery.battery_level,
      'is_charging', v_battery.is_charging,
      'lat', v_battery.lat,
      'lng', v_battery.lng,
      'created_at', v_battery.created_at
    );
  else
    raise exception 'Unsupported push event kind' using errcode = '22023';
  end if;

  return v_result;
end $$;

revoke all on function public.claim_push_event(text, text) from public, anon, authenticated;
grant execute on function public.claim_push_event(text, text) to service_role;

create or replace function public.complete_push_event(
  p_kind text,
  p_id text,
  p_success boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_kind = 'place_event' then
    update public.place_events
    set notified_at = case when p_success then now() else notified_at end,
        push_claimed_at = null
    where id = p_id::bigint;
  elsif p_kind = 'sos' then
    update public.sos_events
    set notified_at = case when p_success then now() else notified_at end,
        push_claimed_at = null
    where id = p_id::uuid;
  elsif p_kind = 'sos_cancel' then
    update public.sos_events
    set cancel_notified_at = case when p_success then now() else cancel_notified_at end,
        cancel_push_claimed_at = null
    where id = p_id::uuid;
  elsif p_kind = 'low_battery' then
    update public.low_battery_events
    set notified_at = case when p_success then now() else notified_at end,
        push_claimed_at = null
    where id = p_id::uuid;
  else
    raise exception 'Unsupported push event kind' using errcode = '22023';
  end if;
end $$;

revoke all on function public.complete_push_event(text, text, boolean) from public, anon, authenticated;
grant execute on function public.complete_push_event(text, text, boolean) to service_role;

create or replace function private.retry_pending_push_events()
returns void
language plpgsql
security definer
set search_path = public, net
as $$
declare
  v_cfg private.push_delivery_config%rowtype;
  r record;
begin
  select * into v_cfg
  from private.push_delivery_config
  where id = 1;

  if not found
     or not v_cfg.enabled
     or coalesce(btrim(v_cfg.function_url), '') = ''
     or coalesce(btrim(v_cfg.webhook_secret), '') = '' then
    return;
  end if;

  for r in
    select kind, id
    from (
      (
        select 'place_event'::text as kind, id::text as id, created_at
        from public.place_events
        where notified_at is null
          and created_at >= v_cfg.events_after
          and created_at < now() - interval '30 seconds'
          and (push_claimed_at is null or push_claimed_at < now() - interval '2 minutes')
        order by created_at
        limit 50
      )
      union all
      (
        select 'sos'::text as kind, id::text as id, created_at
        from public.sos_events
        where notified_at is null
          and cancelled_at is null
          and created_at >= v_cfg.events_after
          and created_at < now() - interval '30 seconds'
          and (push_claimed_at is null or push_claimed_at < now() - interval '2 minutes')
        order by created_at
        limit 50
      )
      union all
      (
        select 'sos_cancel'::text as kind, id::text as id, cancelled_at as created_at
        from public.sos_events
        where cancelled_at is not null
          and cancel_notified_at is null
          and cancelled_at >= v_cfg.events_after
          and cancelled_at < now() - interval '30 seconds'
          and (cancel_push_claimed_at is null or cancel_push_claimed_at < now() - interval '2 minutes')
        order by cancelled_at
        limit 50
      )
      union all
      (
        select 'low_battery'::text as kind, id::text as id, created_at
        from public.low_battery_events
        where notified_at is null
          and created_at >= v_cfg.events_after
          and created_at < now() - interval '30 seconds'
          and (push_claimed_at is null or push_claimed_at < now() - interval '2 minutes')
        order by created_at
        limit 50
      )
    ) pending
    order by created_at
    limit 100
  loop
    perform private.send_push_dispatch(r.kind, r.id);
  end loop;

  delete from public.push_deliveries
  where sent_at < now() - interval '30 days';

  delete from public.low_battery_events
  where created_at < now() - interval '30 days';
end $$;

revoke all on function private.retry_pending_push_events() from public, anon, authenticated;
