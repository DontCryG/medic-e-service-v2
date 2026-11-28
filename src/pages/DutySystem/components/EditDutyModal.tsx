import { useState } from 'react';
import { X, Save, Pencil } from 'lucide-react';
import { useForm, Controller } from 'react-hook-form';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import SmartDateTimePicker from '../../../components/common/SmartDateTimePicker';
import { api } from '@/lib/api';
import { useQueryClient } from '@tanstack/react-query';
import { showErrorAlert, showToastSuccess } from '@/utils/alert';

const STANDARD_DUTY_TYPES = ['normal', 'queue_manager_bonus', 'exam_doctor', 'mentor', 'manual_add'] as const;

const editDutySchema = z.object({
  clock_in: z.date({ message: 'กรุณาระบุเวลาเข้าเวร' }),
  clock_out: z.date({ message: 'กรุณาระบุเวลาออกเวร' }),
  total_break_minutes: z.number().min(0, 'เวลาพักเบรกต้องไม่ติดลบ'),
  duty_category: z.string(),
  custom_duty_type: z.string().optional(),
}).refine((data) => data.clock_out > data.clock_in, {
  message: 'เวลาออกเวรต้องอยู่หลังเวลาเข้าเวรเสมอ',
  path: ['clock_out'],
}).refine((data) => {
  const diffMins = (data.clock_out.getTime() - data.clock_in.getTime()) / 60000;
  return Math.floor(diffMins - data.total_break_minutes) > 0;
}, {
  message: 'เวลาเข้าเวรสุทธิต้องมากกว่า 0 นาที (หากต้องการลบ ให้ใช้ปุ่มลบแทน)',
  path: ['clock_out'],
});

type EditDutyFormValues = z.infer<typeof editDutySchema>;

interface EditDutyModalProps {
  log: any;
  onClose: () => void;
  onSuccess?: () => void;
}

export default function EditDutyModal({ log, onClose, onSuccess }: EditDutyModalProps) {
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  useEscapeKey(onClose);

  const initialIn = log.clock_in ? new Date(log.clock_in) : new Date();
  let initialOut = log.clock_out ? new Date(log.clock_out) : new Date(initialIn.getTime() + 60000);
  if (initialOut <= initialIn && (log.total_duty_minutes || 0) > 0) {
    initialOut = new Date(initialIn.getTime() + log.total_duty_minutes * 60000);
  }
  const rawType = log.duty_type || 'normal';
  const isStandard = (STANDARD_DUTY_TYPES as readonly string[]).includes(rawType);

  const {
    control,
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<EditDutyFormValues>({
    resolver: zodResolver(editDutySchema),
    defaultValues: {
      clock_in: initialIn,
      clock_out: initialOut,
      total_break_minutes: Math.floor(log.total_break_minutes || 0),
      duty_category: isStandard ? rawType : 'custom',
      custom_duty_type: isStandard ? '' : rawType,
    },
  });

  const dutyCategory = watch('duty_category');

  const onSubmit = async (data: EditDutyFormValues) => {
    const finalType =
      data.duty_category === 'custom'
        ? (data.custom_duty_type?.trim() || 'เวรพิเศษ')
        : data.duty_category;

    setIsSaving(true);
    try {
      await api.duty.adminUpdate({
        id: log.id,
        clock_in: data.clock_in.toISOString(),
        clock_out: data.clock_out.toISOString(),
        total_break_minutes: data.total_break_minutes,
        duty_type: finalType || 'normal',
      });

      showToastSuccess('แก้ไขประวัติเวรสำเร็จ');
      queryClient.invalidateQueries({ queryKey: ['duty'] });
      queryClient.invalidateQueries({ queryKey: ['salary'] });
      if (onSuccess) onSuccess();
      onClose();
    } catch (err: any) {
      console.error(err);
      showErrorAlert('เกิดข้อผิดพลาด', err.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="แก้ไขประวัติเวร"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-md shadow-xl overflow-hidden border border-slate-200/90 animate-in zoom-in-98 duration-150 overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100 bg-white">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-purple-50 border border-purple-200/60 flex items-center justify-center text-purple-600">
              <Pencil size={15} />
            </div>
            <h2 className="text-sm font-bold text-slate-900 m-0 truncate">
              แก้ไขประวัติเวร {log.users?.ic_name ? `(${log.users.ic_name})` : ''}
            </h2>
          </div>
          <button
            type="button"
            aria-label="ปิดหน้าต่าง"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer border-none bg-transparent"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="p-5 flex flex-col gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">เวลาเข้าเวร (Clock In)</label>
            <Controller
              name="clock_in"
              control={control}
              render={({ field }) => (
                <SmartDateTimePicker
                  value={field.value}
                  onChange={(date: Date | null) => field.onChange(date)}
                  placeholder="เลือกเวลาเข้าเวร"
                />
              )}
            />
            {errors.clock_in && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.clock_in.message}</span>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">เวลาออกเวร (Clock Out)</label>
            <Controller
              name="clock_out"
              control={control}
              render={({ field }) => (
                <SmartDateTimePicker
                  value={field.value}
                  onChange={(date: Date | null) => field.onChange(date)}
                  placeholder="เลือกเวลาออกเวร"
                />
              )}
            />
            {errors.clock_out && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.clock_out.message}</span>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">พักเบรก (นาที)</label>
            <input
              type="number"
              min={0}
              {...register('total_break_minutes', { valueAsNumber: true })}
              className="w-full px-3 py-2 border border-slate-200/90 rounded-lg text-xs outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 bg-slate-50/60 focus:bg-white text-slate-800 font-medium"
            />
            {errors.total_break_minutes && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.total_break_minutes.message}</span>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">ประเภทเวร / ที่มาเวลาพิเศษ</label>
            <select
              {...register('duty_category')}
              className="w-full px-3 py-2 border border-slate-200/90 rounded-lg text-xs outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 bg-slate-50/60 focus:bg-white text-slate-800 font-medium mb-2"
            >
              <option value="normal">เวรปกติ</option>
              <option value="queue_manager_bonus">โบนัสรันคิว (+2 ชม.)</option>
              <option value="exam_doctor">สอบหมอใหม่ (+3 ชม.)</option>
              <option value="mentor">พี่เลี้ยงหมอใหม่ (+1 ชม. + เงิน 500,000)</option>
              <option value="manual_add">เพิ่มเวรย้อนหลัง</option>
              <option value="custom">อื่นๆ (ระบุเอง)</option>
            </select>

            {dutyCategory === 'custom' && (
              <input
                type="text"
                {...register('custom_duty_type')}
                placeholder="ระบุประเภทเวรหรือเหตุผล"
                className="w-full px-3 py-2 border border-slate-200/90 rounded-lg text-xs outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 bg-white"
              />
            )}
          </div>

          <div className="flex gap-2.5 justify-end pt-4 border-t border-slate-100">
            <button
              type="button"
              className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer bg-white"
              onClick={onClose}
              disabled={isSaving}
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg border-none bg-purple-600 text-white text-xs font-semibold hover:bg-purple-700 transition-colors shadow-sm disabled:opacity-50 cursor-pointer"
              disabled={isSaving}
            >
              <Save size={14} />
              {isSaving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
