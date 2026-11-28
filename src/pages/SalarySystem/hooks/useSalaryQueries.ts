import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/api';
import { fetchAllRows } from '@/utils/supabasePagination';
import { useAuthStore } from '@/store/authStore';
import { calculateSalary, type SalaryResult } from '../utils/salaryCalculations';

export const salaryKeys = {
  all: ['salary'],
  summary: (startDate: Date | null, endDate: Date | null) => [
    ...salaryKeys.all,
    'summary',
    startDate ? startDate.toISOString() : 'none',
    endDate ? endDate.toISOString() : 'none',
  ],
};

export function useSalaryData(startDate: Date | null, endDate: Date | null) {
  const { user } = useAuthStore();
  return useQuery({
    enabled: !!user && !!startDate && !!endDate,
    queryKey: salaryKeys.summary(startDate, endDate),
    queryFn: async (): Promise<SalaryResult[]> => {
      if (!startDate || !endDate) return [];
      // 1. Try High-Performance Rust Backend first
      try {
        const data = await api.salary.calculate(startDate.toISOString(), endDate.toISOString());
        if (data?.results) {
          return data.results;
        }
      } catch (err) {
        console.warn('Rust backend salary calculation failed, using fallback:', err);
      }

      // 2. Client-side fallback for resilience (parallelized)
      const startIso = startDate.toISOString();
      const endIso = endDate.toISOString();
      const startDayStr = format(startDate, 'yyyy-MM-dd');
      const endDayStr = format(endDate, 'yyyy-MM-dd');

      const [users, logs, leaveLogs, queueLogs, settings] = await Promise.all([
        fetchAllRows(
          supabase
            .from('users')
            .select(`
              discord_id,
              ic_name,
              positions (
                name,
                rank,
                oc_rate,
                ic_rate
              )
            `)
            .not('role', 'in', '("user","resigned")'),
          1000,
          { orderBy: 'discord_id' }
        ),
        fetchAllRows(
          supabase
            .from('duty_logs')
            .select('*')
            .gte('clock_in', startIso)
            .lte('clock_in', endIso)
            .eq('status', 'completed')
        ),
        fetchAllRows(
          supabase
            .from('leave_requests')
            .select('*')
            .lte('start_date', endDayStr)
            .gte('end_date', startDayStr)
        ),
        fetchAllRows(
          supabase
            .from('queue_manager_logs')
            .select('*')
            .gte('start_time', startIso)
            .lte('start_time', endIso)
        ),
        fetchAllRows(
          supabase.from('system_settings').select('*'),
          1000,
          { orderBy: 'key' }
        ),
      ]);

      const settingsMap = (settings || []).reduce((acc: any, s: any) => {
        acc[s.key] = s.type === 'number' ? Number(s.value) : s.value;
        return acc;
      }, {});

      const typedUsers = users.map((u: any) => ({
        ...u,
        positions: Array.isArray(u.positions) ? u.positions[0] : u.positions
      }));

      return calculateSalary(
        typedUsers as any,
        logs || [],
        leaveLogs || [],
        [],
        queueLogs || [],
        settingsMap
      );
    },
    staleTime: 60 * 1000,
  });
}

export function useUserDutyLogs(discordId: string | null, startDate: Date | null, endDate: Date | null) {
  return useQuery({
    queryKey: [
      ...salaryKeys.all,
      'userDutyLogs',
      discordId,
      startDate ? startDate.toISOString() : 'none',
      endDate ? endDate.toISOString() : 'none',
    ],
    queryFn: async () => {
      if (!discordId || !startDate || !endDate) return [];
      const query = supabase
        .from('duty_logs')
        .select('*')
        .eq('discord_id', discordId)
        .eq('status', 'completed')
        .gte('clock_in', startDate.toISOString())
        .lte('clock_in', endDate.toISOString())
        .order('clock_in', { ascending: false });

      return fetchAllRows(query, 1000, { skipDefaultOrder: true });
    },
    enabled: !!discordId && !!startDate && !!endDate,
  });
}
