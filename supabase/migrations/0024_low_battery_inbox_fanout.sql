-- SafeCordon migration 0024: low-battery inbox fan-out + preference-aware place inbox
-- Run after 0023_consolidate_retention_cron.sql. Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Place-event inbox rows honor the recipient's place_alerts toggle.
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
    jsonb_build_object(
      'event_id', v_event.id::text,
      'circle_id', v_event.circle_id::text,
      'user_id', v_event.user_id::text,
      'place_id', v_event.place_id::text,
      'place_name', v_place,
      'event_type', v_event.event_type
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

-- ---------------------------------------------------------------------------
-- 2. Low-battery event inbox fan-out to every circle the sender belongs to.
-- ---------------------------------------------------------------------------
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
-- 3. Trigger low-battery inbox fan-out on event creation.
-- ---------------------------------------------------------------------------
create or replace function private.low_battery_event_notify_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.notify_low_battery_event(new.id);
  return new;
end $$;

revoke all on function private.low_battery_event_notify_insert() from public, anon, authenticated;

drop trigger if exists low_battery_events_notify_insert on public.low_battery_events;
create trigger low_battery_events_notify_insert
  after insert on public.low_battery_events
  for each row execute function private.low_battery_event_notify_insert();

-- ---------------------------------------------------------------------------
-- 4. Backfill inbox rows for recent low-battery events (dedupe-safe).
-- ---------------------------------------------------------------------------
do $backfill$
declare
  r record;
begin
  for r in
    select id
    from public.low_battery_events
    where created_at >= now() - interval '30 days'
  loop
    perform private.notify_low_battery_event(r.id);
  end loop;
end $backfill$;
