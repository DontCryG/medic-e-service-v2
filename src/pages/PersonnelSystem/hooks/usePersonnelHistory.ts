import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Database } from '@/lib/database.types';

export type PersonnelHistoryRow = Database['public']['Tables']['personnel_history']['Row'];
export type ResignLeaveRow = Pick<
  Database['public']['Tables']['leave_requests']['Row'],
  'id' | 'discord_id' | 'start_date' | 'end_date' | 'reason' | 'status' | 'approved_by' | 'admin_comment' | 'created_at'
>;

export type TimelineEventType =
  | 'registered'
  | 'approved'
  | 'rejected'
  | 'role_changed'
  | 'resigned'
  | 'rehire_requested'
  | 'rehired'
  | 'rehire_rejected';

export interface TimelineEntry {
  id: string;
  event_type: TimelineEventType;
  previous_role: string | null;
  new_role: string | null;
  previous_position_name: string | null;
  new_position_name: string | null;
  reason: string | null;
  actor_name: string | null;
  created_at: string;
  leave_status?: string | null;
  leave_period?: string | null;
}

export interface MergedPersonnelHistory {
  entries: TimelineEntry[];
  approvedCount: number;
  resignedCount: number;
  rehiredCount: number;
}

const VALID_EVENT_TYPES = new Set<string>([
  'registered',
  'approved',
  'rejected',
  'role_changed',
  'resigned',
  'rehire_requested',
  'rehired',
  'rehire_rejected',
]);

function normalizeEventType(raw: string): TimelineEventType {
  return VALID_EVENT_TYPES.has(raw) ? (raw as TimelineEventType) : 'role_changed';
}

export function mergePersonnelTimeline(
  historyRows: PersonnelHistoryRow[],
  resignLeaves: ResignLeaveRow[]
): MergedPersonnelHistory {
  const leaveById = new Map<string, ResignLeaveRow>();
  for (const l of resignLeaves) {
    leaveById.set(l.id, l);
  }

  const linkedLeaveIds = new Set<string>();
  const entries: TimelineEntry[] = historyRows.map((row) => {
    const linkedLeave = row.source_leave_id ? leaveById.get(row.source_leave_id) : undefined;
    if (row.source_leave_id) {
      linkedLeaveIds.add(row.source_leave_id);
    }
    return {
      id: row.id,
      event_type: normalizeEventType(row.event_type),
      previous_role: row.previous_role,
      new_role: row.new_role,
      previous_position_name: row.previous_position_name,
      new_position_name: row.new_position_name,
      reason: row.reason,
      actor_name: row.actor_name,
      created_at: row.created_at,
      leave_status: linkedLeave?.status ?? null,
      leave_period: linkedLeave ? `${linkedLeave.start_date} – ${linkedLeave.end_date}` : null,
    };
  });

  // Include any unlinked resignation leave requests (e.g. pending/rejected or legacy)
  for (const leave of resignLeaves) {
    if (linkedLeaveIds.has(leave.id)) continue;
    if (leave.status === 'approved') {
      const combinedReason = leave.admin_comment?.trim()
        ? `${leave.reason} (หมายเหตุแอดมิน: ${leave.admin_comment.trim()})`
        : leave.reason;
      entries.push({
        id: `leave-${leave.id}`,
        event_type: 'resigned',
        previous_role: null,
        new_role: 'resigned',
        previous_position_name: null,
        new_position_name: null,
        reason: combinedReason,
        actor_name: leave.approved_by,
        created_at: leave.created_at,
        leave_status: leave.status,
        leave_period: `${leave.start_date} – ${leave.end_date}`,
      });
    }
  }

  entries.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  let approvedCount = 0;
  let resignedCount = 0;
  let rehiredCount = 0;
  for (const entry of entries) {
    if (entry.event_type === 'approved') approvedCount += 1;
    if (entry.event_type === 'resigned') resignedCount += 1;
    if (entry.event_type === 'rehired') rehiredCount += 1;
  }

  return { entries, approvedCount, resignedCount, rehiredCount };
}

export function usePersonnelHistory(discordId?: string | null) {
  return useQuery({
    queryKey: ['personnel_history', discordId],
    enabled: Boolean(discordId),
    staleTime: 15 * 1000,
    queryFn: async () => {
      if (!discordId) {
        return { entries: [], approvedCount: 0, resignedCount: 0, rehiredCount: 0, resignLeaves: [] as ResignLeaveRow[] };
      }

      const [historyRes, leavesRes] = await Promise.all([
        supabase
          .from('personnel_history')
          .select('*')
          .eq('discord_id', discordId)
          .order('created_at', { ascending: false }),
        supabase
          .from('leave_requests')
          .select('id, discord_id, start_date, end_date, reason, status, approved_by, admin_comment, created_at')
          .eq('discord_id', discordId)
          .eq('leave_type', 'resign')
          .order('created_at', { ascending: false }),
      ]);

      if (historyRes.error) throw historyRes.error;
      if (leavesRes.error) throw leavesRes.error;

      const resignLeaves = (leavesRes.data || []) as ResignLeaveRow[];
      const merged = mergePersonnelTimeline(historyRes.data || [], resignLeaves);
      return { ...merged, resignLeaves };
    },
  });
}
