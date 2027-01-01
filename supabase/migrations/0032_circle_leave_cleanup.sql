-- SafeCordon migration 0032: Clean up notifications on circle leave/removal
-- Run in Supabase Dashboard -> SQL Editor after 0031_bgeo_shadow_and_ingest.sql.
-- Safe to re-run (idempotent policy drops, CREATE OR REPLACE, safe DELETE).
--
-- What this does:
-- 1. Updates remove_circle_member and leave_circle to delete the departing
--    user's user_notifications rows for that circle (keeping all existing
--    admin checks, auto-promotion, place_states cleanup, and empty-circle
--    cascade delete intact).
-- 2. Scopes user_notifications SELECT RLS, get_my_notifications,
--    get_unread_notification_count, and mark_notifications_read to circles the
--    user currently belongs to (circle_id is null rows stay visible).
-- 3. Cleans up any legacy orphaned user_notifications rows where the user is
--    no longer a member of the referenced circle.

-- ---------------------------------------------------------------------------
-- 1. remove_circle_member: delete removed user's notifications for this circle
-- ---------------------------------------------------------------------------
create or replace function public.remove_circle_member(
  p_circle_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_circle public.circles;
  v_target_role text;
  v_admin_count integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_circle
  from public.circles
  where id = p_circle_id
  for update;

  if not found then
    raise exception 'Circle not found' using errcode = 'P0002';
  end if;

  if not public._require_circle_admin(p_circle_id) then
    raise exception 'Only a circle admin can remove members' using errcode = '42501';
  end if;

  if p_user_id = v_uid then
    raise exception 'Use leave_circle to leave the circle yourself' using errcode = '22023';
  end if;

  select role into v_target_role
  from public.circle_members
  where circle_id = p_circle_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Member not found in circle' using errcode = 'P0002';
  end if;

  if v_target_role = 'admin' then
    select count(*) into v_admin_count
    from public.circle_members
    where circle_id = p_circle_id
      and role = 'admin';

    if v_admin_count <= 1 then
      raise exception 'Cannot remove the last admin' using errcode = '22023';
    end if;
  end if;

  delete from public.place_states ps
  using public.places pl
  where ps.place_id = pl.id
    and pl.circle_id = p_circle_id
    and ps.user_id = p_user_id;

  delete from public.user_notifications
  where circle_id = p_circle_id
    and user_id = p_user_id;

  delete from public.circle_members
  where circle_id = p_circle_id
    and user_id = p_user_id;
end $$;

-- ---------------------------------------------------------------------------
-- 2. leave_circle: delete leaving user's notifications for this circle
-- ---------------------------------------------------------------------------
create or replace function public.leave_circle(p_circle_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_circle public.circles;
  v_my_role text;
  v_other_admins integer;
  v_successor uuid;
  v_has_members boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_circle
  from public.circles
  where id = p_circle_id
  for update;

  if not found then
    raise exception 'Circle not found' using errcode = 'P0002';
  end if;

  select role into v_my_role
  from public.circle_members
  where circle_id = p_circle_id
    and user_id = v_uid
  for update;

  if not found then
    raise exception 'You are not a member of this circle' using errcode = 'P0002';
  end if;

  if v_my_role = 'admin' then
    select count(*) into v_other_admins
    from public.circle_members
    where circle_id = p_circle_id
      and user_id <> v_uid
      and role = 'admin';

    if v_other_admins = 0 then
      select user_id into v_successor
      from public.circle_members
      where circle_id = p_circle_id
        and user_id <> v_uid
      order by joined_at asc, user_id asc
      limit 1
      for update;

      if v_successor is not null then
        update public.circle_members
        set role = 'admin'
        where circle_id = p_circle_id
          and user_id = v_successor;
      end if;
    end if;
  end if;

  delete from public.place_states ps
  using public.places pl
  where ps.place_id = pl.id
    and pl.circle_id = p_circle_id
    and ps.user_id = v_uid;

  delete from public.user_notifications
  where circle_id = p_circle_id
    and user_id = v_uid;

  delete from public.circle_members
  where circle_id = p_circle_id
    and user_id = v_uid;

  select exists (
    select 1 from public.circle_members
    where circle_id = p_circle_id
  ) into v_has_members;

  if not v_has_members then
    -- Cascades circle_invites, places, place_events, place_states, and
    -- remaining circle-scoped notifications cleanly.
    delete from public.circles where id = p_circle_id;
  end if;
end $$;

grant execute on function public.remove_circle_member(uuid, uuid) to authenticated;
grant execute on function public.leave_circle(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Scope user_notifications SELECT RLS & RPCs to current circle membership
-- ---------------------------------------------------------------------------
drop policy if exists "Users read own notifications" on public.user_notifications;
create policy "Users read own notifications"
  on public.user_notifications for select
  to authenticated
  using (
    user_id = auth.uid()
    and (
      circle_id is null
      or exists (
        select 1
        from public.circle_members cm
        where cm.circle_id = user_notifications.circle_id
          and cm.user_id = auth.uid()
      )
    )
  );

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
  select un.*
  from public.user_notifications un
  where un.user_id = v_uid
    and (
      un.circle_id is null
      or exists (
        select 1
        from public.circle_members cm
        where cm.circle_id = un.circle_id
          and cm.user_id = v_uid
      )
    )
    and (v_category is null or un.category = v_category)
    and (not v_unread_only or un.read_at is null)
    and (
      p_before_created_at is null
      or un.created_at < p_before_created_at
      or (un.created_at = p_before_created_at and p_before_id is not null and un.id < p_before_id)
    )
  order by un.created_at desc, un.id desc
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
  from public.user_notifications un
  where un.user_id = v_uid
    and un.read_at is null
    and (
      un.circle_id is null
      or exists (
        select 1
        from public.circle_members cm
        where cm.circle_id = un.circle_id
          and cm.user_id = v_uid
      )
    );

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
    update public.user_notifications un
    set read_at = now()
    where un.user_id = v_uid
      and un.read_at is null
      and (
        un.circle_id is null
        or exists (
          select 1
          from public.circle_members cm
          where cm.circle_id = un.circle_id
            and cm.user_id = v_uid
        )
      );
  elsif array_length(p_ids, 1) > 0 then
    update public.user_notifications un
    set read_at = now()
    where un.user_id = v_uid
      and un.read_at is null
      and un.id = any(p_ids)
      and (
        un.circle_id is null
        or exists (
          select 1
          from public.circle_members cm
          where cm.circle_id = un.circle_id
            and cm.user_id = v_uid
        )
      );
  end if;

  select count(*)::integer into v_remaining
  from public.user_notifications un
  where un.user_id = v_uid
    and un.read_at is null
    and (
      un.circle_id is null
      or exists (
        select 1
        from public.circle_members cm
        where cm.circle_id = un.circle_id
          and cm.user_id = v_uid
      )
    );

  return coalesce(v_remaining, 0);
end $$;

grant execute on function public.get_my_notifications(integer, timestamptz, uuid, text, boolean) to authenticated;
grant execute on function public.get_unread_notification_count() to authenticated;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. One-time cleanup of legacy orphaned circle notifications
-- ---------------------------------------------------------------------------
delete from public.user_notifications un
where un.circle_id is not null
  and not exists (
    select 1
    from public.circle_members cm
    where cm.circle_id = un.circle_id
      and cm.user_id = un.user_id
  );
