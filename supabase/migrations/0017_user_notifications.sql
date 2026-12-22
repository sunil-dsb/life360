-- SafeCordon migration 0017: Extensible user notifications inbox
-- Run in Supabase Dashboard -> SQL Editor after 0016_history_day_rpc.sql. Safe to re-run.
--
-- What this does:
-- 1. Creates public.user_notifications with flexible kind/category/payload columns,
--    self-only RLS, deduplication key, keyset index, and unread partial index.
-- 2. Adds single-roundtrip RPCs: get_my_notifications, get_unread_notification_count,
--    mark_notifications_read, and delete_user_notification.
-- 3. Adds user_notifications to supabase_realtime for live badge updates.
-- 4. Schedules daily 30-day retention cleanup (matching history/push retention).

-- ---------------------------------------------------------------------------
-- 1. Notifications inbox table + RLS
-- ---------------------------------------------------------------------------
create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  circle_id uuid references public.circles (id) on delete cascade,
  kind text not null,
  category text not null default 'general',
  title text not null,
  body text not null,
  actor_user_id uuid,
  actor_name text,
  event_ref text,
  action_url text,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists user_notifications_user_created_idx
  on public.user_notifications (user_id, created_at desc, id desc);

create index if not exists user_notifications_unread_idx
  on public.user_notifications (user_id)
  where read_at is null;

create unique index if not exists user_notifications_user_dedupe_uidx
  on public.user_notifications (user_id, dedupe_key)
  where dedupe_key is not null;

alter table public.user_notifications enable row level security;

drop policy if exists "Users read own notifications" on public.user_notifications;
create policy "Users read own notifications"
  on public.user_notifications for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users update own notifications" on public.user_notifications;
create policy "Users update own notifications"
  on public.user_notifications for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users delete own notifications" on public.user_notifications;
create policy "Users delete own notifications"
  on public.user_notifications for delete
  to authenticated
  using (user_id = auth.uid());

-- Best-effort Realtime publication for live badge sync.
do $$
begin
  alter publication supabase_realtime add table public.user_notifications;
exception when duplicate_object then
  null;
when others then
  raise notice 'user_notifications realtime publication skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 2. RPCs for listing, unread badge count, mark-read, and clear
-- ---------------------------------------------------------------------------
create or replace function public.get_my_notifications(
  p_limit integer default 40,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_category text default null,
  p_unread_only boolean default false
)
returns setof public.user_notifications
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 40), 100));
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_unread_only boolean := coalesce(p_unread_only, false);
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  return query
  select *
  from public.user_notifications
  where user_id = v_uid
    and (v_category is null or category = v_category)
    and (not v_unread_only or read_at is null)
    and (
      p_before_created_at is null
      or created_at < p_before_created_at
      or (created_at = p_before_created_at and p_before_id is not null and id < p_before_id)
    )
  order by created_at desc, id desc
  limit v_limit;
end $$;

create or replace function public.get_unread_notification_count()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select count(*)::integer into v_count
  from public.user_notifications
  where user_id = v_uid
    and read_at is null;

  return coalesce(v_count, 0);
end $$;

create or replace function public.mark_notifications_read(
  p_ids uuid[] default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_remaining integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_ids is null then
    update public.user_notifications
    set read_at = now()
    where user_id = v_uid
      and read_at is null;
  elsif array_length(p_ids, 1) > 0 then
    update public.user_notifications
    set read_at = now()
    where user_id = v_uid
      and read_at is null
      and id = any(p_ids);
  end if;

  select count(*)::integer into v_remaining
  from public.user_notifications
  where user_id = v_uid
    and read_at is null;

  return coalesce(v_remaining, 0);
end $$;

create or replace function public.delete_user_notification(
  p_id uuid
)
returns boolean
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

  delete from public.user_notifications
  where id = p_id
    and user_id = v_uid;

  return found;
end $$;

grant execute on function public.get_my_notifications(integer, timestamptz, uuid, text, boolean) to authenticated;
grant execute on function public.get_unread_notification_count() to authenticated;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
grant execute on function public.delete_user_notification(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. 30-day retention cleanup
-- ---------------------------------------------------------------------------
create or replace function public.prune_user_notifications(p_days integer default 30)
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
    delete from public.user_notifications
    where id in (
      select id from public.user_notifications
      where created_at < now() - (p_days || ' days')::interval
      order by created_at
      limit 5000
    );
    get diagnostics v_deleted = row_count;
    v_total := v_total + v_deleted;
    exit when v_deleted = 0;
  end loop;
  return v_total;
end $$;

revoke all on function public.prune_user_notifications(integer) from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'safecordon-notifications-retention',
      '15 3 * * *',
      $cron$select public.prune_user_notifications(30);$cron$
    );
  end if;
exception when others then
  raise notice 'user_notifications cron schedule skipped: %', sqlerrm;
end $do$;
