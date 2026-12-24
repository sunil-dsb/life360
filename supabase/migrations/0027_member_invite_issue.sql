-- SafeCordon migration 0027: members can share active invites; admins manage them.
--
-- Product rule:
--   * Any circle member can view and share the currently active invite
--     (QR code, link, and manual code).
--   * Only a circle admin can create a new invite when none is active,
--     regenerate/rotate an invite, or revoke an invite.
--
-- Enforcement is server-side:
--   * get_circle_invite        -> any circle member
--   * get_or_create_circle_invite -> admin only (reuses active invite, mints
--     a fresh 7-day one only when none is active)
--   * create_circle_invite     -> admin only (defined in 0004)
--   * revoke_circle_invite     -> admin only (defined in 0004)
--
-- Run in Supabase Dashboard -> SQL Editor after migrations 0001-0026.
-- (Safe to re-run: all functions use create or replace.)

-- ---------------------------------------------------------------------------
-- 1. Member-callable invite lookup (latest invite, active or not)
-- ---------------------------------------------------------------------------
-- The row may be revoked/expired -- the client derives the display status and
-- only exposes invite actions when the invite is active.
create or replace function public.get_circle_invite(p_circle_id uuid)
returns setof public.circle_invites
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public._require_circle_member(p_circle_id) then
    raise exception 'Not a circle member' using errcode = '42501';
  end if;
  return query
    select * from public.circle_invites
    where circle_id = p_circle_id
    order by created_at desc
    limit 1;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Admin-only get-or-create
-- ---------------------------------------------------------------------------
-- get_or_create_circle_invite:
--   * admin only;
--   * returns the current active (non-revoked, unexpired) invite unchanged;
--   * only mints a fresh 7-day invite when none is active;
--   * serialized per circle with an advisory lock so concurrent calls never
--     revoke a freshly minted active invite.
create or replace function public.get_or_create_circle_invite(p_circle_id uuid)
returns setof public.circle_invites
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.circle_invites;
  v_code text;
  v_token text;
  i integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public._require_circle_admin(p_circle_id) then
    raise exception 'Only a circle admin can create invites' using errcode = '42501';
  end if;

  -- Serialize invite issuance per circle so two admin taps at the same moment
  -- can never revoke a freshly minted active invite.
  perform pg_advisory_xact_lock(hashtextextended(p_circle_id::text, 0));

  -- Fast path: reuse the working invite. Opening an invite sheet must never
  -- rotate a link/code someone already shared.
  select * into v_row
  from public.circle_invites
  where circle_id = p_circle_id
    and revoked_at is null
    and expires_at > now()
  order by created_at desc
  limit 1;
  if found then
    return next v_row;
    return;
  end if;

  -- No active invite: clear any expired non-revoked rows so the partial
  -- unique index (one non-revoked invite per circle) allows a fresh one.
  update public.circle_invites
  set revoked_at = now()
  where circle_id = p_circle_id
    and revoked_at is null;

  for i in 1..5 loop
    v_code := public._gen_invite_code();
    v_token := encode(gen_random_bytes(32), 'hex');
    begin
      insert into public.circle_invites (circle_id, code, token, created_by, expires_at)
      values (p_circle_id, v_code, v_token, v_uid, now() + interval '7 days')
      returning * into v_row;
      exit;
    exception when unique_violation then
      -- Another call created an active invite concurrently: return theirs.
      select * into v_row
      from public.circle_invites
      where circle_id = p_circle_id
        and revoked_at is null
        and expires_at > now()
      order by created_at desc
      limit 1;
      if found then
        return next v_row;
        return;
      end if;

      -- Otherwise the collision was on code/token; try another pair.
      v_row := null;
    end;
  end loop;

  if v_row is null then
    raise exception 'Could not create invite, try again';
  end if;

  update public.circles set invite_code = v_code where id = p_circle_id;
  return next v_row;
  return;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Grants
-- ---------------------------------------------------------------------------
revoke all on function public.get_circle_invite(uuid) from public;
grant execute on function public.get_circle_invite(uuid) to authenticated;

revoke all on function public.get_or_create_circle_invite(uuid) from public;
grant execute on function public.get_or_create_circle_invite(uuid) to authenticated;
