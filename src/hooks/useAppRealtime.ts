import { useEffect } from 'react';
import { useQueryClient, QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { dutyKeys } from '@/pages/DutySystem/hooks/useDutyQueries';
import { useAuthStore } from '@/store/authStore';
import {
  FORCE_RELOAD_SETTING_KEY,
  handleForceReloadValue,
  recordInitialForceReloadBaseline,
} from '@/utils/forceReload';
import { create } from 'zustand';

interface RealtimeStore {
  isConnected: boolean;
  setIsConnected: (connected: boolean) => void;
}

export const useRealtimeStore = create<RealtimeStore>((set) => ({
  isConnected: false,
  setIsConnected: (connected: boolean) => set({ isConnected: connected }),
}));

// Singleton channel references & serialized lifecycle state
type RealtimeChannel = ReturnType<typeof supabase.channel>;
let dutyQueueChannel: RealtimeChannel | null = null;
let usersAuthChannel: RealtimeChannel | null = null;
let operationsChannel: RealtimeChannel | null = null;
let activeQueryClient: QueryClient | null = null;
let lifecycleQueue: Promise<void> = Promise.resolve();
let lifecycleGen = 0;
let isTearingDown = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let queueInvalidateTimer: ReturnType<typeof setTimeout> | null = null;

function clearQueueInvalidateTimer() {
  if (queueInvalidateTimer !== null) {
    clearTimeout(queueInvalidateTimer);
    queueInvalidateTimer = null;
  }
}

function scheduleQueueUsersInvalidate() {
  if (!activeQueryClient) return;
  if (activeQueryClient.isMutating({ mutationKey: ['queue'] }) > 0) {
    return;
  }
  clearQueueInvalidateTimer();
  queueInvalidateTimer = setTimeout(() => {
    queueInvalidateTimer = null;
    if (!activeQueryClient) return;
    if (activeQueryClient.isMutating({ mutationKey: ['queue'] }) > 0) {
      return;
    }
    activeQueryClient.invalidateQueries({ queryKey: ['queue_users'] });
  }, 150);
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(queryClient: QueryClient) {
  if (isTearingDown || reconnectTimer !== null || !useAuthStore.getState().user) {
    return;
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!isTearingDown && useAuthStore.getState().user) {
      void initGlobalRealtimeChannels(queryClient);
    }
  }, 3000);
}

function enqueueLifecycle(task: () => Promise<void>): Promise<void> {
  const next = lifecycleQueue.then(task, task);
  lifecycleQueue = next.catch(() => {});
  return next;
}

function teardownGlobalRealtimeChannels(): Promise<void> {
  const gen = ++lifecycleGen;
  clearReconnectTimer();
  clearQueueInvalidateTimer();

  return enqueueLifecycle(async () => {
    if (gen !== lifecycleGen) return;
    isTearingDown = true;
    try {
      const channelsToRemove = new Set<RealtimeChannel>();
      for (const ch of [dutyQueueChannel, usersAuthChannel, operationsChannel]) {
        if (ch) channelsToRemove.add(ch);
      }
      for (const ch of supabase.getChannels()) {
        if (
          ch.topic === 'realtime:rt_duty_queue' ||
          ch.topic === 'realtime:rt_users_auth' ||
          ch.topic === 'realtime:rt_operations'
        ) {
          channelsToRemove.add(ch);
        }
      }

      dutyQueueChannel = null;
      usersAuthChannel = null;
      operationsChannel = null;
      useRealtimeStore.getState().setIsConnected(false);

      await Promise.all(Array.from(channelsToRemove, (ch) => supabase.removeChannel(ch)));
    } finally {
      isTearingDown = false;
    }
  });
}

async function ensureChannel(
  name: string,
  current: RealtimeChannel | null,
  expectedGen: number,
  buildChannel: () => RealtimeChannel
): Promise<RealtimeChannel | null> {
  if (expectedGen !== lifecycleGen) return current;

  const topic = `realtime:${name}`;
  const existing =
    current ?? supabase.getChannels().find((c) => c.topic === topic) ?? null;

  if (existing && (existing.state === 'joined' || existing.state === 'joining')) {
    return existing;
  }

  // Must finish removing any stale channel with the same topic BEFORE creating
  // a replacement; otherwise RealtimeClient._remove filters by topic name and
  // tears down the newly created channel mid-handshake.
  if (existing) {
    await supabase.removeChannel(existing);
    if (expectedGen !== lifecycleGen) return null;
  }

  return buildChannel();
}

export function initGlobalRealtimeChannels(queryClient: QueryClient): Promise<void> {
  activeQueryClient = queryClient;
  const expectedGen = lifecycleGen;

  return enqueueLifecycle(async () => {
    if (expectedGen !== lifecycleGen) return;

    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (expectedGen !== lifecycleGen) return;
    if (!session?.access_token) {
      useRealtimeStore.getState().setIsConnected(false);
      return;
    }

    await supabase.realtime.setAuth(session.access_token);
    if (expectedGen !== lifecycleGen) return;

    const invalidate = (queryKey: readonly unknown[]) => {
      if (activeQueryClient) {
        activeQueryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
    };

    // 1. Duty & Queue Channel
    dutyQueueChannel = await ensureChannel('rt_duty_queue', dutyQueueChannel, expectedGen, () =>
      supabase
        .channel('rt_duty_queue')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'duty_logs' }, () => {
          invalidate(dutyKeys.all);
          scheduleQueueUsersInvalidate();
          invalidate(['salary']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'queue_status' }, () => {
          scheduleQueueUsersInvalidate();
        })
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'queue_manager_logs' },
          () => {
            scheduleQueueUsersInvalidate();
            invalidate(['salary']);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'system_settings' },
          (payload) => {
            invalidate(['system_settings']);
            scheduleQueueUsersInvalidate();
            const row = payload.new as { key?: string; value?: string } | undefined;
            if (row?.key === FORCE_RELOAD_SETTING_KEY && row.value) {
              handleForceReloadValue(
                row.value,
                'realtime',
                useAuthStore.getState().user?.discord_id
              );
            }
          }
        )
        .subscribe((status, err) => {
          if (isTearingDown) return;
          const isSubscribed = status === 'SUBSCRIBED';
          useRealtimeStore.getState().setIsConnected(isSubscribed);
          if (isSubscribed) {
            clearReconnectTimer();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            if (err) console.warn('[Realtime] duty_queue reconnecting:', err.message);
            scheduleReconnect(queryClient);
          }
        })
    );

    // 2. Users & Positions & Notifications Channel
    usersAuthChannel = await ensureChannel('rt_users_auth', usersAuthChannel, expectedGen, () =>
      supabase
        .channel('rt_users_auth')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'users' },
          async (payload) => {
            invalidate(['users']);
            scheduleQueueUsersInvalidate();
            invalidate(['salary']);

            const { user: currentUser } = useAuthStore.getState();
            if (
              currentUser &&
              payload.new &&
              (payload.new as any).discord_id === currentUser.discord_id
            ) {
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
                  position: Array.isArray(data.positions) ? data.positions[0] : data.positions,
                });
              }
            }
          }
        )
        .on('postgres_changes', { event: '*', schema: 'public', table: 'positions' }, () => {
          invalidate(['positions']);
          invalidate(['salary']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
          invalidate(['notifications']);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'personnel_history' }, () => {
          invalidate(['personnel_history']);
        })
        .subscribe((status) => {
          if (!isTearingDown && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
            scheduleReconnect(queryClient);
          }
        })
    );

    // 3. Operations Channel (Leave)
    operationsChannel = await ensureChannel('rt_operations', operationsChannel, expectedGen, () =>
      supabase
        .channel('rt_operations')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests' }, () => {
          invalidate(['leaves']);
          invalidate(['salary']);
        })
        .subscribe((status) => {
          if (!isTearingDown && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
            scheduleReconnect(queryClient);
          }
        })
    );
  });
}

/**
 * Enterprise Consolidated Realtime Manager
 * Runs persistent multiplexed domain-scoped channels while authenticated.
 */
export function useAppRealtime() {
  const queryClient = useQueryClient();
  const userDiscordId = useAuthStore((s) => s.user?.discord_id ?? null);

  useEffect(() => {
    if (!userDiscordId) {
      void teardownGlobalRealtimeChannels();
      return;
    }

    void initGlobalRealtimeChannels(queryClient);

    const checkForceReload = async (isInitial: boolean) => {
      try {
        const { data } = await supabase
          .from('system_settings')
          .select('value')
          .eq('key', FORCE_RELOAD_SETTING_KEY)
          .maybeSingle();
        if (isInitial) {
          recordInitialForceReloadBaseline(data?.value ?? null);
        } else if (data?.value) {
          handleForceReloadValue(
            data.value,
            'poll',
            useAuthStore.getState().user?.discord_id
          );
        }
      } catch {
        // ignore transient network errors
      }
    };
    void checkForceReload(true);

    let recheckTimer: ReturnType<typeof setTimeout> | null = null;
    const handleRecheck = () => {
      if (recheckTimer !== null) clearTimeout(recheckTimer);
      recheckTimer = setTimeout(() => {
        recheckTimer = null;
        void initGlobalRealtimeChannels(queryClient);
        void checkForceReload(false);
        queryClient.invalidateQueries({ queryKey: dutyKeys.all });
        queryClient.invalidateQueries({ queryKey: ['queue_users'] });
        queryClient.invalidateQueries({ queryKey: ['notifications'] });
      }, 400);
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.access_token) {
        void supabase.realtime.setAuth(session.access_token).then(() => {
          void initGlobalRealtimeChannels(queryClient);
        });
      }
    });

    window.addEventListener('online', handleRecheck);
    window.addEventListener('focus', handleRecheck);

    return () => {
      if (recheckTimer !== null) clearTimeout(recheckTimer);
      subscription.unsubscribe();
      window.removeEventListener('online', handleRecheck);
      window.removeEventListener('focus', handleRecheck);
    };
  }, [queryClient, userDiscordId]);
}
