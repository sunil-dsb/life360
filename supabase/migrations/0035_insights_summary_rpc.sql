-- SafeCordon migration 0035: Server-side Insights Summary RPC + 24h active SOS rule
-- Run in Supabase Dashboard -> SQL Editor after 0034_battery_speed_sharing.sql.
-- Safe to re-run (CREATE OR REPLACE, IF NOT EXISTS).
--
-- Why this exists:
--   * Circle insights, Place insights, Places pie chart, and Activity previews
--     previously aggregated only the latest 100 raw events on the phone, causing
--     partial totals and requiring a confusing "Load older" button.
--   * This single read RPC computes exact totals, daily buckets, per-place &
--     per-member stats, time-of-day splits, recent paired visits, and active SOS
--     alerts (24h TTL) directly in Postgres (~2-4 KB response).
--   * The Log tab continues to use get_circle_activity with infinite scroll.

create index if not exists place_events_circle_place_created_idx
  on public.place_events (circle_id, place_id, created_at desc);

create or replace function public.get_circle_insights_summary(
  p_circle_id uuid,
  p_place_id uuid default null,
  p_since timestamptz default null,
  p_until timestamptz default null,
  p_member_user_id uuid default null,
  p_tz text default 'UTC'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_until timestamptz := coalesce(p_until, now());
  v_since timestamptz := coalesce(p_since, v_until - interval '7 days');
  v_tz text := 'UTC';
  v_sos_cutoff timestamptz := now() - interval '24 hours';
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.is_circle_member_of(p_circle_id) then
    raise exception 'Not a member of this circle' using errcode = '42501';
  end if;
  if p_place_id is not null and not exists (
    select 1
    from public.places p
    where p.id = p_place_id
      and p.circle_id = p_circle_id
      and private.can_access_place(p.id, v_uid)
  ) then
    raise exception 'Place is not part of this circle' using errcode = '22023';
  end if;

  -- Clamp window to at most 90 days and guarantee v_since <= v_until.
  if v_since > v_until then
    v_since := v_until - interval '7 days';
  end if;
  if v_until - v_since > interval '90 days' then
    v_since := v_until - interval '90 days';
  end if;

  -- Safely validate client timezone so invalid names never crash the query.
  if p_tz is not null and exists (
    select 1 from pg_timezone_names where name = p_tz
  ) then
    v_tz := p_tz;
  end if;

  with accessible_places as (
    select p.id, p.name
    from public.places p
    where p.circle_id = p_circle_id
      and private.can_access_place(p.id, v_uid)
      and (p_place_id is null or p.id = p_place_id)
  ),
  circle_roster as (
    select
      cm.user_id,
      coalesce(nullif(btrim(pr.display_name), ''), 'Someone') as display_name,
      pr.avatar_url
    from public.circle_members cm
    left join public.profiles pr on pr.id = cm.user_id
    where cm.circle_id = p_circle_id
  ),
  place_ev_raw as (
    select
      pe.id,
      pe.user_id,
      coalesce(nullif(btrim(pr.display_name), ''), 'Someone') as actor_name,
      pr.avatar_url,
      pe.place_id,
      coalesce(nullif(btrim(pe.place_name), ''), p.name, 'a place') as place_name,
      pe.event_type::text as event_kind,
      pe.created_at as occurred_at
    from public.place_events pe
    left join public.profiles pr on pr.id = pe.user_id
    left join public.places p on p.id = pe.place_id
    where pe.circle_id = p_circle_id
      and private.can_access_place(pe.place_id, v_uid)
      and (p_place_id is null or pe.place_id = p_place_id)
      and pe.created_at >= v_since
      and pe.created_at <= v_until
  ),
  place_ev as (
    select * from place_ev_raw
    where p_member_user_id is null or user_id = p_member_user_id
  ),
  -- Include slightly past v_until so an arrival near the end can still pair with its exit.
  place_ev_pair_src as (
    select
      pe.id,
      pe.user_id,
      coalesce(nullif(btrim(pr.display_name), ''), 'Someone') as actor_name,
      pe.place_id,
      coalesce(nullif(btrim(pe.place_name), ''), p.name, 'a place') as place_name,
      pe.event_type::text as event_kind,
      pe.created_at as occurred_at,
      lead(pe.event_type::text) over w as next_kind,
      lead(pe.created_at) over w as next_at
    from public.place_events pe
    left join public.profiles pr on pr.id = pe.user_id
    left join public.places p on p.id = pe.place_id
    where pe.circle_id = p_circle_id
      and private.can_access_place(pe.place_id, v_uid)
      and (p_place_id is null or pe.place_id = p_place_id)
      and pe.created_at >= v_since
      and pe.created_at <= v_until + interval '24 hours'
    window w as (partition by pe.user_id, pe.place_id order by pe.created_at asc, pe.id asc)
  ),
  paired_visits_all as (
    select
      user_id,
      actor_name,
      place_id,
      place_name,
      occurred_at as arrived_at,
      case when next_kind = 'left' then next_at else null end as left_at,
      case
        when next_kind = 'left' then greatest(0, round(extract(epoch from (next_at - occurred_at)) * 1000))::bigint
        else null
      end as dwell_ms
    from place_ev_pair_src
    where event_kind = 'arrived'
      and occurred_at >= v_since
      and occurred_at <= v_until
  ),
  paired_visits as (
    select * from paired_visits_all
    where p_member_user_id is null or user_id = p_member_user_id
  ),
  sos_ev_raw as (
    select
      s.id,
      s.user_id,
      coalesce(nullif(btrim(s.display_name), ''), nullif(btrim(pr.display_name), ''), 'Someone') as actor_name,
      pr.avatar_url,
      case
        when s.place_id is not null and private.can_access_place(s.place_id, v_uid) then s.place_id
        else null
      end as place_id,
      case
        when s.place_id is not null and private.can_access_place(s.place_id, v_uid) then p.name
        else null
      end as place_name,
      s.created_at as occurred_at,
      s.cancelled_at as resolved_at,
      s.lat,
      s.lng,
      (s.cancelled_at is null and s.created_at >= v_sos_cutoff) as is_active
    from public.sos_events s
    left join public.profiles pr on pr.id = s.user_id
    left join public.places p on p.id = s.place_id
    where s.circle_id = p_circle_id
      and (p_place_id is null or s.place_id = p_place_id)
      and s.created_at >= v_since
      and s.created_at <= v_until
  ),
  sos_ev as (
    select * from sos_ev_raw
    where p_member_user_id is null or user_id = p_member_user_id
  ),
  all_filtered as (
    select event_kind, user_id, place_id, occurred_at from place_ev
    union all
    select 'sos'::text as event_kind, user_id, place_id, occurred_at from sos_ev
  ),
  day_series as (
    select generate_series(
      (v_since at time zone v_tz)::date,
      (v_until at time zone v_tz)::date,
      interval '1 day'
    )::date as day_date
  ),
  day_agg as (
    select
      (occurred_at at time zone v_tz)::date as day_date,
      count(*) filter (where event_kind = 'arrived')::int as arrived,
      count(*) filter (where event_kind = 'left')::int as left_cnt,
      count(*) filter (where event_kind = 'sos')::int as sos_cnt,
      count(*) filter (where event_kind = 'arrived' and extract(hour from (occurred_at at time zone v_tz))::int between 5 and 11)::int as morning_in,
      count(*) filter (where event_kind = 'left' and extract(hour from (occurred_at at time zone v_tz))::int between 5 and 11)::int as morning_out,
      count(*) filter (where event_kind = 'arrived' and extract(hour from (occurred_at at time zone v_tz))::int between 12 and 16)::int as afternoon_in,
      count(*) filter (where event_kind = 'left' and extract(hour from (occurred_at at time zone v_tz))::int between 12 and 16)::int as afternoon_out,
      count(*) filter (where event_kind = 'arrived' and extract(hour from (occurred_at at time zone v_tz))::int between 17 and 20)::int as evening_in,
      count(*) filter (where event_kind = 'left' and extract(hour from (occurred_at at time zone v_tz))::int between 17 and 20)::int as evening_out,
      count(*) filter (where event_kind = 'arrived' and (extract(hour from (occurred_at at time zone v_tz))::int >= 21 or extract(hour from (occurred_at at time zone v_tz))::int < 5))::int as night_in,
      count(*) filter (where event_kind = 'left' and (extract(hour from (occurred_at at time zone v_tz))::int >= 21 or extract(hour from (occurred_at at time zone v_tz))::int < 5))::int as night_out
    from all_filtered
    group by 1
  ),
  hour_series as (
    select generate_series(0, 23) as h
  ),
  hour_agg as (
    select
      extract(hour from (occurred_at at time zone v_tz))::int as h,
      count(*) filter (where event_kind = 'arrived')::int as arrived,
      count(*) filter (where event_kind = 'left')::int as left_cnt
    from place_ev
    group by 1
  ),
  place_ev_member_scoped as (
    select * from place_ev_raw
    where p_member_user_id is null or user_id = p_member_user_id
  ),
  place_stats as (
    select
      ap.id as place_id,
      ap.name as place_name,
      coalesce(ev.arrivals, 0) as arrivals,
      coalesce(ev.departures, 0) as departures,
      coalesce(sv.sos_cnt, 0) as sos,
      coalesce(vs.completed_visits, 0) as completed_visits,
      coalesce(vs.open_visits, 0) as open_visits,
      coalesce(vs.total_dwell_ms, 0) as total_dwell_ms,
      vs.avg_dwell_ms,
      vs.longest_dwell_ms,
      coalesce(ev.unique_members, 0) as unique_members,
      greatest(ev.last_at, sv.last_at) as last_at
    from accessible_places ap
    left join (
      select
        place_id,
        count(*) filter (where event_kind = 'arrived')::int as arrivals,
        count(*) filter (where event_kind = 'left')::int as departures,
        count(distinct user_id)::int as unique_members,
        max(occurred_at) as last_at
      from place_ev_member_scoped
      group by place_id
    ) ev on ev.place_id = ap.id
    left join (
      select
        place_id,
        count(*)::int as sos_cnt,
        max(occurred_at) as last_at
      from sos_ev
      where place_id is not null
      group by place_id
    ) sv on sv.place_id = ap.id
    left join (
      select
        place_id,
        count(*) filter (where dwell_ms is not null)::int as completed_visits,
        count(*) filter (where dwell_ms is null)::int as open_visits,
        coalesce(sum(dwell_ms) filter (where dwell_ms is not null), 0)::bigint as total_dwell_ms,
        round(avg(dwell_ms) filter (where dwell_ms is not null))::bigint as avg_dwell_ms,
        max(dwell_ms) filter (where dwell_ms is not null)::bigint as longest_dwell_ms
      from paired_visits
      group by place_id
    ) vs on vs.place_id = ap.id
  ),
  member_top_place as (
    select distinct on (user_id)
      user_id,
      place_name as top_place_name
    from (
      select user_id, place_name, count(*)::int as cnt
      from place_ev_raw
      where event_kind = 'arrived' and place_id is not null
      group by user_id, place_name
    ) t
    order by user_id, cnt desc, place_name asc
  ),
  member_stats as (
    select
      cr.user_id,
      cr.display_name as actor_name,
      cr.avatar_url,
      coalesce(ev.arrivals, 0) as arrivals,
      coalesce(ev.departures, 0) as departures,
      coalesce(sv.sos_cnt, 0) as sos,
      coalesce(ev.distinct_places, 0) as distinct_places,
      mtp.top_place_name as most_visited_place_name,
      greatest(ev.last_at, sv.last_at) as last_at,
      coalesce(vs.visit_count, 0) as visit_count,
      coalesce(vs.completed_count, 0) as completed_count,
      coalesce(vs.total_dwell_ms, 0) as total_dwell_ms
    from circle_roster cr
    left join (
      select
        user_id,
        count(*) filter (where event_kind = 'arrived')::int as arrivals,
        count(*) filter (where event_kind = 'left')::int as departures,
        count(distinct place_id)::int as distinct_places,
        max(occurred_at) as last_at
      from place_ev_raw
      group by user_id
    ) ev on ev.user_id = cr.user_id
    left join (
      select
        user_id,
        count(*)::int as sos_cnt,
        max(occurred_at) as last_at
      from sos_ev_raw
      group by user_id
    ) sv on sv.user_id = cr.user_id
    left join (
      select
        user_id,
        count(*)::int as visit_count,
        count(*) filter (where dwell_ms is not null)::int as completed_count,
        coalesce(sum(dwell_ms) filter (where dwell_ms is not null), 0)::bigint as total_dwell_ms
      from paired_visits_all
      group by user_id
    ) vs on vs.user_id = cr.user_id
    left join member_top_place mtp on mtp.user_id = cr.user_id
  ),
  active_sos_list as (
    select
      'sos:' || s.id::text as event_key,
      s.id::text as source_event_id,
      s.user_id,
      coalesce(nullif(btrim(s.display_name), ''), nullif(btrim(pr.display_name), ''), 'Someone') as actor_name,
      case
        when s.place_id is not null and private.can_access_place(s.place_id, v_uid) then s.place_id
        else null
      end as place_id,
      case
        when s.place_id is not null and private.can_access_place(s.place_id, v_uid) then p.name
        else null
      end as place_name,
      s.created_at as occurred_at,
      s.lat,
      s.lng
    from public.sos_events s
    left join public.profiles pr on pr.id = s.user_id
    left join public.places p on p.id = s.place_id
    where s.circle_id = p_circle_id
      and (p_place_id is null or s.place_id = p_place_id)
      and (p_member_user_id is null or s.user_id = p_member_user_id)
      and s.cancelled_at is null
      and s.created_at >= v_sos_cutoff
    order by s.created_at desc
    limit 10
  ),
  last_event as (
    select actor_name, event_kind, place_name, occurred_at
    from (
      select actor_name, event_kind, place_name, occurred_at
      from place_ev
      union all
      select actor_name, 'sos'::text as event_kind, place_name, occurred_at
      from sos_ev
    ) x
    order by occurred_at desc
    limit 1
  )
  select jsonb_build_object(
    'rangeStart', v_since,
    'rangeEnd', v_until,
    'totalEvents', (select count(*)::int from all_filtered),
    'totalVisits', (select count(*)::int from paired_visits),
    'totalMembers', (select count(*)::int from circle_roster),
    'kpis', jsonb_build_object(
      'arrivals', (select count(*)::int from place_ev where event_kind = 'arrived'),
      'departures', (select count(*)::int from place_ev where event_kind = 'left'),
      'sos', (select count(*)::int from sos_ev),
      'activeSos', (select count(*)::int from sos_ev where is_active),
      'distinctMembers', (select count(distinct user_id)::int from all_filtered),
      'distinctPlaces', (select count(distinct place_id)::int from all_filtered where place_id is not null),
      'completedVisits', (select count(*)::int from paired_visits where dwell_ms is not null),
      'avgSosResolutionMs', (
        select round(avg(greatest(0, extract(epoch from (resolved_at - occurred_at)) * 1000)))::bigint
        from sos_ev
        where resolved_at is not null
      )
    ),
    'perDay', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'dayKey', to_char(ds.day_date, 'YYYY-MM-DD'),
          'arrived', coalesce(da.arrived, 0),
          'left', coalesce(da.left_cnt, 0),
          'sos', coalesce(da.sos_cnt, 0),
          'total', coalesce(da.arrived, 0) + coalesce(da.left_cnt, 0) + coalesce(da.sos_cnt, 0),
          'dayParts', jsonb_build_object(
            'morningIn', coalesce(da.morning_in, 0),
            'morningOut', coalesce(da.morning_out, 0),
            'afternoonIn', coalesce(da.afternoon_in, 0),
            'afternoonOut', coalesce(da.afternoon_out, 0),
            'eveningIn', coalesce(da.evening_in, 0),
            'eveningOut', coalesce(da.evening_out, 0),
            'nightIn', coalesce(da.night_in, 0),
            'nightOut', coalesce(da.night_out, 0)
          )
        )
        order by ds.day_date asc
      )
      from day_series ds
      left join day_agg da on da.day_date = ds.day_date
    ), '[]'::jsonb),
    'hourArrivals', coalesce((
      select jsonb_agg(coalesce(ha.arrived, 0) order by hs.h asc)
      from hour_series hs
      left join hour_agg ha on ha.h = hs.h
    ), '[]'::jsonb),
    'hourDepartures', coalesce((
      select jsonb_agg(coalesce(ha.left_cnt, 0) order by hs.h asc)
      from hour_series hs
      left join hour_agg ha on ha.h = hs.h
    ), '[]'::jsonb),
    'perPlace', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'placeId', ps.place_id,
          'placeName', ps.place_name,
          'arrivals', ps.arrivals,
          'departures', ps.departures,
          'sos', ps.sos,
          'completedVisits', ps.completed_visits,
          'openVisits', ps.open_visits,
          'totalDwellMs', ps.total_dwell_ms,
          'avgDwellMs', ps.avg_dwell_ms,
          'longestDwellMs', ps.longest_dwell_ms,
          'uniqueMembers', ps.unique_members,
          'lastAt', ps.last_at
        )
        order by (ps.arrivals + ps.departures + ps.sos) desc, ps.place_name asc
      )
      from place_stats ps
    ), '[]'::jsonb),
    'perMember', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'userId', ms.user_id,
          'actorName', ms.actor_name,
          'avatarUrl', ms.avatar_url,
          'arrivals', ms.arrivals,
          'departures', ms.departures,
          'sos', ms.sos,
          'distinctPlaces', ms.distinct_places,
          'mostVisitedPlaceName', ms.most_visited_place_name,
          'lastAt', ms.last_at,
          'visitCount', ms.visit_count,
          'completedCount', ms.completed_count,
          'totalDwellMs', ms.total_dwell_ms
        )
        order by (ms.arrivals + ms.departures + ms.sos) desc, ms.actor_name asc
      )
      from member_stats ms
      where (ms.arrivals + ms.departures + ms.sos) > 0
    ), '[]'::jsonb),
    'recentVisits', coalesce((
      select jsonb_agg(v order by (v ->> 'arrivedAt') desc)
      from (
        select jsonb_build_object(
          'userId', pv.user_id,
          'actorName', pv.actor_name,
          'placeId', pv.place_id,
          'placeName', pv.place_name,
          'arrivedAt', pv.arrived_at,
          'leftAt', pv.left_at,
          'dwellMs', pv.dwell_ms
        ) as v
        from paired_visits pv
        order by pv.arrived_at desc
        limit 12
      ) sub
    ), '[]'::jsonb),
    'activeSos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'eventKey', a.event_key,
          'sourceEventId', a.source_event_id,
          'userId', a.user_id,
          'actorName', a.actor_name,
          'placeId', a.place_id,
          'placeName', a.place_name,
          'occurredAt', a.occurred_at,
          'lat', a.lat,
          'lng', a.lng
        )
        order by a.occurred_at desc
      )
      from active_sos_list a
    ), '[]'::jsonb),
    'lastEvent', (
      select jsonb_build_object(
        'actorName', le.actor_name,
        'eventKind', le.event_kind,
        'placeName', le.place_name,
        'occurredAt', le.occurred_at
      )
      from last_event le
    )
  ) into v_result;

  return v_result;
end $$;

revoke all on function public.get_circle_insights_summary(uuid, uuid, timestamptz, timestamptz, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_circle_insights_summary(uuid, uuid, timestamptz, timestamptz, uuid, text)
  to authenticated;
