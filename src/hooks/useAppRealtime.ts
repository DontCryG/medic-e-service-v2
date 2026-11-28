import { useEffect } from 'react';
import { useQueryClient, QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { dutyKeys } from '@/pages/DutySystem/hooks/useDutyQueries';
import { useAuthStore } from '@/store/authStore';
import { create } from 'zustand';

interface RealtimeStore {
  isConnected: boolean;
  setIsConnected: (connected: boolean) => void;
}

export const useRealtimeStore = create<RealtimeStore>((set) => ({
  isConnected: false,
  setIsConnected: (connected: boolean) => set({ isConnected: connected })
}));

// Singleton channel references & active query client
type RealtimeChannel = ReturnType<typeof supabase.channel>;
let dutyQueueChannel: RealtimeChannel | null = null;
let usersAuthChannel: RealtimeChannel | null = null;
let operationsChannel: RealtimeChannel | null = null;
let activeQueryClient: QueryClient | null = null;

function teardownGlobalRealtimeChannels() {
  for (const ch of [dutyQueueChannel, usersAuthChannel, operationsChannel]) {
    if (ch) {
      supabase.removeChannel(ch);
    }
  }
  dutyQueueChannel = null;
  usersAuthChannel = null;
  operationsChannel = null;
  useRealtimeStore.getState().setIsConnected(false);
}

export function initGlobalRealtimeChannels(queryClient: QueryClient) {
  activeQueryClient = queryClient;

  const invalidate = (queryKey: readonly unknown[]) => {
    if (activeQueryClient) {
      activeQueryClient.invalidateQueries({ queryKey: [...queryKey] });
    }
  };

  // 1. Duty & Queue Channel
  const existingDQ = supabase.getChannels().find(c => c.topic === 'realtime:rt_duty_queue');
  if (!dutyQueueChannel || (dutyQueueChannel.state !== 'joined' && dutyQueueChannel.state !== 'joining')) {
    if (existingDQ) {
      if (existingDQ.state === 'joined' || existingDQ.state === 'joining') {
        dutyQueueChannel = existingDQ;
      } else {
        supabase.removeChannel(existingDQ);
        dutyQueueChannel = null;
      }
    }
    if (!dutyQueueChannel || dutyQueueChannel.state === 'closed' || dutyQueueChannel.state === 'errored') {
      dutyQueueChannel = supabase
        .channel('rt_duty_queue')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'duty_logs' }, () => {
          invalidate(dutyKeys.all);
          invalidate(['queue_users']);
          invalidate(['salary']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'queue_status' }, () => {
          invalidate(['queue_users']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'queue_manager_logs' }, () => {
          invalidate(['queue_users']);
          invalidate(['salary']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'system_settings' }, () => {
          invalidate(['system_settings']);
          invalidate(['queue_users']);
        })
        .subscribe((status, err) => {
          const isSubscribed = status === 'SUBSCRIBED';
          useRealtimeStore.getState().setIsConnected(isSubscribed);
          if (err) console.warn('[Realtime] duty_queue error:', err);
        });
    }
  }

  // 2. Users & Positions & Notifications Channel
  const existingUA = supabase.getChannels().find(c => c.topic === 'realtime:rt_users_auth');
  if (!usersAuthChannel || (usersAuthChannel.state !== 'joined' && usersAuthChannel.state !== 'joining')) {
    if (existingUA) {
      if (existingUA.state === 'joined' || existingUA.state === 'joining') {
        usersAuthChannel = existingUA;
      } else {
        supabase.removeChannel(existingUA);
        usersAuthChannel = null;
      }
    }
    if (!usersAuthChannel || usersAuthChannel.state === 'closed' || usersAuthChannel.state === 'errored') {
      usersAuthChannel = supabase
        .channel('rt_users_auth')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, async (payload) => {
          invalidate(['users']);
          invalidate(['queue_users']);
          invalidate(['salary']);

          const { user: currentUser } = useAuthStore.getState();
          if (currentUser && payload.new && (payload.new as any).discord_id === currentUser.discord_id) {
            const { data } = await supabase
              .from('users')
              .select('*, positions(*)')
              .eq('discord_id', currentUser.discord_id)
              .maybeSingle();

            if (data) {
              useAuthStore.getState().login({
                discord_id: data.discord_id,
                ic_name: data.ic_name,
                ic_phone: data.ic_phone ?? currentUser.ic_phone,
                avatar_url: data.avatar_url ?? currentUser.avatar_url,
                position_id: data.position_id,
                role: data.role,
                position: Array.isArray(data.positions) ? data.positions[0] : data.positions
              });
            }
          }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'positions' }, () => {
          invalidate(['positions']);
          invalidate(['salary']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
          invalidate(['notifications']);
        })
        .subscribe();
    }
  }

  // 3. Operations Channel (Leave)
  const existingOp = supabase.getChannels().find(c => c.topic === 'realtime:rt_operations');
  if (!operationsChannel || (operationsChannel.state !== 'joined' && operationsChannel.state !== 'joining')) {
    if (existingOp) {
      if (existingOp.state === 'joined' || existingOp.state === 'joining') {
        operationsChannel = existingOp;
      } else {
        supabase.removeChannel(existingOp);
        operationsChannel = null;
      }
    }
    if (!operationsChannel || operationsChannel.state === 'closed' || operationsChannel.state === 'errored') {
      operationsChannel = supabase
        .channel('rt_operations')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests' }, () => {
          invalidate(['leaves']);
          invalidate(['salary']);
        })
        .subscribe();
    }
  }
}

/**
 * Enterprise Consolidated Realtime Manager
 * Runs persistent multiplexed domain-scoped channels while authenticated.
 */
export function useAppRealtime() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    if (!user) {
      teardownGlobalRealtimeChannels();
      return;
    }

    initGlobalRealtimeChannels(queryClient);

    // Reconnection watchdog on window focus or network recovery
    const handleRecheck = () => {
      initGlobalRealtimeChannels(queryClient);
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    };

    window.addEventListener('online', handleRecheck);
    window.addEventListener('focus', handleRecheck);

    return () => {
      window.removeEventListener('online', handleRecheck);
      window.removeEventListener('focus', handleRecheck);
    };
  }, [queryClient, user]);
}
