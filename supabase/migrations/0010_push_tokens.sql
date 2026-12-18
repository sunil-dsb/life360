-- SafeCordon migration 0010: device push token registration and ownership
-- Run after 0001-0009. Safe to re-run.
--
-- Device tokens are registered on sign-in / launch and reassigned when another
-- account signs in on the same phone, so the previous account's alerts cannot
-- be delivered to the new account. The token value stays in the existing
-- expo_push_token column for compatibility; provider is 'fcm' on Android and
-- 'apns' on iOS.

alter table public.push_tokens
  add column if not exists provider text not null default 'expo',
  add column if not exists platform text,
  add column if not exists device_id text,
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();

-- Existing experiments may have linked the same token more than once. Keep
-- only the most recently seen row before enforcing uniqueness.
delete from public.push_tokens a
using public.push_tokens b
where a.user_id = b.user_id
  and a.expo_push_token = b.expo_push_token
  and (
    a.last_seen_at < b.last_seen_at
    or (a.last_seen_at = b.last_seen_at and a.ctid < b.ctid)
  );

delete from public.push_tokens a
using public.push_tokens b
where a.provider = b.provider
  and a.expo_push_token = b.expo_push_token
  and (
    a.last_seen_at < b.last_seen_at
    or (a.last_seen_at = b.last_seen_at and a.ctid < b.ctid)
  );

create unique index if not exists push_tokens_user_token_uidx
  on public.push_tokens (user_id, expo_push_token);

create unique index if not exists push_tokens_provider_token_uidx
  on public.push_tokens (provider, expo_push_token);

create or replace function public.register_push_token(
  p_token text,
  p_provider text default 'fcm',
  p_platform text default 'android',
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_provider text := coalesce(nullif(p_provider, ''), 'fcm');
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_token is null or length(trim(p_token)) < 8 then
    raise exception 'A valid push token is required' using errcode = '22023';
  end if;
  if v_provider not in ('fcm', 'apns', 'expo') then
    raise exception 'Unsupported push provider' using errcode = '22023';
  end if;

  -- One token belongs to one active account. Reassigning on sign-in removes the
  -- previous account's binding (no alerts for a signed-out user on this phone).
  delete from public.push_tokens
  where provider = v_provider
    and expo_push_token = p_token
    and user_id <> v_uid;

  -- Drop stale rotated tokens for the same device/account.
  if p_device_id is not null then
    delete from public.push_tokens
    where user_id = v_uid
      and device_id = p_device_id
      and expo_push_token <> p_token;
  end if;

  update public.push_tokens
  set provider = v_provider,
      platform = coalesce(p_platform, platform),
      device_id = coalesce(p_device_id, device_id),
      last_seen_at = now()
  where user_id = v_uid
    and expo_push_token = p_token;

  if not found then
    insert into public.push_tokens (
      user_id, expo_push_token, provider, platform, device_id, last_seen_at, created_at
    ) values (
      v_uid, p_token, v_provider, p_platform, p_device_id, now(), now()
    );
  end if;

  return jsonb_build_object('registered', true, 'provider', v_provider);
end $$;

revoke all on function public.register_push_token(text, text, text, text) from public, anon;
grant execute on function public.register_push_token(text, text, text, text) to authenticated;

create or replace function public.unregister_push_token(p_token text)
returns jsonb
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

  delete from public.push_tokens
  where user_id = v_uid
    and expo_push_token = p_token;

  return jsonb_build_object('unregistered', true);
end $$;

revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;
