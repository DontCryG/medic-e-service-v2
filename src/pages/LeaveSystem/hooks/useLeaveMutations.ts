import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { showErrorAlert } from '@/utils/alert';
import toast from 'react-hot-toast';
import { leaveKeys } from './useLeaveQueries';

interface CreateLeaveParams {
  discord_id?: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  reason: string;
}

export function useCreateLeave() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: CreateLeaveParams) => {
      await api.leave.request({
        leave_type: params.leave_type,
        start_date: params.start_date,
        end_date: params.end_date,
        reason: params.reason,
      });
    },
    onSuccess: () => {
      toast.success('ยื่นใบลาสำเร็จ');
      queryClient.invalidateQueries({ queryKey: leaveKeys.all });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถยื่นใบลาได้');
    }
  });
}

interface UpdateLeaveStatusParams {
  id: string;
  status: 'approved' | 'rejected';
  approved_by?: string;
  admin_comment?: string;
}

export function useUpdateLeaveStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, status, admin_comment }: UpdateLeaveStatusParams) => {
      await api.leave.review({ id, status, admin_comment });
    },
    onSuccess: (_, variables) => {
      toast.success(variables.status === 'approved' ? 'อนุมัติการลาสำเร็จ' : 'ปฏิเสธการลาสำเร็จ');
      queryClient.invalidateQueries({ queryKey: leaveKeys.all });
      queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถทำรายการได้');
    }
  });
}

export function useDeleteLeave() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await api.leave.delete(id);
    },
    onSuccess: () => {
      toast.success('ลบคำขอลาสำเร็จ');
      queryClient.invalidateQueries({ queryKey: leaveKeys.all });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบคำขอลาได้');
    }
  });
}
