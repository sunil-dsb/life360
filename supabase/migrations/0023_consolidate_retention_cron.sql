-- SafeCordon migration 0023: consolidate daily retention cleanup into one cron job
-- Run in Supabase Dashboard -> SQL Editor after 0022_notification_inbox_fanout.sql.
-- Safe to re-run.
--
-- Replaces the three separately staggered 30-day retention jobs
-- (safecordon-history-retention, safecordon-notifications-retention,
-- safecordon-devices-retention) with one daily job:
--   safecordon-daily-retention  ->  0 3 * * *  ->  public.run_daily_retention(30)
--
-- Each cleanup is isolated in its own exception block so a failure in one
-- table never prevents the other two from running. The per-minute geofence
-- and push-retry jobs are intentionally left untouched.

create or replace function public.run_daily_retention(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 3650));
  v_history integer := 0;
  v_notifications integer := 0;
  v_devices integer := 0;
begin
  begin
    v_history := public.prune_location_history(v_days);
  exception when others then
    raise warning 'run_daily_retention: location history cleanup failed: %', sqlerrm;
  end;

  begin
    v_notifications := public.prune_user_notifications(v_days);
  exception when others then
    raise warning 'run_daily_retention: notification cleanup failed: %', sqlerrm;
  end;

  begin
    -- prune_user_devices is deployed in the live database but has no source
    -- migration in this repo yet. Guard the call so fresh installs still work.
    if to_regprocedure('public.prune_user_devices(integer)') is not null then
      execute 'select public.prune_user_devices($1)' into v_devices using v_days;
    end if;
  exception when others then
    raise warning 'run_daily_retention: device cleanup failed: %', sqlerrm;
  end;

  return jsonb_build_object(
    'days', v_days,
    'location_history_deleted', v_history,
    'user_notifications_deleted', v_notifications,
    'user_devices_deleted', v_devices
  );
end $$;

revoke all on function public.run_daily_retention(integer) from public, anon, authenticated;

do $cron$
declare
  r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in
      select jobid
      from cron.job
      where jobname in (
        'safecordon-history-retention',
        'safecordon-notifications-retention',
        'safecordon-devices-retention',
        'safecordon-daily-retention'
      )
    loop
      perform cron.unschedule(r.jobid);
    end loop;

    perform cron.schedule(
      'safecordon-daily-retention',
      '0 3 * * *',
      $job$select public.run_daily_retention(30);$job$
    );
  else
    raise notice 'pg_cron is not installed; skipping daily retention schedule';
  end if;
end $cron$;
