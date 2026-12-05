import { useMutation, useQueryClient } from '@tanstack/react-query';
import { showErrorAlert } from '@/utils/alert';
import { api } from '@/lib/api';
import { sortQueueUsers } from './useQueue';
import type { QueueStatusType, QueueStatus, QueueUser } from '../types';

export const QUEUE_MUTATION_KEY = ['queue'] as const;

let latestQueueMutationId = 0;

export function applyOptimisticQueueStatus(
  users: QueueUser[],
  targetId: string,
  newStatus: QueueStatusType
): QueueUser[] {
  const nowIso = new Date().toISOString();

  const updated = users.map((u) => {
    if (u.discord_id === targetId) {
      const existing = u.status_record;
      const managerStart =
        newStatus === 'manager'
          ? existing?.status === 'manager' && existing.manager_start_time
            ? existing.manager_start_time
            : nowIso
          : null;

      return {
        ...u,
        status_record: {
          discord_id: targetId,
          status: newStatus,
          manager_start_time: managerStart,
          remark: existing?.remark ?? null,
          updated_at: nowIso,
        },
      };
    }

    if (newStatus === 'queued' && u.status_record?.status === 'queued') {
      return {
        ...u,
        status_record: {
          ...u.status_record,
          status: null,
          manager_start_time: null,
          updated_at: nowIso,
        },
      };
    }

    return u;
  });

  return sortQueueUsers(updated);
}

export function useQueueMutations() {
  const queryClient = useQueryClient();

  const updateStatusMutation = useMutation({
    mutationKey: [...QUEUE_MUTATION_KEY, 'status'],
    mutationFn: async ({
      discord_id,
      newStatus,
    }: {
      discord_id: string;
      newStatus: QueueStatusType;
      currentStatusRecord?: QueueStatus | null;
    }) => {
      await api.queue.updateStatus(newStatus, discord_id);
    },
    onMutate: async ({ discord_id, newStatus }) => {
      const mutationId = ++latestQueueMutationId;
      await queryClient.cancelQueries({ queryKey: ['queue_users'] });
      const previousUsers = queryClient.getQueryData<QueueUser[]>(['queue_users']);
      queryClient.setQueryData<QueueUser[]>(['queue_users'], (old) =>
        old ? applyOptimisticQueueStatus(old, discord_id, newStatus) : old
      );
      return { previousUsers, mutationId };
    },
    onError: (err: any, _vars, context) => {
      if (context?.previousUsers && context.mutationId === latestQueueMutationId) {
        queryClient.setQueryData(['queue_users'], context.previousUsers);
      }
      console.error('Failed to update status:', err);
      showErrorAlert('แจ้งเตือน', 'อัปเดตสถานะไม่สำเร็จ: ' + err.message);
    },
    onSettled: (_data, _err, _vars, context) => {
      if (!context || context.mutationId === latestQueueMutationId) {
        void queryClient.invalidateQueries({ queryKey: ['queue_users'] });
      }
    },
  });

  const updateRemarkMutation = useMutation({
    mutationKey: [...QUEUE_MUTATION_KEY, 'remark'],
    mutationFn: async ({ discord_id, remark }: { discord_id: string; remark: string }) => {
      await api.queue.updateRemark(remark, discord_id);
    },
    onMutate: async ({ discord_id, remark }) => {
      const mutationId = ++latestQueueMutationId;
      await queryClient.cancelQueries({ queryKey: ['queue_users'] });
      const previousUsers = queryClient.getQueryData<QueueUser[]>(['queue_users']);
      const trimmed = remark.trim();
      const nowIso = new Date().toISOString();

      queryClient.setQueryData<QueueUser[]>(['queue_users'], (old) =>
        old?.map((u) =>
          u.discord_id === discord_id
            ? {
                ...u,
                status_record: u.status_record
                  ? { ...u.status_record, remark: trimmed, updated_at: nowIso }
                  : {
                      discord_id,
                      status: null,
                      manager_start_time: null,
                      remark: trimmed,
                      updated_at: nowIso,
                    },
              }
            : u
        )
      );
      return { previousUsers, mutationId };
    },
    onError: (err: any, _vars, context) => {
      if (context?.previousUsers && context.mutationId === latestQueueMutationId) {
        queryClient.setQueryData(['queue_users'], context.previousUsers);
      }
      showErrorAlert('แจ้งเตือน', 'บันทึกหมายเหตุไม่สำเร็จ: ' + err.message);
    },
    onSettled: (_data, _err, _vars, context) => {
      if (!context || context.mutationId === latestQueueMutationId) {
        void queryClient.invalidateQueries({ queryKey: ['queue_users'] });
      }
    },
  });

  const addVolunteerMutation = useMutation({
    mutationKey: [...QUEUE_MUTATION_KEY, 'add_volunteer'],
    mutationFn: async (name: string) => {
      await api.queue.addVolunteer(name.trim());
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('แจ้งเตือน', 'เพิ่มแพทย์อาสาไม่สำเร็จ: ' + err.message);
    },
  });

  const updateVolunteerMutation = useMutation({
    mutationKey: [...QUEUE_MUTATION_KEY, 'volunteer_status'],
    mutationFn: async ({ id, newStatus }: { id: string; newStatus: QueueStatusType | null }) => {
      await api.queue.updateVolunteer(id, newStatus);
    },
    onMutate: async ({ id, newStatus }) => {
      const mutationId = ++latestQueueMutationId;
      await queryClient.cancelQueries({ queryKey: ['queue_users'] });
      const previousUsers = queryClient.getQueryData<QueueUser[]>(['queue_users']);
      queryClient.setQueryData<QueueUser[]>(['queue_users'], (old) =>
        old ? applyOptimisticQueueStatus(old, id, newStatus) : old
      );
      return { previousUsers, mutationId };
    },
    onError: (err: any, _vars, context) => {
      if (context?.previousUsers && context.mutationId === latestQueueMutationId) {
        queryClient.setQueryData(['queue_users'], context.previousUsers);
      }
      showErrorAlert('แจ้งเตือน', 'อัปเดตสถานะแพทย์อาสาไม่สำเร็จ: ' + err.message);
    },
    onSettled: (_data, _err, _vars, context) => {
      if (!context || context.mutationId === latestQueueMutationId) {
        void queryClient.invalidateQueries({ queryKey: ['queue_users'] });
      }
    },
  });

  const removeVolunteerMutation = useMutation({
    mutationKey: [...QUEUE_MUTATION_KEY, 'remove_volunteer'],
    mutationFn: async (id: string) => {
      await api.queue.removeVolunteer(id);
    },
    onMutate: async (id) => {
      const mutationId = ++latestQueueMutationId;
      await queryClient.cancelQueries({ queryKey: ['queue_users'] });
      const previousUsers = queryClient.getQueryData<QueueUser[]>(['queue_users']);
      queryClient.setQueryData<QueueUser[]>(['queue_users'], (old) =>
        old?.filter((u) => u.discord_id !== id)
      );
      return { previousUsers, mutationId };
    },
    onError: (err: any, _vars, context) => {
      if (context?.previousUsers && context.mutationId === latestQueueMutationId) {
        queryClient.setQueryData(['queue_users'], context.previousUsers);
      }
      showErrorAlert('แจ้งเตือน', 'ลบแพทย์อาสาไม่สำเร็จ: ' + err.message);
    },
    onSettled: (_data, _err, _vars, context) => {
      if (!context || context.mutationId === latestQueueMutationId) {
        void queryClient.invalidateQueries({ queryKey: ['queue_users'] });
      }
    },
  });

  return {
    updateStatus: updateStatusMutation.mutateAsync,
    updateRemark: updateRemarkMutation.mutateAsync,
    addVolunteer: addVolunteerMutation.mutateAsync,
    updateVolunteer: updateVolunteerMutation.mutateAsync,
    removeVolunteer: removeVolunteerMutation.mutateAsync,
  };
}
