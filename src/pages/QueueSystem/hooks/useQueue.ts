import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useRealtimeStore } from '@/hooks/useAppRealtime';
import type { QueueUser, QueueStatus } from '../types';

export function sortQueueUsers(users: QueueUser[]): QueueUser[] {
  const getRank = (u: QueueUser) => {
    const s = u.status_record?.status;
    if (s === 'manager') return 1;
    if (s === 'unavailable') return 3;
    return 2;
  };

  const getJoinTime = (u: QueueUser) => {
    const ts = u.is_volunteer ? u.volunteer_added_at : u.clock_in;
    return ts ? new Date(ts).getTime() : 0;
  };

  return [...users].sort((a, b) => {
    const rankDiff = getRank(a) - getRank(b);
    if (rankDiff !== 0) return rankDiff;
    return getJoinTime(a) - getJoinTime(b);
  });
}

export function useQueue(currentUserId: string | undefined) {
  // Realtime updates for queue_status, duty_logs, and system_settings are multiplexed via useAppRealtime
  const realtimeConnected = useRealtimeStore((state) => state.isConnected);

  // Fetch active users (only on_duty doctors, excluding doctors on break)
  const { data: queueUsers = [], isLoading, error } = useQuery({
    queryKey: ['queue_users'],
    queryFn: async () => {
      const [dutyLogsRes, volsRes, queueStatusesRes] = await Promise.all([
        supabase
          .from('duty_logs')
          .select(`
            id, discord_id, status, clock_in, last_break_start, total_break_minutes,
            users (
              ic_name,
              avatar_url,
              positions (
                name,
                rank
              )
            )
          `)
          .eq('status', 'on_duty')
          .order('clock_in', { ascending: true }),
        supabase
          .from('system_settings')
          .select('value')
          .eq('key', 'queue_volunteers')
          .maybeSingle(),
        supabase.from('queue_status').select('*'),
      ]);

      if (dutyLogsRes.error) throw dutyLogsRes.error;
      if (volsRes.error) throw volsRes.error;
      if (queueStatusesRes.error) throw queueStatusesRes.error;

      const dutyLogs = dutyLogsRes.data || [];
      const statusMap = new Map<string, QueueStatus>(
        (queueStatusesRes.data || []).map((s) => [s.discord_id, s as QueueStatus])
      );

      // Parse volunteers
      let volunteers: any[] = [];
      if (volsRes.data?.value) {
        try {
          volunteers = JSON.parse(volsRes.data.value);
        } catch {
          volunteers = [];
        }
      }

      // Map normal users
      const staffUsers: QueueUser[] = dutyLogs.map((log) => {
        const anyUser = log.users as any;
        return {
          discord_id: log.discord_id,
          ic_name: anyUser?.ic_name || 'Unknown',
          avatar_url: anyUser?.avatar_url || null,
          is_current_user: log.discord_id === currentUserId,
          clock_in: log.clock_in,
          status_record: statusMap.get(log.discord_id) || null,
        };
      });

      // Map volunteers
      const volunteerUsers: QueueUser[] = volunteers.map((v: any) => {
        let addedAt = v.added_at;
        if (!addedAt) {
          const match = v.id?.match(/vol_(\d+)_/);
          if (match) {
            addedAt = new Date(parseInt(match[1], 10)).toISOString();
          } else {
            addedAt = new Date().toISOString();
          }
        }

        return {
          discord_id: v.id,
          ic_name: v.name + ' (อาสา)',
          avatar_url: null,
          is_current_user: false,
          is_volunteer: true,
          volunteer_added_at: addedAt,
          status_record: {
            discord_id: v.id,
            status: v.status ?? null,
            manager_start_time: null,
            remark: null,
            updated_at: addedAt,
          },
        };
      });

      return sortQueueUsers([...staffUsers, ...volunteerUsers]);
    },
    enabled: !!currentUserId,
    refetchInterval: realtimeConnected ? 60_000 : 15_000,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  return { queueUsers, isLoading, error, realtimeConnected };
}
