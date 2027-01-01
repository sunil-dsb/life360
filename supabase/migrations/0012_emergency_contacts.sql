-- SafeCordon migration 0012: Emergency contacts CRUD (self-only)
-- Run in Supabase Dashboard -> SQL Editor after 0011_fcm_push_delivery.sql. Safe to re-run.
--
-- What this does:
-- 1. Creates public.emergency_contacts with self-only RLS.
-- 2. Adds single-roundtrip RPCs for list, create/update (max 5), and delete.

-- ---------------------------------------------------------------------------
-- 1. Emergency contacts table + self-only RLS
-- ---------------------------------------------------------------------------
create table if not exists public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  phone text not null,
  relationship text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists emergency_contacts_user_created_idx
  on public.emergency_contacts (user_id, created_at asc, id asc);

alter table public.emergency_contacts enable row level security;

drop policy if exists "Users read own emergency contacts" on public.emergency_contacts;
create policy "Users read own emergency contacts"
  on public.emergency_contacts for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users insert own emergency contacts" on public.emergency_contacts;
create policy "Users insert own emergency contacts"
  on public.emergency_contacts for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users update own emergency contacts" on public.emergency_contacts;
create policy "Users update own emergency contacts"
  on public.emergency_contacts for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users delete own emergency contacts" on public.emergency_contacts;
create policy "Users delete own emergency contacts"
  on public.emergency_contacts for delete
  to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. CRUD RPCs
-- ---------------------------------------------------------------------------
create or replace function public.get_emergency_contacts()
returns setof public.emergency_contacts
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.emergency_contacts
  where user_id = auth.uid()
  order by created_at asc, id asc;
$$;

drop function if exists public.upsert_emergency_contact(text, text, uuid, text);

create function public.upsert_emergency_contact(
  p_name text default null,
  p_phone text default null,
  p_id uuid default null,
  p_relationship text default null
)
returns public.emergency_contacts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_relationship text := nullif(btrim(coalesce(p_relationship, '')), '');
  v_count integer;
  v_row public.emergency_contacts;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'Contact name must be between 1 and 60 characters'
      using errcode = '22023';
  end if;

  if v_phone !~ '^[+]?[0-9 ()-]{6,20}$'
     or char_length(regexp_replace(v_phone, '[^0-9]', '', 'g')) not between 6 and 15 then
    raise exception 'Enter a valid phone number.'
      using errcode = '22023';
  end if;

  if v_relationship is not null and char_length(v_relationship) > 30 then
    raise exception 'Relationship must be 30 characters or fewer'
      using errcode = '22023';
  end if;

  if p_id is null then
    select count(*) into v_count
    from public.emergency_contacts
    where user_id = v_uid;

    if v_count >= 5 then
      raise exception 'You can save up to 5 emergency contacts.'
        using errcode = '54000';
    end if;

    insert into public.emergency_contacts (user_id, name, phone, relationship)
    values (v_uid, v_name, v_phone, v_relationship)
    returning * into v_row;
  else
    update public.emergency_contacts
    set
      name = v_name,
      phone = v_phone,
      relationship = v_relationship,
      updated_at = now()
    where id = p_id
      and user_id = v_uid
    returning * into v_row;

    if not found then
      raise exception 'Emergency contact not found' using errcode = 'P0002';
    end if;
  end if;

  return v_row;
end $$;

create or replace function public.delete_emergency_contact(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  delete from public.emergency_contacts
  where id = p_id
    and user_id = v_uid;

  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception 'Emergency contact not found' using errcode = 'P0002';
  end if;

  return true;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.get_emergency_contacts() to authenticated;
grant execute on function public.upsert_emergency_contact(text, text, uuid, text) to authenticated;
grant execute on function public.delete_emergency_contact(uuid) to authenticated;
