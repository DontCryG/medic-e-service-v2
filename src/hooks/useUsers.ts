import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

export function useUsersRealtime() {
  // Realtime changes are multiplexed globally by useAppRealtime
}

export function isPendingRegistration(userItem: { role?: string | null }): boolean {
  return userItem.role === 'user';
}

export function isPendingRehire(userItem: {
  role?: string | null;
  rehire_requested_at?: string | null;
}): boolean {
  return userItem.role === 'resigned' && Boolean(userItem.rehire_requested_at);
}

export const useUsers = (options?: { enabled?: boolean }) => {
  const { user } = useAuthStore();
  
  return useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('users')
        .select('*, positions(*)')
        .order('ic_name');
        
      if (error) throw error;
      
      // Filter out fake volunteer users (discord_id should be numeric 17-20 chars)
      const fetchedData = (data || []).filter(u => /^\d{17,20}$/.test(u.discord_id));
      
      const map = fetchedData.reduce((acc: Record<string, any>, userItem) => {
        acc[userItem.discord_id] = userItem;
        return acc;
      }, {});
      
      return { raw: fetchedData, map };
    },
    enabled: !!user && (options?.enabled ?? true),
    staleTime: 30 * 1000, 
    gcTime: 10 * 60 * 1000,
  });
};

export function usePendingPersonnelCounts(enabled: boolean) {
  const { data } = useUsers({ enabled });
  const raw = data?.raw ?? [];
  const pendingNewCount = enabled ? raw.filter(isPendingRegistration).length : 0;
  const pendingRehireCount = enabled ? raw.filter(isPendingRehire).length : 0;

  return {
    pendingNewCount,
    pendingRehireCount,
    totalPendingCount: pendingNewCount + pendingRehireCount,
  };
}
