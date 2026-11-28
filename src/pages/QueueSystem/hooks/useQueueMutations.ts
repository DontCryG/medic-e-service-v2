import { useMutation, useQueryClient } from '@tanstack/react-query';
import { showErrorAlert } from '@/utils/alert';
import { api } from '@/lib/api';
import type { QueueStatusType, QueueStatus } from '../types';

export function useQueueMutations() {
  const queryClient = useQueryClient();

  const updateStatusMutation = useMutation({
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      console.error('Failed to update status:', err);
      showErrorAlert('แจ้งเตือน', 'อัปเดตสถานะไม่สำเร็จ: ' + err.message);
    }
  });

  const updateRemarkMutation = useMutation({
    mutationFn: async ({ discord_id, remark }: { discord_id: string; remark: string }) => {
      await api.queue.updateRemark(remark, discord_id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('แจ้งเตือน', 'บันทึกหมายเหตุไม่สำเร็จ: ' + err.message);
    }
  });

  const addVolunteerMutation = useMutation({
    mutationFn: async (name: string) => {
      await api.queue.addVolunteer(name.trim());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('แจ้งเตือน', 'เพิ่มแพทย์อาสาไม่สำเร็จ: ' + err.message);
    }
  });

  const updateVolunteerMutation = useMutation({
    mutationFn: async ({ id, newStatus }: { id: string; newStatus: QueueStatusType | null }) => {
      await api.queue.updateVolunteer(id, newStatus);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('แจ้งเตือน', 'อัปเดตสถานะแพทย์อาสาไม่สำเร็จ: ' + err.message);
    }
  });

  const removeVolunteerMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.queue.removeVolunteer(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('แจ้งเตือน', 'ลบแพทย์อาสาไม่สำเร็จ: ' + err.message);
    }
  });

  return {
    updateStatus: updateStatusMutation.mutateAsync,
    updateRemark: updateRemarkMutation.mutateAsync,
    addVolunteer: addVolunteerMutation.mutateAsync,
    updateVolunteer: updateVolunteerMutation.mutateAsync,
    removeVolunteer: removeVolunteerMutation.mutateAsync
  };
}
