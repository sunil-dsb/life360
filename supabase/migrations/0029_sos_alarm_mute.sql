-- SafeCordon migration 0027: once-a-day, max 2-hour SOS alarm mute
-- Run in Supabase Dashboard -> SQL Editor after 0026_place_event_coords.sql.
-- Safe to re-run (columns use IF NOT EXISTS; functions are replaced cleanly).
--
-- Muting only silences the loud siren / DND bypass on that user's device.
-- SOS inbox rows are still created by existing triggers, and other circle
-- members continue to receive full emergency SOS alarms normally.

-- ---------------------------------------------------------------------------
-- 1. Columns on public.notification_preferences
-- ---------------------------------------------------------------------------
alter table public.notification_preferences
  add column if not exists sos_muted_until timestamptz;

alter table public.notification_preferences
  add column if not exists sos_mute_day date;

-- ---------------------------------------------------------------------------
-- 2. RPC: set_sos_alarm_mute(p_minutes, p_timezone)
--    - p_minutes = 1..120: mutes SOS alarm once per local calendar day
--    - p_minutes = 0 / null: resumes SOS alarm immediately (keeps daily slot used)
-- ---------------------------------------------------------------------------
create or replace function public.set_sos_alarm_mute(
  p_minutes integer,
  p_timezone text default null
)
returns public.notification_preferences
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pref public.notification_preferences%rowtype;
  v_tz text;
  v_today date;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Ensure a preferences row exists for the caller.
  select * into v_pref
  from public.get_my_notification_preferences(p_timezone);

  -- Resolve a safe IANA timezone for local calendar day reset.
  v_tz := coalesce(nullif(btrim(p_timezone), ''), nullif(btrim(v_pref.timezone), ''), 'UTC');
  if not exists (select 1 from pg_timezone_names where name = v_tz) then
    v_tz := 'UTC';
  end if;

  v_today := (now() at time zone v_tz)::date;

  if p_minutes is null or p_minutes = 0 then
    update public.notification_preferences
    set sos_muted_until = null,
        timezone = v_tz,
        updated_at = now()
    where user_id = v_uid
    returning * into v_pref;
    return v_pref;
  end if;

  if p_minutes < 1 or p_minutes > 120 then
    raise exception 'SOS alarm pause must be between 1 and 120 minutes.'
      using errcode = '22023';
  end if;

  if v_pref.sos_mute_day = v_today then
    raise exception 'You already used your daily SOS alarm pause today. It resets tomorrow.'
      using errcode = '22023';
  end if;

  update public.notification_preferences
  set sos_muted_until = now() + make_interval(mins => p_minutes),
      sos_mute_day = v_today,
      timezone = v_tz,
      updated_at = now()
  where user_id = v_uid
  returning * into v_pref;

  return v_pref;
end $$;

revoke all on function public.set_sos_alarm_mute(integer, text)
  from public, anon, authenticated;
grant execute on function public.set_sos_alarm_mute(integer, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Privacy-safe RPC: get_circle_sos_muted_members(p_circle_id)
--    Returns only other members in the caller's circle who currently have
--    their SOS alarm muted so the sender knows not to rely on that phone ringing.
-- ---------------------------------------------------------------------------
create or replace function public.get_circle_sos_muted_members(
  p_circle_id uuid
)
returns table (
  user_id uuid,
  muted_until timestamptz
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
  if p_circle_id is null then
    raise exception 'circleId is required' using errcode = '22023';
  end if;
  if not public.is_circle_member_of(p_circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;

  return query
  select
    cm.user_id,
    np.sos_muted_until as muted_until
  from public.circle_members cm
  join public.notification_preferences np on np.user_id = cm.user_id
  where cm.circle_id = p_circle_id
    and cm.user_id <> v_uid
    and np.sos_muted_until is not null
    and np.sos_muted_until > now();
end $$;

revoke all on function public.get_circle_sos_muted_members(uuid)
  from public, anon, authenticated;
grant execute on function public.get_circle_sos_muted_members(uuid)
  to authenticated;
