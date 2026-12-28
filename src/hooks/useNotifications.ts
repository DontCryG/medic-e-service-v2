import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/api';
import { useAuthStore } from '@/store/authStore';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { playNotificationSound } from '@/utils/sound';
import { showToastInfo } from '@/utils/alert';
import { isAdmin as checkIsAdmin } from '@/utils/permissions';

export interface AppNotification {
  id: string;
  created_at: string;
  discord_id: string;
  title: string;
  message: string;
  type: string;
  link: string | null;
  is_read: boolean;
}

export function useNotifications() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const isAdmin = checkIsAdmin(user?.role);

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications', user?.discord_id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .in('discord_id', isAdmin ? [user!.discord_id, 'ALL_ADMINS'] : [user!.discord_id])
        .order('created_at', { ascending: false })
        .limit(50);
        
      if (error) throw error;
      return data as AppNotification[];
    },
    refetchInterval: false // Realtime updates multiplexed via useAppRealtime
  });

  const unreadCount = notifications.filter(n => !n.is_read).length;

  // Track latest notification to trigger sound
  const [latestNotifId, setLatestNotifId] = useState<string | null>(null);

  useEffect(() => {
    if (notifications.length > 0) {
      const topNotif = notifications[0];
      if (latestNotifId !== null && topNotif.id !== latestNotifId) {
        if (!topNotif.is_read) {
          playNotificationSound();
          showToastInfo(topNotif.title, topNotif.message);
        }
      }
      setLatestNotifId(topNotif.id);
    }
  }, [notifications, latestNotifId]);

  const { mutate: markAsRead } = useMutation({
    mutationFn: async (id: string) => {
      await api.notifications.markRead(id);
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['notifications', user?.discord_id] });
      const previous = queryClient.getQueryData<AppNotification[]>(['notifications', user?.discord_id]);
      if (previous) {
        queryClient.setQueryData<AppNotification[]>(
          ['notifications', user?.discord_id],
          previous.map(n => n.id === id ? { ...n, is_read: true } : n)
        );
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['notifications', user?.discord_id], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.discord_id] });
    }
  });

  const { mutate: markAllAsRead } = useMutation({
    mutationFn: async () => {
      await api.notifications.markAllRead();
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications', user?.discord_id] });
      const previous = queryClient.getQueryData<AppNotification[]>(['notifications', user?.discord_id]);
      if (previous) {
        queryClient.setQueryData<AppNotification[]>(
          ['notifications', user?.discord_id],
          previous.map(n => ({ ...n, is_read: true }))
        );
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['notifications', user?.discord_id], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.discord_id] });
    }
  });

  const { mutate: deleteNotification } = useMutation({
    mutationFn: async (id: string) => {
      await api.notifications.delete(id);
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['notifications', user?.discord_id] });
      const previous = queryClient.getQueryData<AppNotification[]>(['notifications', user?.discord_id]);
      if (previous) {
        queryClient.setQueryData<AppNotification[]>(
          ['notifications', user?.discord_id],
          previous.filter(n => n.id !== id)
        );
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['notifications', user?.discord_id], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.discord_id] });
    }
  });

  const { mutate: deleteAllNotifications } = useMutation({
    mutationFn: async () => {
      await api.notifications.deleteAll();
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications', user?.discord_id] });
      const previous = queryClient.getQueryData<AppNotification[]>(['notifications', user?.discord_id]);
      if (previous) {
        queryClient.setQueryData<AppNotification[]>(['notifications', user?.discord_id], []);
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['notifications', user?.discord_id], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.discord_id] });
    }
  });

  return {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    deleteAllNotifications
  };
}
