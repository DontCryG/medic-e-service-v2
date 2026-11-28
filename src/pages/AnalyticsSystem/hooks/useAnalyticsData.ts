import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/api';
import { fetchAllRows } from '@/utils/supabasePagination';
import { useAuthStore } from '@/store/authStore';
import { calculateSalary } from '@/pages/SalarySystem/utils/salaryCalculations';
import type { DateRangePreset, AnalyticsSummary } from '../types';
import { 
  getDateRangeFromPreset, 
  computeHeatmapMatrix, 
  computeTrendData, 
  computePositionBreakdown, 
  computeExecutiveKPIs 
} from '../utils/analyticsCalculations';

export const analyticsKeys = {
  all: ['analytics'] as const,
  summary: (preset: string, startIso: string, endIso: string) => 
    [...analyticsKeys.all, 'summary', preset, startIso, endIso] as const,
};

export function useAnalyticsData(
  preset: DateRangePreset,
  customStart?: Date,
  customEnd?: Date
) {
  const { user } = useAuthStore();
  const { current, previous } = getDateRangeFromPreset(preset, customStart, customEnd);

  return useQuery({
    enabled: !!user,
    queryKey: analyticsKeys.summary(preset, current.start.toISOString(), current.end.toISOString()),
    staleTime: 60 * 1000, // 1 minute fresh cache
    queryFn: async (): Promise<AnalyticsSummary> => {
      // 1. Try High-Performance Rust Backend first
      try {
        const data = await api.analytics.summary(current.start.toISOString(), current.end.toISOString());
        if (data) {
          return {
            ...data,
            dateRange: {
              startDate: new Date(data.dateRange.startDate),
              endDate: new Date(data.dateRange.endDate),
              daysCount: data.dateRange.daysCount,
            }
          };
        }
      } catch (err) {
        console.warn('Rust backend analytics failed, using client-side fallback:', err);
      }

      // 2. Client-side fallback for resilience (all 8 queries in parallel)
      const curStartIso = current.start.toISOString();
      const curEndIso = current.end.toISOString();
      const prevStartIso = previous.start.toISOString();
      const prevEndIso = previous.end.toISOString();
      const curStartDay = format(current.start, 'yyyy-MM-dd');
      const curEndDay = format(current.end, 'yyyy-MM-dd');
      const prevStartDay = format(previous.start, 'yyyy-MM-dd');
      const prevEndDay = format(previous.end, 'yyyy-MM-dd');

      const [
        users,
        settingsRows,
        currentLogs,
        currentLeave,
        currentQueue,
        prevLogs,
        prevLeave,
        prevQueue,
      ] = await Promise.all([
        fetchAllRows(
          supabase
            .from('users')
            .select(`
              discord_id,
              ic_name,
              role,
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
          supabase.from('system_settings').select('*'),
          1000,
          { orderBy: 'key' }
        ),
        fetchAllRows(
          supabase
            .from('duty_logs')
            .select('*')
            .eq('status', 'completed')
            .gte('clock_in', curStartIso)
            .lte('clock_in', curEndIso)
        ),
        fetchAllRows(
          supabase
            .from('leave_requests')
            .select('*')
            .lte('start_date', curEndDay)
            .gte('end_date', curStartDay)
        ),
        fetchAllRows(
          supabase
            .from('queue_manager_logs')
            .select('*')
            .gte('start_time', curStartIso)
            .lte('start_time', curEndIso)
        ),
        fetchAllRows(
          supabase
            .from('duty_logs')
            .select('*')
            .eq('status', 'completed')
            .gte('clock_in', prevStartIso)
            .lte('clock_in', prevEndIso)
        ),
        fetchAllRows(
          supabase
            .from('leave_requests')
            .select('*')
            .lte('start_date', prevEndDay)
            .gte('end_date', prevStartDay)
        ),
        fetchAllRows(
          supabase
            .from('queue_manager_logs')
            .select('*')
            .gte('start_time', prevStartIso)
            .lte('start_time', prevEndIso)
        ),
      ]);

      const settingsMap = (settingsRows || []).reduce((acc: any, s: any) => {
        acc[s.key] = s.type === 'number' ? Number(s.value) : s.value;
        return acc;
      }, {});

      // Format typed users for calculateSalary
      const typedUsers = (users || []).map((u: any) => ({
        ...u,
        positions: Array.isArray(u.positions) ? u.positions[0] : u.positions
      }));

      // Calculate Current Period Salaries
      const currentSalaryResults = calculateSalary(
        typedUsers as any,
        currentLogs || [],
        currentLeave || [],
        [],
        currentQueue || [],
        settingsMap
      );

      // Calculate Previous Period Salaries
      const prevSalaryResults = calculateSalary(
        typedUsers as any,
        prevLogs || [],
        prevLeave || [],
        [],
        prevQueue || [],
        settingsMap
      );

      // Calculate 7x24 Heatmap Matrix & Shortage Insights
      const { matrix: heatmapMatrix, insights } = computeHeatmapMatrix(
        currentLogs || [],
        current.start,
        current.end
      );

      // Calculate Trend Chart Points (Daily or Weekly)
      const trendData = computeTrendData(
        currentLogs || [],
        currentSalaryResults,
        current.start,
        current.end
      );

      // Calculate Position Budget Breakdown
      const positionBreakdown = computePositionBreakdown(
        currentSalaryResults,
        typedUsers
      );

      // Calculate Executive KPIs
      const kpis = computeExecutiveKPIs(
        currentSalaryResults,
        prevSalaryResults,
        typedUsers.length
      );

      const daysCount = Math.max(1, Math.round((current.end.getTime() - current.start.getTime()) / (1000 * 60 * 60 * 24)));

      return {
        kpis,
        heatmapMatrix,
        trendData,
        positionBreakdown,
        insights,
        dateRange: {
          startDate: current.start,
          endDate: current.end,
          daysCount
        }
      };
    }
  });
}
