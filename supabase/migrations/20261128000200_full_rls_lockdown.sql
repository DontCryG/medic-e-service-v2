-- ============================================================================
-- Migration 0002: Complete Zero-Trust Row Level Security (RLS) Lockdown
-- ============================================================================
-- Architecture:
--   - ALL browser writes (INSERT / UPDATE / DELETE) are blocked at the DB layer.
--   - Every mutation goes through the Rust Axum Backend (using service_role),
--     which verifies the Supabase JWT + immutable Discord OAuth identity + RBAC.
--   - Browser reads (SELECT) and Supabase Realtime subscriptions remain scoped
--     strictly to verified active staff (and admin-only where sensitive).
--   - `current_discord_id()` reads ONLY immutable `auth.identities` (NEVER
--     user-mutable `raw_user_meta_data` and NEVER `auth.uid()::text`).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Hardened SECURITY DEFINER Identity & Role Helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_discord_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    NULLIF(trim(i.identity_data ->> 'provider_id'), ''),
    NULLIF(trim(i.provider_id), '')
  )
  FROM auth.identities i
  WHERE i.user_id = auth.uid()
    AND i.provider = 'discord'
  ORDER BY i.created_at ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.discord_id = public.current_discord_id()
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

CREATE OR REPLACE FUNCTION public.is_admin_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.discord_id = public.current_discord_id()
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

REVOKE ALL ON FUNCTION public.current_discord_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin_staff() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.current_discord_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin_staff() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Enable RLS & Drop ALL Pre-existing Policies on Every Public Table
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  p RECORD;
  target_tables TEXT[] := ARRAY[
    'users',
    'positions',
    'duty_logs',
    'queue_status',
    'queue_manager_logs',
    'leave_requests',
    'notifications',
    'system_settings',
    'gangs',
    'families',
    'audit_logs',
    'accounting_logs',
    'inventory_logs'
  ];
BEGIN
  FOREACH t IN ARRAY target_tables LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      FOR p IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = t
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, t);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Scoped Read-Only SELECT Policies (ZERO direct INSERT/UPDATE/DELETE)
-- ----------------------------------------------------------------------------

-- users: active staff see roster; newly signed-in / pending / resigned users see ONLY own row
CREATE POLICY "users_select_staff_or_self"
  ON public.users FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    OR discord_id = public.current_discord_id()
  );

-- positions: active staff see all; pending users can join their own position if assigned
CREATE POLICY "positions_select_staff_or_own"
  ON public.positions FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.discord_id = public.current_discord_id()
        AND u.position_id = positions.id
    )
  );

-- duty_logs: active staff only
CREATE POLICY "duty_logs_select_active_staff"
  ON public.duty_logs FOR SELECT
  TO authenticated
  USING (public.is_active_staff());

-- queue_status: active staff only
CREATE POLICY "queue_status_select_active_staff"
  ON public.queue_status FOR SELECT
  TO authenticated
  USING (public.is_active_staff());

-- queue_manager_logs: active staff only
CREATE POLICY "queue_manager_logs_select_active_staff"
  ON public.queue_manager_logs FOR SELECT
  TO authenticated
  USING (public.is_active_staff());

-- leave_requests: own requests for active staff, or all requests for admins
CREATE POLICY "leave_requests_select_own_or_admin"
  ON public.leave_requests FOR SELECT
  TO authenticated
  USING (
    public.is_admin_staff()
    OR (public.is_active_staff() AND discord_id = public.current_discord_id())
  );

-- notifications: strictly own notifications (plus legacy ALL_ADMINS for admins only)
CREATE POLICY "notifications_select_own_or_admin"
  ON public.notifications FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    AND (
      discord_id = public.current_discord_id()
      OR (discord_id = 'ALL_ADMINS' AND public.is_admin_staff())
    )
  );

-- system_settings:
--   * Public/anon + authenticated can read ONLY 'maintenance_mode' (for Portal banner)
--   * Active staff can read app settings except internal 'db_cleanup_%' keys
--   * Admins can read all settings
CREATE POLICY "system_settings_select_maintenance_public"
  ON public.system_settings FOR SELECT
  TO anon, authenticated
  USING (key = 'maintenance_mode');

CREATE POLICY "system_settings_select_active_staff"
  ON public.system_settings FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    AND key NOT LIKE 'db_cleanup_%'
  );

CREATE POLICY "system_settings_select_admin"
  ON public.system_settings FOR SELECT
  TO authenticated
  USING (public.is_admin_staff());

-- gangs & families: active staff only
CREATE POLICY "gangs_select_active_staff"
  ON public.gangs FOR SELECT
  TO authenticated
  USING (public.is_active_staff());

CREATE POLICY "families_select_active_staff"
  ON public.families FOR SELECT
  TO authenticated
  USING (public.is_active_staff());

-- audit_logs: admins only
CREATE POLICY "audit_logs_select_admin"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (public.is_admin_staff());

-- Optional legacy tables: admins only
DO $$
BEGIN
  IF to_regclass('public.accounting_logs') IS NOT NULL THEN
    CREATE POLICY "accounting_logs_select_admin"
      ON public.accounting_logs FOR SELECT
      TO authenticated
      USING (public.is_admin_staff());
  END IF;

  IF to_regclass('public.inventory_logs') IS NOT NULL THEN
    CREATE POLICY "inventory_logs_select_admin"
      ON public.inventory_logs FOR SELECT
      TO authenticated
      USING (public.is_admin_staff());
  END IF;
END $$;

COMMIT;
