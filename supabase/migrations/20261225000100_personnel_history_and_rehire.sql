-- ============================================================================
-- Migration 0004: Personnel Approval, Rehire Requests & Permanent History
-- ============================================================================
-- Adds:
--   1. `users.rehire_requested_at` & `users.rehire_reason` for resigned staff
--      submitting a return-to-work request from the Portal.
--   2. `public.personnel_history` table (never purged by db_cleaner) to record
--      registrations, approvals, rejections, role/position changes,
--      resignations (with reasons), and rehire workflows.
--   3. RLS (read-only for authenticated admins & self active staff), Realtime
--      publication, covering indexes, and idempotent baseline backfill.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Rehire request tracking columns on public.users
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS rehire_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rehire_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_users_pending_rehire
  ON public.users (rehire_requested_at DESC)
  WHERE role = 'resigned' AND rehire_requested_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Permanent Personnel Lifecycle History table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.personnel_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  discord_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  previous_role TEXT,
  new_role TEXT,
  previous_position_id UUID REFERENCES public.positions(id) ON DELETE SET NULL,
  previous_position_name TEXT,
  new_position_id UUID REFERENCES public.positions(id) ON DELETE SET NULL,
  new_position_name TEXT,
  reason TEXT,
  actor_discord_id TEXT,
  actor_name TEXT,
  source_leave_id UUID REFERENCES public.leave_requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_personnel_history_event_type CHECK (
    event_type IN (
      'registered',
      'approved',
      'rejected',
      'role_changed',
      'resigned',
      'rehire_requested',
      'rehired',
      'rehire_rejected'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_personnel_history_user_created
  ON public.personnel_history (discord_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personnel_history_event_created
  ON public.personnel_history (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personnel_history_prev_pos
  ON public.personnel_history (previous_position_id);

CREATE INDEX IF NOT EXISTS idx_personnel_history_new_pos
  ON public.personnel_history (new_position_id);

CREATE INDEX IF NOT EXISTS idx_personnel_history_source_leave
  ON public.personnel_history (source_leave_id);

-- ----------------------------------------------------------------------------
-- 3. Zero-Trust RLS & Realtime Publication
-- ----------------------------------------------------------------------------
ALTER TABLE public.personnel_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "personnel_history_select_own_or_admin" ON public.personnel_history;
CREATE POLICY "personnel_history_select_own_or_admin"
  ON public.personnel_history FOR SELECT
  TO authenticated
  USING (
    (SELECT private.is_admin_staff())
    OR (
      (SELECT private.is_active_staff())
      AND discord_id = (SELECT private.current_discord_id())
    )
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'personnel_history'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.personnel_history;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Idempotent Backfill for Existing Personnel & Resignations
-- ----------------------------------------------------------------------------
INSERT INTO public.personnel_history (
  discord_id,
  event_type,
  new_role,
  reason,
  actor_discord_id,
  actor_name,
  created_at
)
SELECT
  u.discord_id,
  'registered',
  'user',
  'ลงทะเบียนเข้าสู่ระบบ',
  u.discord_id,
  u.ic_name,
  u.created_at
FROM public.users u
WHERE NOT EXISTS (
  SELECT 1 FROM public.personnel_history ph
  WHERE ph.discord_id = u.discord_id AND ph.event_type = 'registered'
);

INSERT INTO public.personnel_history (
  discord_id,
  event_type,
  previous_role,
  new_role,
  new_position_id,
  new_position_name,
  reason,
  created_at
)
SELECT
  u.discord_id,
  'approved',
  'user',
  u.role,
  u.position_id,
  p.name,
  'ข้อมูลบุคลากรเดิมในระบบ',
  u.created_at
FROM public.users u
LEFT JOIN public.positions p ON p.id = u.position_id
WHERE lower(trim(u.role)) NOT IN ('user', 'resigned')
  AND NOT EXISTS (
    SELECT 1 FROM public.personnel_history ph
    WHERE ph.discord_id = u.discord_id AND ph.event_type IN ('approved', 'rehired')
  );

INSERT INTO public.personnel_history (
  discord_id,
  event_type,
  new_role,
  reason,
  actor_name,
  source_leave_id,
  created_at
)
SELECT
  lr.discord_id,
  'resigned',
  'resigned',
  CASE
    WHEN lr.admin_comment IS NOT NULL AND btrim(lr.admin_comment) <> ''
      THEN lr.reason || ' (หมายเหตุแอดมิน: ' || lr.admin_comment || ')'
    ELSE lr.reason
  END,
  lr.approved_by,
  lr.id,
  lr.created_at
FROM public.leave_requests lr
WHERE lr.leave_type = 'resign'
  AND lr.status = 'approved'
  AND NOT EXISTS (
    SELECT 1 FROM public.personnel_history ph
    WHERE ph.source_leave_id = lr.id
  );

INSERT INTO public.personnel_history (
  discord_id,
  event_type,
  new_role,
  reason,
  created_at
)
SELECT
  u.discord_id,
  'resigned',
  'resigned',
  'สถานะพ้นสภาพเดิมในระบบ',
  u.created_at
FROM public.users u
WHERE lower(trim(u.role)) = 'resigned'
  AND NOT EXISTS (
    SELECT 1 FROM public.personnel_history ph
    WHERE ph.discord_id = u.discord_id AND ph.event_type = 'resigned'
  );

COMMIT;
