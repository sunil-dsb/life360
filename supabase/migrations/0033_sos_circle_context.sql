-- SafeCordon migration 0033: Add circle context to SOS alerts & inbox filter
-- Run in Supabase Dashboard -> SQL Editor after 0032_circle_leave_cleanup.sql.
-- Safe to re-run (CREATE OR REPLACE + safe DROP of superseded 5-arg overload).
--
-- What this does:
-- 1. Updates private.notify_sos_event to include circle_name in payload and
--    title/body so multi-circle users immediately know which circle triggered
--    an SOS or cancellation (keeps all place-assignment privacy checks intact).
-- 2. Updates public.claim_push_event to include circle_name for sos and
--    sos_cancel events (keeps place_event and low_battery behavior intact).
-- 3. Extends public.get_my_notifications with optional p_circle_id filter
--    (default null = all circles), preserving current-membership checks from 0032.

-- ---------------------------------------------------------------------------
-- 1. private.notify_sos_event: include circle_name in title/body/payload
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
  v_circle_name text;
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

  select nullif(btrim(name), '') into v_circle_name
  from public.circles
  where id = v_sos.circle_id;
  if v_circle_name is not null then
    v_circle_name := left(v_circle_name, 40);
  end if;

  select name into v_place_name
  from public.places
  where id = v_sos.place_id;

  if v_is_cancel then
    v_title := 'SOS cancelled';
    v_body := case
      when v_circle_name is not null then
        left(v_actor_name || ' cancelled the SOS alert in ' || v_circle_name || '.', 220)
      else
        left(v_actor_name || ' cancelled the SOS alert.', 220)
    end;
    v_action_url := 'safecordon://map';
  else
    v_title := case
      when v_circle_name is not null then
        left('SOS from ' || v_actor_name || ' · ' || v_circle_name, 100)
      else
        left('SOS from ' || v_actor_name, 100)
    end;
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
      when v_is_cancel then jsonb_strip_nulls(
        jsonb_build_object(
          'event_id', v_sos.id::text,
          'circle_id', v_sos.circle_id::text,
          'circle_name', v_circle_name,
          'user_id', v_sos.user_id::text,
          'actor_id', v_actor_id::text
        )
      )
      else jsonb_strip_nulls(
        jsonb_build_object(
          'event_id', v_sos.id::text,
          'circle_id', v_sos.circle_id::text,
          'circle_name', v_circle_name,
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
-- 2. public.claim_push_event: include circle_name for sos and sos_cancel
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
  v_circle_name text;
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

    select nullif(btrim(name), '') into v_circle_name
    from public.circles
    where id = v_sos.circle_id;

    v_name := coalesce(nullif(btrim(v_sos.display_name), ''), 'Someone');
    v_result := jsonb_build_object(
      'kind', 'sos',
      'id', v_sos.id::text,
      'circle_id', v_sos.circle_id,
      'circle_name', v_circle_name,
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

    select nullif(btrim(name), '') into v_circle_name
    from public.circles
    where id = v_sos.circle_id;

    v_result := jsonb_build_object(
      'kind', 'sos_cancel',
      'id', v_sos.id::text,
      'circle_id', v_sos.circle_id,
      'circle_name', v_circle_name,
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

-- ---------------------------------------------------------------------------
-- 3. public.get_my_notifications: add optional p_circle_id filter
-- ---------------------------------------------------------------------------
drop function if exists public.get_my_notifications(integer, timestamptz, uuid, text, boolean);

create or replace function public.get_my_notifications(
  p_limit integer default 40,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_category text default null,
  p_unread_only boolean default false,
  p_circle_id uuid default null
)
returns setof public.user_notifications
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 40), 100));
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_unread_only boolean := coalesce(p_unread_only, false);
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  return query
  select un.*
  from public.user_notifications un
  where un.user_id = v_uid
    and (
      un.circle_id is null
      or exists (
        select 1
        from public.circle_members cm
        where cm.circle_id = un.circle_id
          and cm.user_id = v_uid
      )
    )
    and (p_circle_id is null or un.circle_id = p_circle_id)
    and (v_category is null or un.category = v_category)
    and (not v_unread_only or un.read_at is null)
    and (
      p_before_created_at is null
      or un.created_at < p_before_created_at
      or (un.created_at = p_before_created_at and p_before_id is not null and un.id < p_before_id)
    )
  order by un.created_at desc, un.id desc
  limit v_limit;
end $$;

grant execute on function public.get_my_notifications(integer, timestamptz, uuid, text, boolean, uuid) to authenticated;
