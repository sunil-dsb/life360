-- SafeCordon migration 0013: Per-user notification preferences & quiet hours
-- Run in Supabase Dashboard -> SQL Editor after 0012_emergency_contacts.sql. Safe to re-run.
--
-- Notes for the future FCM sender:
-- - Non-SOS alerts (place arrivals/departures, low battery) must check these
--   preferences and skip delivery during quiet hours in the user's timezone.
-- - SOS alerts are intentionally NOT a preference: always delivered, always
--   bypassing quiet hours.

-- ---------------------------------------------------------------------------
-- 1. Table + self-only RLS
-- ---------------------------------------------------------------------------
create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  place_alerts boolean not null default true,
  low_battery_alerts boolean not null default true,
  quiet_hours_enabled boolean not null default false,
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  timezone text not null default 'UTC',
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;

drop policy if exists "Users read own notification preferences" on public.notification_preferences;
create policy "Users read own notification preferences"
  on public.notification_preferences for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users insert own notification preferences" on public.notification_preferences;
create policy "Users insert own notification preferences"
  on public.notification_preferences for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users update own notification preferences" on public.notification_preferences;
create policy "Users update own notification preferences"
  on public.notification_preferences for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users delete own notification preferences" on public.notification_preferences;
create policy "Users delete own notification preferences"
  on public.notification_preferences for delete
  to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. RPCs: get (creates defaults + refreshes timezone) / update
-- ---------------------------------------------------------------------------
create or replace function public.get_my_notification_preferences(
  p_timezone text default null
)
returns public.notification_preferences
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text;
  v_row public.notification_preferences;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_timezone is not null then
    v_tz := btrim(p_timezone);
    if char_length(v_tz) = 0
       or char_length(v_tz) > 64
       or v_tz !~ '^[A-Za-z0-9_+./-]+$' then
      v_tz := null;
    end if;
  end if;

  select * into v_row
  from public.notification_preferences
  where user_id = v_uid;

  if not found then
    insert into public.notification_preferences (user_id, timezone)
    values (v_uid, coalesce(v_tz, 'UTC'))
    on conflict (user_id) do nothing;

    select * into v_row
    from public.notification_preferences
    where user_id = v_uid;
  elsif v_tz is not null and v_row.timezone is distinct from v_tz then
    update public.notification_preferences
    set
      timezone = v_tz,
      updated_at = now()
    where user_id = v_uid
    returning * into v_row;
  end if;

  return v_row;
end $$;

create or replace function public.update_my_notification_preferences(
  p_place_alerts boolean default true,
  p_low_battery_alerts boolean default true,
  p_quiet_hours_enabled boolean default false,
  p_quiet_start time default '22:00',
  p_quiet_end time default '07:00',
  p_timezone text default null
)
returns public.notification_preferences
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text;
  v_existing_tz text;
  v_start time := coalesce(p_quiet_start, '22:00'::time);
  v_end time := coalesce(p_quiet_end, '07:00'::time);
  v_row public.notification_preferences;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if v_start = v_end then
    raise exception 'Quiet hours start and end must be different'
      using errcode = '22023';
  end if;

  v_tz := nullif(btrim(coalesce(p_timezone, '')), '');
  if v_tz is not null and (
    char_length(v_tz) > 64
    or v_tz !~ '^[A-Za-z0-9_+./-]+$'
  ) then
    raise exception 'Invalid timezone' using errcode = '22023';
  end if;

  select timezone into v_existing_tz
  from public.notification_preferences
  where user_id = v_uid;

  insert into public.notification_preferences (
    user_id,
    place_alerts,
    low_battery_alerts,
    quiet_hours_enabled,
    quiet_start,
    quiet_end,
    timezone,
    updated_at
  )
  values (
    v_uid,
    coalesce(p_place_alerts, true),
    coalesce(p_low_battery_alerts, true),
    coalesce(p_quiet_hours_enabled, false),
    v_start,
    v_end,
    coalesce(v_tz, v_existing_tz, 'UTC'),
    now()
  )
  on conflict (user_id) do update
  set
    place_alerts = coalesce(p_place_alerts, true),
    low_battery_alerts = coalesce(p_low_battery_alerts, true),
    quiet_hours_enabled = coalesce(p_quiet_hours_enabled, false),
    quiet_start = v_start,
    quiet_end = v_end,
    timezone = coalesce(v_tz, v_existing_tz, 'UTC'),
    updated_at = now()
  returning * into v_row;

  return v_row;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.get_my_notification_preferences(text) to authenticated;
grant execute on function public.update_my_notification_preferences(boolean, boolean, boolean, time, time, text) to authenticated;
