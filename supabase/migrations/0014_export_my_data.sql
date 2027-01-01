-- SafeCordon migration 0014: User data export RPC
-- Run in Supabase Dashboard -> SQL Editor after 0013_notification_preferences.sql. Safe to re-run.
--
-- Returns one structured JSON payload containing only the caller's own data:
-- profile, circles, places in their circles, emergency contacts, notification
-- preferences, signed-in devices, live location, and the last 30 days of
-- location history (matching the retention window in migration 0002).

create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'exported_at', now(),
    'retention_days', 30,
    'profile', (
      select jsonb_build_object(
        'id', p.id,
        'display_name', p.display_name,
        'phone', p.phone,
        'avatar_url', p.avatar_url,
        'sharing_enabled', p.sharing_enabled,
        'updated_at', p.updated_at
      )
      from public.profiles p
      where p.id = v_uid
    ),
    'circles', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'icon', c.icon,
          'role', cm.role,
          'joined_at', cm.joined_at,
          'created_at', c.created_at
        )
        order by cm.joined_at asc, c.created_at asc
      )
      from public.circle_members cm
      join public.circles c on c.id = cm.circle_id
      where cm.user_id = v_uid
    ), '[]'::jsonb),
    'places', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', pl.id,
          'circle_id', pl.circle_id,
          'name', pl.name,
          'lat', pl.lat,
          'lng', pl.lng,
          'radius_meters', pl.radius_meters,
          'created_by', pl.created_by,
          'created_at', pl.created_at
        )
        order by pl.created_at asc
      )
      from public.places pl
      where pl.circle_id in (
        select cm.circle_id
        from public.circle_members cm
        where cm.user_id = v_uid
      )
    ), '[]'::jsonb),
    'emergency_contacts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', ec.id,
          'name', ec.name,
          'phone', ec.phone,
          'relationship', ec.relationship,
          'created_at', ec.created_at,
          'updated_at', ec.updated_at
        )
        order by ec.created_at asc, ec.id asc
      )
      from public.emergency_contacts ec
      where ec.user_id = v_uid
    ), '[]'::jsonb),
    'notification_preferences', (
      select jsonb_build_object(
        'place_alerts', np.place_alerts,
        'low_battery_alerts', np.low_battery_alerts,
        'quiet_hours_enabled', np.quiet_hours_enabled,
        'quiet_start', np.quiet_start,
        'quiet_end', np.quiet_end,
        'timezone', np.timezone,
        'updated_at', np.updated_at
      )
      from public.notification_preferences np
      where np.user_id = v_uid
    ),
    'devices', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'device_name', d.device_name,
          'platform', d.platform,
          'os_version', d.os_version,
          'app_version', d.app_version,
          'last_active_at', d.last_active_at,
          'revoked_at', d.revoked_at,
          'created_at', d.created_at
        )
        order by d.last_active_at desc, d.created_at desc
      )
      from public.user_devices d
      where d.user_id = v_uid
    ), '[]'::jsonb),
    'live_location', (
      select jsonb_build_object(
        'lat', ll.lat,
        'lng', ll.lng,
        'battery_level', ll.battery_level,
        'is_charging', ll.is_charging,
        'accuracy_meters', ll.accuracy_meters,
        'speed_mps', ll.speed_mps,
        'recorded_at', ll.recorded_at,
        'updated_at', ll.updated_at
      )
      from public.live_locations ll
      where ll.user_id = v_uid
    ),
    'location_history', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'lat', lh.lat,
          'lng', lh.lng,
          'battery_level', lh.battery_level,
          'recorded_at', lh.recorded_at
        )
        order by lh.recorded_at asc, lh.id asc
      )
      from public.location_history lh
      where lh.user_id = v_uid
        and lh.recorded_at >= now() - interval '30 days'
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

grant execute on function public.export_my_data() to authenticated;
