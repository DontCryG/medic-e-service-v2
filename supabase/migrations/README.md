# Supabase Migrations — Deployment Guide

All schema constraints, indexes, Realtime publications, and Zero-Trust RLS policies are managed as ordered, idempotent migrations in this directory.

## Rollout Order (Important)

1. **Deploy the updated Rust Backend & Frontend first** (so zero browser requests attempt direct Supabase writes).
2. **Pre-flight duplicate check** in Supabase SQL Editor before applying `20261128000100_constraints_and_indexes.sql`:
   ```sql
   -- Must return 0 rows each before creating partial unique indexes:
   SELECT discord_id, count(*) FROM public.duty_logs
   WHERE status IN ('on_duty', 'on_break') GROUP BY 1 HAVING count(*) > 1;

   SELECT discord_id FROM public.queue_status WHERE status = 'queued';

   SELECT discord_id, (clock_in AT TIME ZONE 'Asia/Bangkok')::date, count(*)
   FROM public.duty_logs WHERE duty_type = 'queue_manager_bonus'
   GROUP BY 1, 2 HAVING count(*) > 1;

   -- Must return 0 rows each before creating case-insensitive unique name indexes:
   SELECT lower(btrim(name)), count(*) FROM public.positions GROUP BY 1 HAVING count(*) > 1;
   SELECT lower(btrim(name)), count(*) FROM public.gangs GROUP BY 1 HAVING count(*) > 1;
   SELECT lower(btrim(name)), count(*) FROM public.families GROUP BY 1 HAVING count(*) > 1;
   ```
3. **Apply migrations** via Supabase CLI (`supabase db push`) or in order via SQL Editor:
   - `20261128000100_constraints_and_indexes.sql`
   - `20261128000200_full_rls_lockdown.sql`
   - `20261218000100_hardening_and_validation.sql` (moves RLS helpers to `private`, consolidates `system_settings` SELECT policies, pins `search_path`, indexes legacy FK columns, and validates the 6 CHECK constraints)
   - `20261225000100_personnel_history_and_rehire.sql` (adds `users.rehire_*` columns, `personnel_history` table with RLS/Realtime, and baseline backfill)
4. **Regenerate TypeScript database types** after pushing:
   ```bash
   supabase gen types typescript --linked > src/lib/database.types.ts
   ```
5. **(Standalone reference)** If applying only the first two migrations manually, validate historical data constraints after verifying legacy rows (already included in `20261218000100_hardening_and_validation.sql`):
   ```sql
   ALTER TABLE public.duty_logs VALIDATE CONSTRAINT chk_duty_logs_status;
   ALTER TABLE public.duty_logs VALIDATE CONSTRAINT chk_duty_logs_non_negative;
   ALTER TABLE public.queue_status VALIDATE CONSTRAINT chk_queue_status_value;
   ALTER TABLE public.leave_requests VALIDATE CONSTRAINT chk_leave_requests_valid;
   ALTER TABLE public.positions VALIDATE CONSTRAINT chk_positions_non_negative;
   ALTER TABLE public.users VALIDATE CONSTRAINT chk_users_role;
   ```
