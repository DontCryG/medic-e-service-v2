import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { showErrorAlert } from '@/utils/alert';
import toast from 'react-hot-toast';
import { salaryKeys } from './useSalaryQueries';

export function useUpdateDutyLog() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: any }) => {
      if (!payload.clock_in || !payload.clock_out) {
        throw new Error('กรุณาระบุเวลาเข้าเวรและออกเวร');
      }
      await api.duty.adminUpdate({
        id,
        clock_in: payload.clock_in,
        clock_out: payload.clock_out,
        total_break_minutes: Number(payload.total_break_minutes) || 0,
        duty_type: payload.duty_type ?? null,
      });
    },
    onSuccess: () => {
      toast.success('แก้ไขประวัติเวรสำเร็จ');
      queryClient.invalidateQueries({ queryKey: salaryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['duty'] });
    },
    onError: (error: any) => {
      showErrorAlert('ข้อผิดพลาด', error.message);
    }
  });
}

export function useDeleteDutyLog() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await api.duty.adminDelete(id);
    },
    onSuccess: () => {
      toast.success('ลบประวัติเวรสำเร็จ');
      queryClient.invalidateQueries({ queryKey: salaryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['duty'] });
    },
    onError: (error: any) => {
      showErrorAlert('ข้อผิดพลาด', error.message);
    }
  });
}
