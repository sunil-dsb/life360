-- SafeCordon migration 0002: location_history retention (30 days)
-- Run in Supabase Dashboard -> SQL Editor after 0001. Safe to re-run.
--
-- Deletes history older than the retention window daily at 03:00 UTC,
-- in batches of 5,000 rows so the delete never locks the table.
-- The app only reads the last 24-48h today; 30 days leaves headroom
-- for future history views while bounding storage and privacy exposure.
-- Change the day count in the cron call below (and nothing else) to retune.

create extension if not exists pg_cron;

create or replace function public.prune_location_history(p_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
  v_total integer := 0;
begin
  loop
    delete from public.location_history
    where id in (
      select id from public.location_history
      where recorded_at < now() - (p_days || ' days')::interval
      order by recorded_at
      limit 5000
    );
    get diagnostics v_deleted = row_count;
    v_total := v_total + v_deleted;
    exit when v_deleted = 0;
  end loop;
  return v_total;
end $$;

select cron.schedule(
  'safecordon-history-retention',
  '0 3 * * *',
  $$select public.prune_location_history(30);$$
);
