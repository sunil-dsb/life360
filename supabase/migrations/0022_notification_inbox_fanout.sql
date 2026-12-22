-- SafeCordon migration 0022: persist notification inbox rows at event creation
-- Run in Supabase Dashboard -> SQL Editor after 0021_activity_feed.sql.
-- Safe to re-run (helpers are replaced; backfill is deduplicated).
--
-- The inbox must not depend on FCM: a notification belongs in
-- public.user_notifications as soon as the circle event happens, even if the
-- recipient has no push token, push delivery fails, or the device is offline.
-- send-push now only handles delivery; these triggers own inbox fan-out.

-- ---------------------------------------------------------------------------
-- 1. Shared helpers (private; invoked only by triggers / backfill)
-- ---------------------------------------------------------------------------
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
      else jsonb_build_object(
        'event_id', v_sos.id::text,
        'circle_id', v_sos.circle_id::text,
        'user_id', v_sos.user_id::text,
        'lat', v_sos.lat,
        'lng', v_sos.lng,
        'place_id', v_sos.place_id,
        'place_name', v_place_name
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
  where cm.circle_id = v_event.circle_id
    and cm.user_id <> v_event.user_id
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

revoke all on function private.notify_sos_event(uuid, text) from public, anon, authenticated;
revoke all on function private.notify_place_event(bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Triggers on source events
-- ---------------------------------------------------------------------------
create or replace function private.sos_event_notify_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.notify_sos_event(new.id, 'sos');
  return new;
end $$;

create or replace function private.sos_event_notify_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.cancelled_at is not null and old.cancelled_at is null then
    perform private.notify_sos_event(new.id, 'cancel');
  end if;
  return new;
end $$;

create or replace function private.place_event_notify_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.notify_place_event(new.id);
  return new;
end $$;

revoke all on function private.sos_event_notify_insert() from public, anon, authenticated;
revoke all on function private.sos_event_notify_cancel() from public, anon, authenticated;
revoke all on function private.place_event_notify_insert() from public, anon, authenticated;

drop trigger if exists sos_events_notify_insert on public.sos_events;
create trigger sos_events_notify_insert
  after insert on public.sos_events
  for each row execute function private.sos_event_notify_insert();

drop trigger if exists sos_events_notify_cancel on public.sos_events;
create trigger sos_events_notify_cancel
  after update of cancelled_at on public.sos_events
  for each row execute function private.sos_event_notify_cancel();

drop trigger if exists place_events_notify_insert on public.place_events;
create trigger place_events_notify_insert
  after insert on public.place_events
  for each row execute function private.place_event_notify_insert();

-- ---------------------------------------------------------------------------
-- 3. Backfill inbox rows for recent events where push previously failed or
--    the recipient had no token. Dedupe keys make this safe to re-run.
-- ---------------------------------------------------------------------------
do $backfill$
declare
  r record;
begin
  for r in
    select id, cancelled_at
    from public.sos_events
    where created_at >= now() - interval '30 days'
  loop
    perform private.notify_sos_event(r.id, 'sos');
    if r.cancelled_at is not null then
      perform private.notify_sos_event(r.id, 'cancel');
    end if;
  end loop;

  for r in
    select id
    from public.place_events
    where created_at >= now() - interval '30 days'
  loop
    perform private.notify_place_event(r.id);
  end loop;
end $backfill$;
