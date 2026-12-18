-- SafeCordon migration 0009: authenticated private Realtime channels
-- Run after 0001-0008. Safe to re-run.
--
-- Topics are circle-scoped:
--   circle:<circle_id>:locations  (server broadcast after live_locations change)
--   circle:<circle_id>:sos        (server broadcast via send_sos RPC)
-- (Health/status is polled through get_circle_member_status; broadcasting every
-- health report would create O(N^2) Realtime traffic in a circle.)
--
-- Clients can only RECEIVE on topics for circles they belong to. They cannot
-- INSERT into realtime.messages, so locations/SOS cannot be spoofed by a client.

create or replace function public.is_circle_member_of(p_circle_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.circle_members cm
    where cm.circle_id = p_circle_id
      and cm.user_id = auth.uid()
  );
$$;

revoke all on function public.is_circle_member_of(uuid) from public, anon;
grant execute on function public.is_circle_member_of(uuid) to authenticated;

-- RLS is ALREADY enabled on realtime.messages by Supabase. Do NOT run
-- ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY here: the postgres
-- role does not own that table and Supabase rejects it with
-- "42501: must be owner of table messages" (which aborts the migration).
-- Supabase's supautils allows policy statements on realtime.messages only.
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
          and split_part(realtime.topic(), ':', 3) in ('locations', 'status', 'sos')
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

-- Broadcast a circle member's live pin after a successful location upsert.
create or replace function public.broadcast_live_location()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle_id uuid;
  v_payload jsonb;
begin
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
    select cm.circle_id from public.circle_members cm where cm.user_id = new.user_id
  loop
    -- Realtime is best-effort: a broadcast failure must never abort or roll
    -- back the location ingest transaction that fired this trigger.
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

drop trigger if exists live_locations_broadcast on public.live_locations;
create trigger live_locations_broadcast
  after insert or update
  on public.live_locations
  for each row execute function public.broadcast_live_location();

-- Clean up status broadcast triggers/functions from earlier builds of this
-- migration (health/status is polled instead).
drop trigger if exists device_health_broadcast on public.device_health;
drop trigger if exists profiles_sharing_status_broadcast on public.profiles;
drop function if exists public.broadcast_member_status();
drop function if exists public.broadcast_sharing_status();

-- SOS is sent server-side so clients never need INSERT permission on Realtime.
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

  perform realtime.send(
    jsonb_build_object(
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

  return jsonb_build_object('status', 'ok');
end $$;

revoke all on function public.send_sos(uuid, double precision, double precision) from public, anon;
grant execute on function public.send_sos(uuid, double precision, double precision) to authenticated;
