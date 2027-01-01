-- SafeCordon migration 0011: FCM-only push delivery
-- Run after 0001-0010. Safe to re-run.
--
-- What this does:
-- 1. Renames push_tokens.expo_push_token -> token (the column stores native
--    FCM tokens; no Expo Push Service tokens are used anymore) and recreates
--    the token RPCs against the new name.
-- 2. Persists SOS events so backgrounded/offline members can be reached by
--    push instead of relying on foreground Realtime only.
-- 3. Adds idempotent, retryable push dispatch to the send-push Edge Function
--    for place arrivals/leaves and SOS via pg_net + pg_cron.
-- 4. Adds a private push_deliveries ledger so retries do not re-notify tokens
--    that already accepted an event.
--
-- After running this migration:
--   a) Deploy the Edge Function:
--        supabase functions deploy send-push --no-verify-jwt
--   b) Set its secrets:
--        supabase secrets set FCM_SERVICE_ACCOUNT="$(cat /path/to/service-account.json)"
--        supabase secrets set PUSH_WEBHOOK_SECRET="<long random secret>"
--   c) Configure the database trigger (SQL Editor):
--        update private.push_delivery_config
--        set enabled = true,
--            function_url = 'https://<project-ref>.supabase.co/functions/v1/send-push',
--            webhook_secret = '<same PUSH_WEBHOOK_SECRET>',
--            events_after = now(),
--            updated_at = now()
--        where id = 1;

create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- 1. push_tokens: legacy column rename + RPCs
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'push_tokens'
      and column_name = 'expo_push_token'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'push_tokens'
      and column_name = 'token'
  ) then
    alter table public.push_tokens rename column expo_push_token to token;
  end if;
end $$;

-- Expo Push Service is no longer used. Drop legacy Expo tokens and make FCM
-- the default for new rows.
alter table public.push_tokens alter column provider set default 'fcm';
delete from public.push_tokens where provider = 'expo';

create or replace function public.register_push_token(
  p_token text,
  p_provider text default 'fcm',
  p_platform text default 'android',
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_provider text := coalesce(nullif(p_provider, ''), 'fcm');
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_token is null or length(trim(p_token)) < 8 then
    raise exception 'A valid push token is required' using errcode = '22023';
  end if;
  if v_provider not in ('fcm', 'apns') then
    raise exception 'Unsupported push provider' using errcode = '22023';
  end if;

  -- One token belongs to one active account. Reassigning on sign-in removes the
  -- previous account's binding (no alerts for a signed-out user on this phone).
  delete from public.push_tokens
  where provider = v_provider
    and token = p_token
    and user_id <> v_uid;

  -- Drop stale rotated tokens for the same device/account.
  if p_device_id is not null then
    delete from public.push_tokens
    where user_id = v_uid
      and device_id = p_device_id
      and token <> p_token;
  end if;

  update public.push_tokens
  set provider = v_provider,
      platform = coalesce(p_platform, platform),
      device_id = coalesce(p_device_id, device_id),
      last_seen_at = now()
  where user_id = v_uid
    and token = p_token;

  if not found then
    insert into public.push_tokens (
      user_id, token, provider, platform, device_id, last_seen_at, created_at
    ) values (
      v_uid, p_token, v_provider, p_platform, p_device_id, now(), now()
    );
  end if;

  return jsonb_build_object('registered', true, 'provider', v_provider);
end $$;

revoke all on function public.register_push_token(text, text, text, text) from public, anon;
grant execute on function public.register_push_token(text, text, text, text) to authenticated;

create or replace function public.unregister_push_token(p_token text)
returns jsonb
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

  delete from public.push_tokens
  where user_id = v_uid
    and token = p_token;

  return jsonb_build_object('unregistered', true);
end $$;

revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Persisted SOS events + shared push claim timestamp
-- ---------------------------------------------------------------------------
create table if not exists public.sos_events (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text,
  lat double precision not null check (lat >= -90 and lat <= 90),
  lng double precision not null check (lng >= -180 and lng <= 180),
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  push_claimed_at timestamptz
);

create index if not exists sos_events_circle_created_idx
  on public.sos_events (circle_id, created_at desc);
create index if not exists sos_events_push_pending_idx
  on public.sos_events (created_at) where notified_at is null;

alter table public.sos_events enable row level security;

drop policy if exists "sos_events_select_circle" on public.sos_events;
create policy "sos_events_select_circle"
  on public.sos_events for select
  to authenticated
  using (public.is_circle_member_of(circle_id));

revoke all on public.sos_events from anon, authenticated;
grant select on public.sos_events to authenticated;

alter table public.place_events
  add column if not exists push_claimed_at timestamptz;

-- Replace the foreground-only Realtime SOS RPC with a persisted event. The
-- Realtime broadcast stays for instant foreground banners; push handles
-- backgrounded, swiped-away, and offline recipients.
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

  insert into public.sos_events (
    circle_id, user_id, display_name, lat, lng
  ) values (
    p_circle_id, v_uid, v_name, p_lat, p_lng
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

  return jsonb_build_object('status', 'ok', 'eventId', v_event_id);
end $$;

revoke all on function public.send_sos(uuid, double precision, double precision) from public, anon;
grant execute on function public.send_sos(uuid, double precision, double precision) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Push delivery ledger (service-role only; no client policies)
-- ---------------------------------------------------------------------------
create table if not exists public.push_deliveries (
  event_kind text not null check (event_kind in ('place_event', 'sos')),
  event_id text not null,
  token text not null,
  sent_at timestamptz not null default now(),
  primary key (event_kind, event_id, token)
);

create index if not exists push_deliveries_sent_at_idx
  on public.push_deliveries (sent_at);

alter table public.push_deliveries enable row level security;
revoke all on public.push_deliveries from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Private webhook configuration + dispatch helpers
-- ---------------------------------------------------------------------------
create schema if not exists private;

create table if not exists private.push_delivery_config (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  function_url text,
  webhook_secret text,
  events_after timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into private.push_delivery_config (id) values (1)
on conflict (id) do nothing;

revoke all on table private.push_delivery_config from public, anon, authenticated;

create or replace function private.send_push_dispatch(p_kind text, p_id text)
returns void
language plpgsql
security definer
set search_path = public, net
as $$
declare
  v_cfg private.push_delivery_config%rowtype;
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

  begin
    perform net.http_post(
      url := v_cfg.function_url,
      body := jsonb_build_object('kind', p_kind, 'id', p_id),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-webhook-secret', v_cfg.webhook_secret
      ),
      timeout_milliseconds := 5000
    );
  exception when others then
    -- pg_net/network failures must never abort the triggering transaction.
    raise warning 'push dispatch failed for % %: %', p_kind, p_id, sqlerrm;
  end;
end $$;

revoke all on function private.send_push_dispatch(text, text) from public, anon, authenticated;

create or replace function private.place_event_push_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.send_push_dispatch('place_event', new.id::text);
  return new;
end $$;

revoke all on function private.place_event_push_trigger() from public, anon, authenticated;

create or replace function private.sos_event_push_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.send_push_dispatch('sos', new.id::text);
  return new;
end $$;

revoke all on function private.sos_event_push_trigger() from public, anon, authenticated;

drop trigger if exists place_events_push_dispatch on public.place_events;
create trigger place_events_push_dispatch
  after insert on public.place_events
  for each row execute function private.place_event_push_trigger();

drop trigger if exists sos_events_push_dispatch on public.sos_events;
create trigger sos_events_push_dispatch
  after insert on public.sos_events
  for each row execute function private.sos_event_push_trigger();

-- ---------------------------------------------------------------------------
-- 5. Service-role RPCs used by the send-push Edge Function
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
  else
    raise exception 'Unsupported push event kind' using errcode = '22023';
  end if;
end $$;

revoke all on function public.complete_push_event(text, text, boolean) from public, anon, authenticated;
grant execute on function public.complete_push_event(text, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Retry pending events every minute (covers failed pg_net/Edge calls)
-- ---------------------------------------------------------------------------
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
end $$;

revoke all on function private.retry_pending_push_events() from public, anon, authenticated;

select cron.schedule(
  'safecordon-push-retry',
  '* * * * *',
  $$select private.retry_pending_push_events();$$
);
