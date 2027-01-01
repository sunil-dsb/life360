-- SafeCordon migration 0015: Cancel SOS (sender or receiver) + cancel push
-- Run in Supabase Dashboard -> SQL Editor after 0014_export_my_data.sql.
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Cancellation state on sos_events
-- ---------------------------------------------------------------------------
alter table public.sos_events
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users(id) on delete set null,
  add column if not exists cancel_notified_at timestamptz,
  add column if not exists cancel_push_claimed_at timestamptz;

create index if not exists sos_events_active_idx
  on public.sos_events (circle_id, created_at desc)
  where cancelled_at is null;

alter table public.push_deliveries
  drop constraint if exists push_deliveries_event_kind_check;
alter table public.push_deliveries
  add constraint push_deliveries_event_kind_check
  check (event_kind in ('place_event', 'sos', 'sos_cancel'));

-- ---------------------------------------------------------------------------
-- 2. cancel_sos RPC (any member of the circle may cancel: sender or receiver)
-- ---------------------------------------------------------------------------
create or replace function public.cancel_sos(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sos public.sos_events%rowtype;
  v_name text;
  v_changed boolean := false;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_sos
  from public.sos_events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'SOS event not found' using errcode = 'P0002';
  end if;

  if not public.is_circle_member_of(v_sos.circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;

  if v_sos.cancelled_at is null then
    update public.sos_events
    set cancelled_at = now(),
        cancelled_by = v_uid
    where id = v_sos.id
    returning * into v_sos;

    v_changed := true;

    select display_name into v_name from public.profiles where id = v_uid;

    begin
      perform realtime.send(
        jsonb_build_object(
          'eventId', v_sos.id,
          'userId', v_sos.user_id,
          'circleId', v_sos.circle_id,
          'cancelledBy', v_uid,
          'cancelledByName', v_name,
          'cancelledAt', v_sos.cancelled_at
        ),
        'sos_cancelled',
        'circle:' || v_sos.circle_id::text || ':sos',
        true
      );
    exception when others then
      raise warning 'SOS cancel broadcast failed for circle %: %', v_sos.circle_id, sqlerrm;
    end;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'eventId', v_sos.id,
    'cancelledAt', v_sos.cancelled_at,
    'changed', v_changed
  );
end $$;

revoke all on function public.cancel_sos(uuid) from public, anon;
grant execute on function public.cancel_sos(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Cancel push dispatch (data-only FCM stops ringing on every receiver)
-- ---------------------------------------------------------------------------
create or replace function private.sos_event_cancel_push_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.cancelled_at is not null and old.cancelled_at is null then
    perform private.send_push_dispatch('sos_cancel', new.id::text);
  end if;
  return new;
end $$;

revoke all on function private.sos_event_cancel_push_trigger() from public, anon, authenticated;

drop trigger if exists sos_events_cancel_push_dispatch on public.sos_events;
create trigger sos_events_cancel_push_dispatch
  after update of cancelled_at on public.sos_events
  for each row
  execute function private.sos_event_cancel_push_trigger();

-- ---------------------------------------------------------------------------
-- 4. Push claim/complete/retry support for sos_cancel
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
  v_name text;
  v_actor_name text;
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
    ) pending
    order by created_at
    limit 100
  loop
    perform private.send_push_dispatch(r.kind, r.id);
  end loop;

  delete from public.push_deliveries
  where sent_at < now() - interval '30 days';
end $$;

revoke all on function private.retry_pending_push_events() from public, anon, authenticated;
