-- SafeCordon migration 0005: Circle settings API (rename, icon, role, remove, leave, delete)
-- Run in Supabase Dashboard -> SQL Editor after 0001-0004. Safe to re-run.
--
-- What this does:
-- 1. Adds circles.icon with a fixed preset CHECK constraint (default 'people').
-- 2. Adds indexes on circle_members for fast membership, role, and join-order lookups.
-- 3. Adds fast single-roundtrip RPCs reusing 0004's _require_circle_member / _require_circle_admin:
--      - get_my_circles()
--      - update_circle_settings(p_circle_id, p_name, p_icon)
--      - rename_circle(p_circle_id, p_name)
--      - update_circle_icon(p_circle_id, p_icon)
--      - delete_circle(p_circle_id)
-- 4. Codifies and hardens existing member-management RPCs (preserving void return types):
--      - set_circle_member_role(p_circle_id, p_user_id, p_role)
--      - remove_circle_member(p_circle_id, p_user_id)
--      - leave_circle(p_circle_id)
--    Note: remove_circle_member intentionally leaves circle_invites untouched.

-- ---------------------------------------------------------------------------
-- 1. circles.icon column + preset constraint
-- ---------------------------------------------------------------------------
alter table public.circles
  add column if not exists icon text;

update public.circles
set icon = 'people'
where icon is null
   or btrim(icon) not in (
     'people', 'home', 'heart', 'briefcase', 'school',
     'car', 'airplane', 'shield-checkmark', 'fitness', 'star'
   );

alter table public.circles
  alter column icon set default 'people',
  alter column icon set not null;

alter table public.circles
  drop constraint if exists circles_icon_check;

alter table public.circles
  add constraint circles_icon_check
  check (icon in (
    'people', 'home', 'heart', 'briefcase', 'school',
    'car', 'airplane', 'shield-checkmark', 'fitness', 'star'
  ));

-- ---------------------------------------------------------------------------
-- 2. Performance indexes for fast circle reads & role/successor checks
-- ---------------------------------------------------------------------------
create index if not exists circle_members_user_joined_idx
  on public.circle_members (user_id, joined_at asc);

create index if not exists circle_members_circle_joined_idx
  on public.circle_members (circle_id, joined_at asc);

create index if not exists circle_members_circle_role_idx
  on public.circle_members (circle_id, role);

-- ---------------------------------------------------------------------------
-- 3. Fast single-roundtrip circle summary list
-- ---------------------------------------------------------------------------
drop function if exists public.get_my_circles();

create function public.get_my_circles()
returns table (
  id uuid,
  name text,
  invite_code text,
  icon text,
  role text,
  member_count bigint,
  joined_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    c.name::text,
    c.invite_code::text,
    c.icon::text,
    cm.role::text,
    (
      select count(*)
      from public.circle_members cm_all
      where cm_all.circle_id = c.id
    ) as member_count,
    cm.joined_at
  from public.circle_members cm
  join public.circles c on c.id = cm.circle_id
  where cm.user_id = auth.uid()
  order by cm.joined_at asc, c.created_at asc;
$$;

-- ---------------------------------------------------------------------------
-- 4. Update circle settings (rename + icon), admin only, returns updated row
-- ---------------------------------------------------------------------------
create or replace function public.update_circle_settings(
  p_circle_id uuid,
  p_name text default null,
  p_icon text default null
)
returns public.circles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle public.circles;
  v_name text;
  v_icon text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_name is null and p_icon is null then
    raise exception 'Provide a circle name or icon to update' using errcode = '22023';
  end if;

  select * into v_circle
  from public.circles
  where id = p_circle_id
  for update;

  if not found then
    raise exception 'Circle not found' using errcode = 'P0002';
  end if;

  if not public._require_circle_admin(p_circle_id) then
    raise exception 'Only a circle admin can update circle settings' using errcode = '42501';
  end if;

  if p_name is not null then
    v_name := btrim(p_name);
    if char_length(v_name) < 1 or char_length(v_name) > 50 then
      raise exception 'Circle name must be between 1 and 50 characters' using errcode = '22023';
    end if;
  end if;

  if p_icon is not null then
    v_icon := lower(btrim(p_icon));
    if v_icon not in (
      'people', 'home', 'heart', 'briefcase', 'school',
      'car', 'airplane', 'shield-checkmark', 'fitness', 'star'
    ) then
      raise exception 'Invalid circle icon preset' using errcode = '22023';
    end if;
  end if;

  update public.circles
  set
    name = coalesce(v_name, name),
    icon = coalesce(v_icon, icon)
  where id = p_circle_id
  returning * into v_circle;

  return v_circle;
end $$;

create or replace function public.rename_circle(
  p_circle_id uuid,
  p_name text
)
returns public.circles
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.update_circle_settings(p_circle_id, coalesce(p_name, ''), null);
end $$;

create or replace function public.update_circle_icon(
  p_circle_id uuid,
  p_icon text
)
returns public.circles
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.update_circle_settings(p_circle_id, null, coalesce(p_icon, ''));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Member role & removal (admin only, concurrency-safe)
-- ---------------------------------------------------------------------------
create or replace function public.set_circle_member_role(
  p_circle_id uuid,
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle public.circles;
  v_role text;
  v_target_role text;
  v_admin_count integer;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_role := lower(btrim(coalesce(p_role, '')));
  if v_role not in ('admin', 'member') then
    raise exception 'Role must be admin or member' using errcode = '22023';
  end if;

  select * into v_circle
  from public.circles
  where id = p_circle_id
  for update;

  if not found then
    raise exception 'Circle not found' using errcode = 'P0002';
  end if;

  if not public._require_circle_admin(p_circle_id) then
    raise exception 'Only a circle admin can change member roles' using errcode = '42501';
  end if;

  select role into v_target_role
  from public.circle_members
  where circle_id = p_circle_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Member not found in circle' using errcode = 'P0002';
  end if;

  if v_target_role = v_role then
    return;
  end if;

  if v_target_role = 'admin' and v_role = 'member' then
    select count(*) into v_admin_count
    from public.circle_members
    where circle_id = p_circle_id
      and role = 'admin';

    if v_admin_count <= 1 then
      raise exception 'Cannot demote the last admin' using errcode = '22023';
    end if;
  end if;

  update public.circle_members
  set role = v_role
  where circle_id = p_circle_id
    and user_id = p_user_id;
end $$;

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

  delete from public.circle_members
  where circle_id = p_circle_id
    and user_id = p_user_id;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Leave circle (auto-promotes earliest member if last admin; deletes empty circle)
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

  delete from public.circle_members
  where circle_id = p_circle_id
    and user_id = v_uid;

  select exists (
    select 1 from public.circle_members
    where circle_id = p_circle_id
  ) into v_has_members;

  if not v_has_members then
    -- Cascades circle_invites, places, place_events, and place_states cleanly.
    delete from public.circles where id = p_circle_id;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Delete circle (admin only; child FKs all cascade cleanly)
-- ---------------------------------------------------------------------------
create or replace function public.delete_circle(p_circle_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle public.circles;
begin
  if auth.uid() is null then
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
    raise exception 'Only a circle admin can delete this circle' using errcode = '42501';
  end if;

  delete from public.circles where id = p_circle_id;
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.get_my_circles() to authenticated;
grant execute on function public.update_circle_settings(uuid, text, text) to authenticated;
grant execute on function public.rename_circle(uuid, text) to authenticated;
grant execute on function public.update_circle_icon(uuid, text) to authenticated;
grant execute on function public.set_circle_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_circle_member(uuid, uuid) to authenticated;
grant execute on function public.leave_circle(uuid) to authenticated;
grant execute on function public.delete_circle(uuid) to authenticated;
