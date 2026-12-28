import { useState } from 'react';
import { X, ShieldAlert, UserCog, Info } from 'lucide-react';
import UserAvatar from '@/components/common/UserAvatar';
import SmartSelect from '../../../components/common/SmartSelect';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { api } from '@/lib/api';
import { showToastSuccess, showToastError } from '@/utils/alert';
import { useQueryClient } from '@tanstack/react-query';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { ALL_ROLE_OPTIONS, invalidateAfterRehire } from '../utils/personnelUtils';

const editSchema = z.object({
  role: z.string().min(1, 'กรุณาเลือกบทบาท'),
  position_id: z.string().optional().nullable(),
  reason: z.string().trim().max(500, 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร').optional(),
});

type EditFormValues = z.infer<typeof editSchema>;

export default function EditPersonnelModal({
  user,
  availablePositions,
  onClose,
  onSuccess
}: {
  user: any;
  availablePositions: any[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  useEscapeKey(onClose);

  const { control, register, handleSubmit, watch, formState: { errors } } = useForm<EditFormValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      role: user.role || 'user',
      position_id: user.position_id || '',
      reason: ''
    }
  });

  const selectedRole = watch('role');
  const isRehireTransition =
    user.role === 'resigned' && selectedRole !== 'resigned' && selectedRole !== 'user';

  const onSubmit = async (data: EditFormValues) => {
    setIsSaving(true);
    try {
      await api.admin.updateUser({
        target_discord_id: user.discord_id,
        role: data.role,
        position_id: data.position_id || null,
        reason: data.reason?.trim() || null,
      });

      if (isRehireTransition) {
        invalidateAfterRehire(queryClient, user.discord_id);
        showToastSuccess('รับกลับเข้าทำงานและรีเซ็ตประวัติการทำงานเดิมสำเร็จ');
      } else {
        queryClient.invalidateQueries({ queryKey: ['users'] });
        queryClient.invalidateQueries({ queryKey: ['personnel_history', user.discord_id] });
        showToastSuccess('บันทึกข้อมูลบุคลากรสำเร็จ');
      }
      onSuccess();
    } catch (error: any) {
      showToastError('เกิดข้อผิดพลาด: ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="แก้ไขข้อมูลบุคลากร" className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in duration-150" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-md shadow-xl overflow-hidden border border-slate-200/90 animate-in zoom-in-98 duration-150 overscroll-contain" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100 bg-white">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-purple-50 border border-purple-200/60 flex items-center justify-center text-purple-600">
              <UserCog size={16} />
            </div>
            <h2 className="text-sm font-bold text-slate-900 m-0">แก้ไขข้อมูลบุคลากร</h2>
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
        
        {/* User Card Pill */}
        <div className="p-5 pb-0">
          <div className="flex items-center gap-3 p-3 bg-slate-50/80 rounded-xl border border-slate-200/80">
            <UserAvatar
              src={user.avatar_url}
              name={user.ic_name}
              alt="Avatar"
              className="w-10 h-10 rounded-lg bg-purple-100 text-purple-700 border border-purple-200/60 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0"
            />
            <div className="min-w-0">
              <div className="font-bold text-xs text-slate-900 truncate">{user.ic_name}</div>
              <div className="text-[11px] font-mono text-slate-400 truncate">ID: {user.discord_id}</div>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="p-5 flex flex-col gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">บทบาท (Role) <span className="text-rose-500">*</span></label>
            <Controller
              name="role"
              control={control}
              render={({ field }) => (
                <SmartSelect
                  value={field.value}
                  onChange={field.onChange}
                  options={ALL_ROLE_OPTIONS}
                />
              )}
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">ตำแหน่ง (Position)</label>
            <Controller
              name="position_id"
              control={control}
              render={({ field }) => (
                <SmartSelect
                  value={field.value || ''}
                  onChange={field.onChange}
                  searchable={true}
                  placeholder="เลือกตำแหน่ง..."
                  options={availablePositions.map(pos => ({
                    value: pos.id,
                    label: pos.name
                  }))}
                />
              )}
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              เหตุผล / หมายเหตุ (บันทึกลงประวัติ)
            </label>
            <input
              type="text"
              {...register('reason')}
              placeholder={
                selectedRole === 'resigned'
                  ? 'ระบุเหตุผลการพ้นสภาพ / ลาออก...'
                  : 'เช่น ปรับตำแหน่งตามมติผู้บริหาร'
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium"
            />
            {errors.reason && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.reason.message}</span>
            )}
          </div>

          {isRehireTransition && (
            <div className="flex gap-2.5 items-start text-teal-800 text-xs bg-teal-50/80 p-3 rounded-xl border border-teal-200/70 leading-relaxed font-medium">
              <Info size={16} className="shrink-0 mt-0.5 text-teal-600" />
              <span>
                <strong>รีเซ็ตประวัติอัตโนมัติ:</strong> การเปลี่ยนสถานะจากพ้นสภาพกลับเป็นบุคลากร ระบบจะล้างประวัติการทำงานเดิมทั้งหมด (เวลาเวร, คิว, ใบลาเก่า, แจ้งเตือน) เพื่อเริ่มนับใหม่ โดยยังเก็บประวัติการลาออก/รับกลับไว้
              </span>
            </div>
          )}

          {(selectedRole === 'user' || selectedRole === 'resigned') && (
            <div className="flex gap-2.5 items-start text-rose-700 text-xs bg-rose-50/80 p-3 rounded-xl border border-rose-200/60 leading-relaxed font-medium">
              <ShieldAlert size={16} className="shrink-0 mt-0.5 text-rose-600" />
              <span><strong>คำเตือน:</strong> หากเลือก User หรือ Resigned ผู้ใช้งานท่านนี้จะไม่สามารถเข้าถึงระบบงานแพทย์ได้อีกต่อไป</span>
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-4 border-t border-slate-100">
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
              className="px-4 py-2 rounded-lg border-none bg-purple-600 text-white text-xs font-semibold hover:bg-purple-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer" 
              disabled={isSaving}
            >
              {isSaving ? 'กำลังบันทึก...' : 'บันทึกการเปลี่ยนแปลง'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
