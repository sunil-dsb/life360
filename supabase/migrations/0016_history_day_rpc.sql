-- SafeCordon migration 0016: fast member day history
-- Run in Supabase Dashboard -> SQL Editor after 0015_sos_cancel.sql.
-- Safe to re-run.
--
-- 1. Index that serves the day range query in one index scan.
-- 2. One compact RPC that returns a day of history as [lat, lng, epoch_ms]
--    tuples, so the app no longer pages through raw rows over several
--    requests. Caller must share a circle with the target member.

create index if not exists location_history_user_recorded_idx
  on public.location_history (user_id, recorded_at, id)
  include (lat, lng);

create or replace function public.get_member_day_history(
  p_user_id uuid,
  p_start timestamptz,
  p_end timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_points jsonb;
  v_count integer := 0;
  v_first timestamptz;
  v_last timestamptz;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_user_id is null or p_start is null or p_end is null then
    raise exception 'Missing history range' using errcode = '22023';
  end if;

  if p_end <= p_start or p_end - p_start > interval '2 days' then
    raise exception 'Invalid history range' using errcode = '22023';
  end if;

  if p_user_id <> v_uid and not exists (
    select 1
    from public.circle_members mine
    join public.circle_members theirs on theirs.circle_id = mine.circle_id
    where mine.user_id = v_uid
      and theirs.user_id = p_user_id
  ) then
    raise exception 'Not allowed to view this member''s history' using errcode = '42501';
  end if;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_array(
          lh.lat,
          lh.lng,
          floor(extract(epoch from lh.recorded_at) * 1000)::bigint
        )
        order by lh.recorded_at asc, lh.id asc
      ),
      '[]'::jsonb
    ),
    count(*)::integer,
    min(lh.recorded_at),
    max(lh.recorded_at)
  into v_points, v_count, v_first, v_last
  from public.location_history lh
  where lh.user_id = p_user_id
    and lh.recorded_at >= p_start
    and lh.recorded_at < p_end;

  return jsonb_build_object(
    'totalPoints', v_count,
    'firstAt', v_first,
    'lastAt', v_last,
    'points', v_points
  );
end $$;

revoke all on function public.get_member_day_history(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_member_day_history(uuid, timestamptz, timestamptz) to authenticated;
