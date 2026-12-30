-- SafeCordon migration 0031: BGeo shadow logs + ingest dedupe + SOS source prep
-- Run after 0030_per_circle_location_sharing.sql. Safe to re-run.
--
-- ADD-ONLY (same backend serves the Original app, see BGeo plan section 1):
-- new tables + nullable/defaulted columns only. No existing table, column,
-- constraint, or RPC signature is renamed, dropped, or altered. The Original
-- app keeps working on this backend unchanged; nothing here is wired to it.
--
-- 1. crash_detection_logs: Stage 1A shadow crash candidates (label later).
-- 2. bgeo_ingest_seen: dedupe ledger for the bgeo-ingest Edge Function.
--    Why a new table instead of a uuid column on the location tables: the
--    existing system of record is public.location_history (not a generic
--    "locations" table) and it already has client_point_id uuid with a
--    unique index on (user_id, client_point_id) since 0007. Adding a text
--    column + unique index to that hot, Original-app-written table would be
--    riskier than a brand-new isolated table, and a text-keyed ledger also
--    handles non-UUID-shaped ids and cross-user replays before any row is
--    written. The Edge Function additionally stores the BGeo uuid in the
--    existing client_point_id column whenever it parses as a UUID, so
--    history rows stay deduped even independent of this ledger.
-- 3. sos_events prep columns for Stage 3 (sos_events exists since 0011;
--    existing rows and the current send_sos get source = 'manual' by
--    default, so manual SOS behaviour is unchanged).
--
-- Rollback: nothing to roll back -- the new tables/columns stay harmless
-- even if the Dev BGeo flag is turned off.

-- ---------------------------------------------------------------------------
-- 1. Crash detection shadow log (Stage 1A; no alerts, no push in this stage)
-- ---------------------------------------------------------------------------
create table if not exists public.crash_detection_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  peak_g numeric,
  impact_duration_ms integer,
  pre_impact_speed_mps numeric,
  lat numeric,
  lng numeric,
  label text,
  created_at timestamptz not null default now()
);

create index if not exists crash_detection_logs_user_created_idx
  on public.crash_detection_logs (user_id, created_at desc);

alter table public.crash_detection_logs enable row level security;

drop policy if exists "crash_detection_logs_select_own"
  on public.crash_detection_logs;
create policy "crash_detection_logs_select_own"
  on public.crash_detection_logs for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "crash_detection_logs_insert_own"
  on public.crash_detection_logs;
create policy "crash_detection_logs_insert_own"
  on public.crash_detection_logs for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

revoke all on public.crash_detection_logs from anon, authenticated;
grant select, insert on public.crash_detection_logs to authenticated;
-- service_role (Edge Functions / dashboard) bypasses RLS as before.

-- ---------------------------------------------------------------------------
-- 2. BGeo ingest dedupe ledger (Stage 1B; written only by bgeo-ingest)
-- ---------------------------------------------------------------------------
create table if not exists public.bgeo_ingest_seen (
  uuid text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists bgeo_ingest_seen_user_created_idx
  on public.bgeo_ingest_seen (user_id, created_at desc);

alter table public.bgeo_ingest_seen enable row level security;

-- No policies on purpose: anon/authenticated get nothing (deny by default);
-- only the service-role client used by the bgeo-ingest Edge Function reads
-- or writes this ledger.
revoke all on public.bgeo_ingest_seen from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Stage 3 prep on sos_events: where the SOS came from + crash metrics
--    All nullable except source, which defaults existing manual SOS rows to
--    'manual'. send_sos signature and behaviour are intentionally untouched.
-- ---------------------------------------------------------------------------
alter table public.sos_events
  add column if not exists source text default 'manual',
  add column if not exists peak_g numeric,
  add column if not exists impact_duration_ms integer,
  add column if not exists pre_impact_speed_mps numeric;
