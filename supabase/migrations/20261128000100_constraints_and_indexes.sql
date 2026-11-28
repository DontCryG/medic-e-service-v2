-- ============================================================================
-- Migration 0001: Schema Integrity, Concurrency Unique Indexes, Hot Indexes,
--                 Foreign Key Cascades, and Complete Realtime Publication
-- ============================================================================
-- IMPORTANT:
--   1. Deploy the Phase 3 Rust Backend BEFORE applying Migration 0002 (RLS).
--   2. Before running this migration in production, verify there are no active
--      duplicate rows that would violate the 3 partial unique indexes below:
--        - Duplicate active duty_logs per discord_id:
--            SELECT discord_id, count(*) FROM public.duty_logs
--            WHERE status IN ('on_duty', 'on_break') GROUP BY 1 HAVING count(*) > 1;
--        - Multiple 'queued' rows in queue_status:
--            SELECT discord_id FROM public.queue_status WHERE status = 'queued';
--        - Duplicate queue_manager_bonus rows on the same Bangkok day:
--            SELECT discord_id, (clock_in AT TIME ZONE 'Asia/Bangkok')::date, count(*)
--            FROM public.duty_logs WHERE duty_type = 'queue_manager_bonus'
--            GROUP BY 1, 2 HAVING count(*) > 1;
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Ensure required columns and tables exist (consolidates legacy ad-hoc SQL)
-- ----------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.queue_status
  ADD COLUMN IF NOT EXISTS remark TEXT;

ALTER TABLE IF EXISTS public.leave_requests
  ADD COLUMN IF NOT EXISTS approved_by TEXT,
  ADD COLUMN IF NOT EXISTS admin_comment TEXT;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_discord_id TEXT NOT NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Drop legacy unused story columns/tables if still present
ALTER TABLE IF EXISTS public.queue_status
  DROP COLUMN IF EXISTS story_gang_1,
  DROP COLUMN IF EXISTS story_gang_2,
  DROP COLUMN IF EXISTS story_locked,
  DROP COLUMN IF EXISTS story_premium,
  DROP COLUMN IF EXISTS story_target_time,
  DROP COLUMN IF EXISTS story_type;

DROP TABLE IF EXISTS public.story_logs CASCADE;
DROP TABLE IF EXISTS public.queue_logs CASCADE;
DROP TABLE IF EXISTS public.general_requests CASCADE;

-- ----------------------------------------------------------------------------
-- 2. Standardize Foreign Keys (ON DELETE CASCADE / SET NULL)
-- ----------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.queue_status DROP CONSTRAINT IF EXISTS fk_queue_status_users;
ALTER TABLE IF EXISTS public.queue_status
  ADD CONSTRAINT fk_queue_status_users
  FOREIGN KEY (discord_id) REFERENCES public.users(discord_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE IF EXISTS public.duty_logs DROP CONSTRAINT IF EXISTS fk_duty_logs_users;
ALTER TABLE IF EXISTS public.duty_logs
  ADD CONSTRAINT fk_duty_logs_users
  FOREIGN KEY (discord_id) REFERENCES public.users(discord_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE IF EXISTS public.queue_manager_logs DROP CONSTRAINT IF EXISTS queue_manager_logs_discord_id_fkey;
ALTER TABLE IF EXISTS public.queue_manager_logs
  ADD CONSTRAINT queue_manager_logs_discord_id_fkey
  FOREIGN KEY (discord_id) REFERENCES public.users(discord_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE IF EXISTS public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_discord_id_fkey;
ALTER TABLE IF EXISTS public.leave_requests
  ADD CONSTRAINT leave_requests_discord_id_fkey
  FOREIGN KEY (discord_id) REFERENCES public.users(discord_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE IF EXISTS public.users DROP CONSTRAINT IF EXISTS users_position_id_fkey;
ALTER TABLE IF EXISTS public.users
  ADD CONSTRAINT users_position_id_fkey
  FOREIGN KEY (position_id) REFERENCES public.positions(id)
  ON DELETE SET NULL ON UPDATE CASCADE;

DO $$
BEGIN
  IF to_regclass('public.accounting_logs') IS NOT NULL THEN
    ALTER TABLE public.accounting_logs DROP CONSTRAINT IF EXISTS accounting_logs_discord_id_fkey;
    ALTER TABLE public.accounting_logs
      ADD CONSTRAINT accounting_logs_discord_id_fkey
      FOREIGN KEY (discord_id) REFERENCES public.users(discord_id)
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF to_regclass('public.inventory_logs') IS NOT NULL THEN
    ALTER TABLE public.inventory_logs DROP CONSTRAINT IF EXISTS inventory_logs_discord_id_fkey;
    ALTER TABLE public.inventory_logs
      ADD CONSTRAINT inventory_logs_discord_id_fkey
      FOREIGN KEY (discord_id) REFERENCES public.users(discord_id)
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Immutable Bangkok-date helper & Concurrency Partial Unique Indexes
-- ----------------------------------------------------------------------------
-- Thailand uses a fixed UTC+7 offset with no DST, making this date projection immutable.
CREATE OR REPLACE FUNCTION public.bangkok_date(ts TIMESTAMPTZ)
RETURNS DATE
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT (ts AT TIME ZONE 'Asia/Bangkok')::date;
$$;

-- Guarantee at most ONE active duty session per doctor at any instant
CREATE UNIQUE INDEX IF NOT EXISTS uq_duty_logs_active_user
  ON public.duty_logs (discord_id)
  WHERE status IN ('on_duty', 'on_break');

-- Guarantee at most ONE doctor holds 'queued' status at any instant
CREATE UNIQUE INDEX IF NOT EXISTS uq_queue_status_single_queued
  ON public.queue_status ((1))
  WHERE status = 'queued';

-- Guarantee at most ONE +2h queue_manager_bonus per doctor per Bangkok calendar day
CREATE UNIQUE INDEX IF NOT EXISTS uq_duty_logs_qm_bonus_day
  ON public.duty_logs (discord_id, public.bangkok_date(clock_in))
  WHERE duty_type = 'queue_manager_bonus';

-- ----------------------------------------------------------------------------
-- 4. Drop Duplicate & Dead Indexes, Create Missing Hot Indexes
-- ----------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_duty_logs_status_clock_in;
DROP INDEX IF EXISTS public.idx_duty_logs_discord_clock_in;
DROP INDEX IF EXISTS public.idx_queue_status_discord_id;
DROP INDEX IF EXISTS public.idx_queue_status_discord;
DROP INDEX IF EXISTS public.idx_leave_requests_discord_status;
DROP INDEX IF EXISTS public.idx_duty_logs_type;

-- Canonical core indexes (kept)
CREATE INDEX IF NOT EXISTS idx_duty_logs_live_users
  ON public.duty_logs (status, clock_in DESC);
CREATE INDEX IF NOT EXISTS idx_duty_logs_user_history
  ON public.duty_logs (discord_id, clock_in DESC);
CREATE INDEX IF NOT EXISTS idx_duty_logs_salary_period
  ON public.duty_logs (clock_in DESC) WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS idx_queue_status_status
  ON public.queue_status (status);
CREATE INDEX IF NOT EXISTS idx_qm_logs_user_start
  ON public.queue_manager_logs (discord_id, start_time DESC);
CREATE INDEX IF NOT EXISTS idx_qm_logs_start_time
  ON public.queue_manager_logs (start_time DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_user_status
  ON public.leave_requests (discord_id, status);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status_dates
  ON public.leave_requests (status, start_date DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON public.audit_logs (actor_discord_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action
  ON public.audit_logs (action);

-- 8 Missing Hot Indexes identified in audit
CREATE INDEX IF NOT EXISTS idx_duty_logs_on_break_start
  ON public.duty_logs (last_break_start)
  WHERE status = 'on_break';

CREATE INDEX IF NOT EXISTS idx_duty_logs_completed_clock_out
  ON public.duty_logs (clock_out)
  WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS idx_leave_requests_end_date
  ON public.leave_requests (end_date)
  WHERE status IN ('approved', 'rejected');

CREATE INDEX IF NOT EXISTS idx_leave_requests_user_dates
  ON public.leave_requests (discord_id, start_date, end_date)
  WHERE status <> 'rejected';

CREATE INDEX IF NOT EXISTS idx_leave_requests_created_at
  ON public.leave_requests (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_position_id
  ON public.users (position_id);

CREATE INDEX IF NOT EXISTS idx_users_role
  ON public.users (role);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (discord_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Domain CHECK & UNIQUE Constraints (NOT VALID on existing data for safe rollout)
--    Run `ALTER TABLE ... VALIDATE CONSTRAINT ...` after cleaning any historical anomalies.
-- ----------------------------------------------------------------------------
ALTER TABLE public.duty_logs DROP CONSTRAINT IF EXISTS chk_duty_logs_status;
ALTER TABLE public.duty_logs
  ADD CONSTRAINT chk_duty_logs_status
  CHECK (status IN ('on_duty', 'on_break', 'completed')) NOT VALID;

ALTER TABLE public.duty_logs DROP CONSTRAINT IF EXISTS chk_duty_logs_non_negative;
ALTER TABLE public.duty_logs
  ADD CONSTRAINT chk_duty_logs_non_negative
  CHECK (
    COALESCE(total_break_minutes, 0) >= 0
    AND COALESCE(total_duty_minutes, 0) >= 0
    AND (clock_out IS NULL OR clock_out >= clock_in)
  ) NOT VALID;

ALTER TABLE public.queue_status DROP CONSTRAINT IF EXISTS chk_queue_status_value;
ALTER TABLE public.queue_status
  ADD CONSTRAINT chk_queue_status_value
  CHECK (status IS NULL OR status IN ('queued', 'manager', 'unavailable')) NOT VALID;

ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS chk_leave_requests_valid;
ALTER TABLE public.leave_requests
  ADD CONSTRAINT chk_leave_requests_valid
  CHECK (
    leave_type IN ('leave', 'vacation', 'resign')
    AND status IN ('pending', 'approved', 'rejected')
    AND end_date >= start_date
  ) NOT VALID;

ALTER TABLE public.positions DROP CONSTRAINT IF EXISTS chk_positions_non_negative;
ALTER TABLE public.positions
  ADD CONSTRAINT chk_positions_non_negative
  CHECK (rank >= 0 AND oc_rate >= 0 AND ic_rate >= 0) NOT VALID;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS chk_users_role;
ALTER TABLE public.users
  ADD CONSTRAINT chk_users_role
  CHECK (
    lower(role) IN (
      'user', 'medic', 'admin', 'superadmin',
      'director', 'deputy_director', 'co-director', 'management', 'resigned'
    )
  ) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_positions_name ON public.positions (lower(trim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS uq_gangs_name ON public.gangs (lower(trim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS uq_families_name ON public.families (lower(trim(name)));

-- ----------------------------------------------------------------------------
-- 6. Complete Supabase Realtime Publication (all 8 subscribed tables)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  realtime_tables TEXT[] := ARRAY[
    'duty_logs',
    'queue_status',
    'queue_manager_logs',
    'users',
    'positions',
    'notifications',
    'leave_requests',
    'system_settings'
  ];
BEGIN
  FOREACH t IN ARRAY realtime_tables LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
