import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { showErrorAlert, showToastSuccess, enterpriseSwal } from '@/utils/alert';
import { dutyKeys } from './useDutyQueries';
import { salaryKeys } from '../../SalarySystem/hooks/useSalaryQueries';

export function useClockIn() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (discordId: string) => {
      await api.duty.clockIn(discordId);
    },
    onSuccess: () => {
      showToastSuccess('เข้าเวรสำเร็จ');
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: salaryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', 'เข้าเวรไม่สำเร็จ: ' + err.message);
    }
  });
}

export function useToggleBreak() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (currentSession: any) => {
      if (!currentSession) throw new Error("No active session");
      const res = await api.duty.toggleBreak(currentSession.discord_id);
      return res.data;
    },
    onSuccess: () => {
      showToastSuccess('เปลี่ยนสถานะสำเร็จ');
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', 'เปลี่ยนสถานะไม่สำเร็จ: ' + err.message);
    }
  });
}

/**
 * Triggers server-side expired-break closure via Rust API.
 * Background `break_watchdog` also sweeps expired breaks on the server.
 */
export function useAutoClockOut() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (session: any) => {
      if (!session?.discord_id) return { success: false };
      try {
        const res = await api.duty.toggleBreak(session.discord_id);
        return { success: res.data?.status === 'completed' };
      } catch (err) {
        // Server watchdog may have already closed the expired break.
        if (err instanceof ApiError && (err.statusCode === 400 || err.statusCode === 409)) {
          return { success: true };
        }
        throw err;
      }
    },
    onSuccess: (data) => {
      if (data?.success) {
        enterpriseSwal.fire({
          title: 'ระบบออกเวรอัตโนมัติ',
          text: 'คุณพักเบรกเกินกำหนด 15 นาที ระบบได้ทำการออกเวรให้อัตโนมัติ และเคลียร์สถานะคิวที่ค้างอยู่เรียบร้อยแล้ว',
          icon: 'warning',
          confirmButtonColor: '#7e22ce',
          confirmButtonText: 'รับทราบ'
        });
      }
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: salaryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
      queryClient.invalidateQueries({ queryKey: ['system_settings'] });
    },
    onError: (err: any) => {
      console.error('Auto clock-out error:', err);
    }
  });
}

export function useClockOut() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (currentSession: any) => {
      if (!currentSession) throw new Error("No active session");
      const res = await api.duty.clockOut(currentSession.discord_id);
      return res.data;
    },
    onSuccess: (data) => {
      if (data?.deleted) {
        showToastSuccess('ยกเลิกการเข้าเวรเนื่องจากเวลาไม่ถึง 1 นาที');
      } else {
        showToastSuccess('ออกเวรสำเร็จ');
      }
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: salaryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', 'ออกเวรไม่สำเร็จ: ' + err.message);
    }
  });
}

export function useAdminToggleBreak() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (session: any) => {
      if (!session) throw new Error("No session provided");
      const res = await api.duty.toggleBreak(session.discord_id);
      return res.data;
    },
    onSuccess: () => {
      showToastSuccess('เปลี่ยนสถานะการพักเบรกสำเร็จ');
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', err.message);
    }
  });
}

export function useAdminClockOut() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (session: any) => {
      if (!session) throw new Error("No session provided");
      const res = await api.duty.clockOut(session.discord_id);
      return res.data;
    },
    onSuccess: (data) => {
      if (data?.deleted) {
        showToastSuccess('ลบการเข้าเวรของแอดมินเนื่องจากเวลาไม่ถึง 1 นาที');
      } else {
        showToastSuccess('บังคับออกเวรสำเร็จ');
      }
      queryClient.invalidateQueries({ queryKey: dutyKeys.all });
      queryClient.invalidateQueries({ queryKey: salaryKeys.all });
      queryClient.invalidateQueries({ queryKey: ['queue_users'] });
    },
    onError: (err: any) => {
      showErrorAlert('เกิดข้อผิดพลาด', err.message);
    }
  });
}
