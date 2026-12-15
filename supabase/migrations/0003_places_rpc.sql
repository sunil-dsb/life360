-- SafeCordon migration 0003: place edit/delete RPCs with permission checks
-- Run in Supabase Dashboard -> SQL Editor after 0001-0002. Safe to re-run.
--
-- Rule: only the place creator or a circle admin may edit/delete a place.
-- Regular members keep view-only access (existing SELECT policies unchanged).

create or replace function public.update_place(
  p_place_id uuid,
  p_name text,
  p_lat double precision,
  p_lng double precision,
  p_radius_meters integer
)
returns public.places
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_place public.places%rowtype;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_place from public.places where id = p_place_id;
  if not found then
    raise exception 'Place not found' using errcode = 'P0002';
  end if;

  if v_place.created_by is distinct from v_uid
     and not exists (
       select 1 from public.circle_members cm
       where cm.circle_id = v_place.circle_id
         and cm.user_id = v_uid
         and cm.role = 'admin'
     ) then
    raise exception 'Only the creator or a circle admin can edit this place'
      using errcode = '42501';
  end if;

  update public.places
  set name = left(trim(p_name), 60),
      lat = p_lat,
      lng = p_lng,
      radius_meters = greatest(50, least(coalesce(p_radius_meters, 150), 2000))
  where id = p_place_id
  returning * into v_place;

  return v_place;
end $$;

create or replace function public.delete_place(p_place_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_place public.places%rowtype;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_place from public.places where id = p_place_id;
  if not found then
    return;
  end if;

  if v_place.created_by is distinct from v_uid
     and not exists (
       select 1 from public.circle_members cm
       where cm.circle_id = v_place.circle_id
         and cm.user_id = v_uid
         and cm.role = 'admin'
     ) then
    raise exception 'Only the creator or a circle admin can delete this place'
      using errcode = '42501';
  end if;

  delete from public.places where id = p_place_id;
end $$;

grant execute on function public.update_place(uuid, text, double precision, double precision, integer) to authenticated;
grant execute on function public.delete_place(uuid) to authenticated;
