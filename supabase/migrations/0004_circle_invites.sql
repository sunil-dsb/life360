-- SafeCordon migration 0004: revocable 7-day circle invites (code + link + QR)
-- Run in Supabase Dashboard -> SQL Editor after 0001-0003. Safe to re-run.
--
-- What this does:
-- 1. Creates public.circle_invites (one active invite per circle; the short code,
--    the link token, and the QR all point at the same row, so revoking kills all three).
-- 2. Backfills one invite per existing circle seeded with its legacy circles.invite_code
--    and a fresh 7-day expiry, so codes already shared keep working until they expire
--    or an admin regenerates.
-- 3. Auto-creates an invite for every newly created circle (trigger).
-- 4. RPCs: get_circle_invite / create_circle_invite / revoke_circle_invite (members/admins),
--    preview_circle_invite (anon-safe: circle name + validity only, for the landing page),
--    join_circle_by_invite_token, and a redefined join_circle_by_invite_code that only
--    accepts active (non-revoked, unexpired) invite codes.
--
-- After running, deploy the public landing page (see supabase/functions/invite):
--   supabase functions deploy invite --no-verify-jwt
--
-- Verify (optional):
--   select c.name, i.code, i.expires_at, i.revoked_at
--   from public.circles c left join public.circle_invites i on i.circle_id = c.id
--   order by c.created_at;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. circle_invites
-- ---------------------------------------------------------------------------
create table if not exists public.circle_invites (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles (id) on delete cascade,
  code text not null unique,
  token text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists circle_invites_circle_created_idx
  on public.circle_invites (circle_id, created_at desc);

-- RLS on, no policies: all access goes through the security-definer RPCs below.
alter table public.circle_invites enable row level security;
revoke all on public.circle_invites from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Backfill: one 7-day invite per existing circle, seeded with its legacy code
-- ---------------------------------------------------------------------------
insert into public.circle_invites (circle_id, code, token, created_by, expires_at)
select
  c.id,
  c.invite_code,
  encode(gen_random_bytes(32), 'hex'),
  c.created_by,
  now() + interval '7 days'
from public.circles c
where c.invite_code is not null
  and not exists (
    select 1 from public.circle_invites i where i.circle_id = c.id
  )
on conflict do nothing;

-- At most one non-revoked invite per circle (the security-definer RPC revokes
-- the previous invite before inserting a new one, so this never blocks it).
create unique index if not exists circle_invites_one_active_uidx
  on public.circle_invites (circle_id)
  where revoked_at is null;

-- ---------------------------------------------------------------------------
-- 3. New circles get an invite automatically (seeded with circles.invite_code)
-- ---------------------------------------------------------------------------
create or replace function public.create_invite_for_new_circle()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if new.invite_code is not null then
    insert into public.circle_invites (circle_id, code, token, created_by, expires_at)
    values (
      new.id,
      new.invite_code,
      encode(gen_random_bytes(32), 'hex'),
      new.created_by,
      now() + interval '7 days'
    )
    on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists circles_create_invite on public.circles;
create trigger circles_create_invite
  after insert on public.circles
  for each row execute function public.create_invite_for_new_circle();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public._gen_invite_code()
returns text
language plpgsql
set search_path = public, extensions
as $$
declare
  v_alpha text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 chars, no I/O/0/1
  v_bytes bytea := gen_random_bytes(8);
  v_out text := '';
  i integer;
begin
  for i in 0..7 loop
    v_out := v_out || substr(v_alpha, (get_byte(v_bytes, i) % length(v_alpha)) + 1, 1);
  end loop;
  return v_out;
end $$;

create or replace function public._require_circle_member(p_circle_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  return exists (
    select 1 from public.circle_members cm
    where cm.circle_id = p_circle_id
      and cm.user_id = auth.uid()
  );
end $$;

create or replace function public._require_circle_admin(p_circle_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  return exists (
    select 1 from public.circle_members cm
    where cm.circle_id = p_circle_id
      and cm.user_id = auth.uid()
      and cm.role = 'admin'
  );
end $$;

-- ---------------------------------------------------------------------------
-- 4. Invite management RPCs
-- ---------------------------------------------------------------------------
-- Latest invite for a circle (any member). Returns no rows when none exists;
-- the row may be revoked/expired -- the client derives the display status.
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

-- Admin only: revoke the current invite (if any) and mint a fresh 7-day one.
-- Also keeps circles.invite_code in sync for clients that still read it.
create or replace function public.create_circle_invite(p_circle_id uuid)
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

  update public.circle_invites
  set revoked_at = now()
  where circle_id = p_circle_id and revoked_at is null;

  for i in 1..5 loop
    v_code := public._gen_invite_code();
    v_token := encode(gen_random_bytes(32), 'hex');
    begin
      insert into public.circle_invites (circle_id, code, token, created_by, expires_at)
      values (p_circle_id, v_code, v_token, v_uid, now() + interval '7 days')
      returning * into v_row;
      exit;
    exception when unique_violation then
      null; -- code/token collision: regenerate
    end;
  end loop;

  if v_row.id is null then
    raise exception 'Could not create invite, try again';
  end if;

  update public.circles set invite_code = v_code where id = p_circle_id;

  return query select * from public.circle_invites where id = v_row.id;
end $$;

-- Admin only: revoke an invite. Its code, link, and QR stop working immediately.
create or replace function public.revoke_circle_invite(p_invite_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select circle_id into v_circle_id
  from public.circle_invites
  where id = p_invite_id;

  if not found then
    return false;
  end if;
  if not public._require_circle_admin(v_circle_id) then
    raise exception 'Only a circle admin can revoke invites' using errcode = '42501';
  end if;

  update public.circle_invites
  set revoked_at = now()
  where id = p_invite_id and revoked_at is null;

  return true;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Preview + join RPCs
-- ---------------------------------------------------------------------------
-- Anon-safe preview for the public landing page and the in-app confirm step.
-- Exposes only the circle name and validity -- never members or locations.
-- Always returns exactly one row (is_valid = false with nulls when unknown).
create or replace function public.preview_circle_invite(p_token text)
returns table (
  circle_id uuid,
  circle_name text,
  is_valid boolean,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.circle_invites;
begin
  if p_token is null or btrim(p_token) = '' then
    return query select null::uuid, null::text, false, null::timestamptz;
    return;
  end if;

  select * into v_invite
  from public.circle_invites
  where token = lower(btrim(p_token));

  if not found then
    return query select null::uuid, null::text, false, null::timestamptz;
    return;
  end if;

  return query
    select
      v_invite.circle_id,
      c.name,
      (v_invite.revoked_at is null and v_invite.expires_at > now()),
      v_invite.expires_at
    from public.circles c
    where c.id = v_invite.circle_id;
end $$;

-- Join (idempotent) the circle behind an active invite token/link/QR.
create or replace function public.join_circle_by_invite_token(p_token text)
returns public.circles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.circle_invites;
  v_circle public.circles;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_invite
  from public.circle_invites
  where token = lower(btrim(coalesce(p_token, '')))
    and revoked_at is null
    and expires_at > now();

  if not found then
    raise exception 'Invite link is invalid or expired';
  end if;

  insert into public.circle_members (circle_id, user_id, role)
  select v_invite.circle_id, v_uid, 'member'
  where not exists (
    select 1 from public.circle_members cm
    where cm.circle_id = v_invite.circle_id and cm.user_id = v_uid
  );

  select * into v_circle from public.circles where id = v_invite.circle_id;
  v_circle.invite_code := v_invite.code;
  return v_circle;
end $$;

-- Redefined: the legacy permanent-code join now only accepts codes from active
-- (non-revoked, unexpired) invites, so revoking/expiring disables codes too.
drop function if exists public.join_circle_by_invite_code(text);

create function public.join_circle_by_invite_code(p_invite_code text)
returns public.circles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.circle_invites;
  v_circle public.circles;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_invite
  from public.circle_invites
  where code = upper(btrim(coalesce(p_invite_code, '')))
    and revoked_at is null
    and expires_at > now()
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'Invite code is invalid or expired';
  end if;

  insert into public.circle_members (circle_id, user_id, role)
  select v_invite.circle_id, v_uid, 'member'
  where not exists (
    select 1 from public.circle_members cm
    where cm.circle_id = v_invite.circle_id and cm.user_id = v_uid
  );

  select * into v_circle from public.circles where id = v_invite.circle_id;
  v_circle.invite_code := v_invite.code;
  return v_circle;
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant execute on function public._gen_invite_code() to authenticated;
grant execute on function public.get_circle_invite(uuid) to authenticated;
grant execute on function public.create_circle_invite(uuid) to authenticated;
grant execute on function public.revoke_circle_invite(uuid) to authenticated;
grant execute on function public.preview_circle_invite(text) to anon, authenticated;
grant execute on function public.join_circle_by_invite_token(text) to authenticated;
grant execute on function public.join_circle_by_invite_code(text) to authenticated;

-- Ensure create_circle also sees pgcrypto in Supabase's extensions schema.
do $$
begin
  if to_regprocedure('public.create_circle(text)') is not null then
    execute 'alter function public.create_circle(text) set search_path = public, extensions';
  end if;
end $$;
