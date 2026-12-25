-- ============================================================================
-- Migration 0003: Security Hardening, FK Indexes, RLS Optimization & Validation
-- ============================================================================
-- Prerequisites:
--   - Migrations 20261128000100 and 20261128000200 have been applied.
--   - Zero historical rows violate the 6 CHECK constraints below.
--
-- Fixes surfaced by Supabase Security & Performance Advisors:
--   1. Move SECURITY DEFINER RLS helpers out of `public` into `private`
--      schema and revoke `anon` / `PUBLIC` execute privileges (0028 / 0029).
--   2. Wrap RLS helper calls in `(SELECT ...)` for initPlan caching and
--      consolidate `system_settings` SELECT policies into one per role (0006).
--   3. Pin `search_path` on `public.bangkok_date` and `public.calculate_salary_summary`
--      (0011_function_search_path_mutable).
--   4. Add covering indexes on FK columns `accounting_logs.discord_id` and
--      `inventory_logs.discord_id` (0001_unindexed_foreign_keys).
--   5. Validate all 6 domain CHECK constraints created as NOT VALID in 0001.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Non-exposed `private` schema & SECURITY DEFINER RLS helpers
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.current_discord_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    NULLIF(trim(i.identity_data ->> 'provider_id'), ''),
    NULLIF(trim(i.provider_id), '')
  )
  FROM auth.identities i
  WHERE i.user_id = (SELECT auth.uid())
    AND i.provider = 'discord'
  ORDER BY i.created_at ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_active_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.discord_id = (SELECT private.current_discord_id())
      AND lower(trim(u.role)) IN (
        'medic',
        'admin',
        'superadmin',
        'director',
        'deputy_director',
        'co-director',
        'management'
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.is_admin_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.discord_id = (SELECT private.current_discord_id())
      AND lower(trim(u.role)) IN (
        'admin',
        'superadmin',
        'director',
        'deputy_director',
        'co-director',
        'management'
      )
  );
$$;

REVOKE ALL ON FUNCTION private.current_discord_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_active_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_admin_staff() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.current_discord_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_active_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_admin_staff() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Rebind RLS policies to `private.*` helpers & initPlan `(SELECT ...)`
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "users_select_staff_or_self" ON public.users;
CREATE POLICY "users_select_staff_or_self"
  ON public.users FOR SELECT
  TO authenticated
  USING (
    (SELECT private.is_active_staff())
    OR discord_id = (SELECT private.current_discord_id())
  );

DROP POLICY IF EXISTS "positions_select_staff_or_own" ON public.positions;
CREATE POLICY "positions_select_staff_or_own"
  ON public.positions FOR SELECT
  TO authenticated
  USING (
    (SELECT private.is_active_staff())
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.discord_id = (SELECT private.current_discord_id())
        AND u.position_id = positions.id
    )
  );

DROP POLICY IF EXISTS "duty_logs_select_active_staff" ON public.duty_logs;
CREATE POLICY "duty_logs_select_active_staff"
  ON public.duty_logs FOR SELECT
  TO authenticated
  USING ((SELECT private.is_active_staff()));

DROP POLICY IF EXISTS "queue_status_select_active_staff" ON public.queue_status;
CREATE POLICY "queue_status_select_active_staff"
  ON public.queue_status FOR SELECT
  TO authenticated
  USING ((SELECT private.is_active_staff()));

DROP POLICY IF EXISTS "queue_manager_logs_select_active_staff" ON public.queue_manager_logs;
CREATE POLICY "queue_manager_logs_select_active_staff"
  ON public.queue_manager_logs FOR SELECT
  TO authenticated
  USING ((SELECT private.is_active_staff()));

DROP POLICY IF EXISTS "leave_requests_select_own_or_admin" ON public.leave_requests;
CREATE POLICY "leave_requests_select_own_or_admin"
  ON public.leave_requests FOR SELECT
  TO authenticated
  USING (
    (SELECT private.is_admin_staff())
    OR (
      (SELECT private.is_active_staff())
      AND discord_id = (SELECT private.current_discord_id())
    )
  );

DROP POLICY IF EXISTS "notifications_select_own_or_admin" ON public.notifications;
CREATE POLICY "notifications_select_own_or_admin"
  ON public.notifications FOR SELECT
  TO authenticated
  USING (
    (SELECT private.is_active_staff())
    AND (
      discord_id = (SELECT private.current_discord_id())
      OR (discord_id = 'ALL_ADMINS' AND (SELECT private.is_admin_staff()))
    )
  );

-- Consolidate system_settings SELECT policies to one permissive policy per role
DROP POLICY IF EXISTS "system_settings_select_maintenance_public" ON public.system_settings;
DROP POLICY IF EXISTS "system_settings_select_active_staff" ON public.system_settings;
DROP POLICY IF EXISTS "system_settings_select_admin" ON public.system_settings;
DROP POLICY IF EXISTS "system_settings_select_authenticated" ON public.system_settings;

CREATE POLICY "system_settings_select_maintenance_public"
  ON public.system_settings FOR SELECT
  TO anon
  USING (key = 'maintenance_mode');

CREATE POLICY "system_settings_select_authenticated"
  ON public.system_settings FOR SELECT
  TO authenticated
  USING (
    key = 'maintenance_mode'
    OR (SELECT private.is_admin_staff())
    OR (
      (SELECT private.is_active_staff())
      AND key NOT LIKE 'db_cleanup_%'
    )
  );

DROP POLICY IF EXISTS "gangs_select_active_staff" ON public.gangs;
CREATE POLICY "gangs_select_active_staff"
  ON public.gangs FOR SELECT
  TO authenticated
  USING ((SELECT private.is_active_staff()));

DROP POLICY IF EXISTS "families_select_active_staff" ON public.families;
CREATE POLICY "families_select_active_staff"
  ON public.families FOR SELECT
  TO authenticated
  USING ((SELECT private.is_active_staff()));

DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING ((SELECT private.is_admin_staff()));

DO $$
BEGIN
  IF to_regclass('public.accounting_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "accounting_logs_select_admin" ON public.accounting_logs;
    CREATE POLICY "accounting_logs_select_admin"
      ON public.accounting_logs FOR SELECT
      TO authenticated
      USING ((SELECT private.is_admin_staff()));
  END IF;

  IF to_regclass('public.inventory_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "inventory_logs_select_admin" ON public.inventory_logs;
    CREATE POLICY "inventory_logs_select_admin"
      ON public.inventory_logs FOR SELECT
      TO authenticated
      USING ((SELECT private.is_admin_staff()));
  END IF;
END $$;

-- Remove legacy public SECURITY DEFINER helpers now that all policies use private.*
DROP FUNCTION IF EXISTS public.is_admin_staff();
DROP FUNCTION IF EXISTS public.is_active_staff();
DROP FUNCTION IF EXISTS public.current_discord_id();

-- ----------------------------------------------------------------------------
-- 3. Pin `search_path` on remaining `public` functions
-- ----------------------------------------------------------------------------
ALTER FUNCTION public.bangkok_date(TIMESTAMPTZ) SET search_path = '';

DO $$
DECLARE
  fn_sig REGPROCEDURE;
BEGIN
  FOR fn_sig IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'calculate_salary_summary'
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', fn_sig);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Covering indexes for foreign keys on legacy log tables
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.accounting_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_accounting_logs_discord_id
      ON public.accounting_logs (discord_id);
  END IF;

  IF to_regclass('public.inventory_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_inventory_logs_discord_id
      ON public.inventory_logs (discord_id);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Validate domain CHECK constraints added as NOT VALID in 0001
-- ----------------------------------------------------------------------------
ALTER TABLE public.duty_logs VALIDATE CONSTRAINT chk_duty_logs_status;
ALTER TABLE public.duty_logs VALIDATE CONSTRAINT chk_duty_logs_non_negative;
ALTER TABLE public.queue_status VALIDATE CONSTRAINT chk_queue_status_value;
ALTER TABLE public.leave_requests VALIDATE CONSTRAINT chk_leave_requests_valid;
ALTER TABLE public.positions VALIDATE CONSTRAINT chk_positions_non_negative;
ALTER TABLE public.users VALIDATE CONSTRAINT chk_users_role;

COMMIT;
