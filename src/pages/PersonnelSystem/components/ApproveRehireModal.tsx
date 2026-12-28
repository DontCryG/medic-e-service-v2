import { useState } from 'react';
import { X, UserCheck, RotateCcw, MessageSquareQuote, Info } from 'lucide-react';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import UserAvatar from '@/components/common/UserAvatar';
import SmartSelect from '@/components/common/SmartSelect';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { api } from '@/lib/api';
import { showToastSuccess, showToastError } from '@/utils/alert';
import {
  ACTIVE_STAFF_ROLE_OPTIONS,
  formatPersonnelDateTime,
  invalidateAfterRehire,
} from '../utils/personnelUtils';

const approveRehireSchema = z.object({
  role: z.string().min(1, 'กรุณาเลือกบทบาท'),
  position_id: z.string().optional().nullable(),
  reason: z.string().trim().max(500, 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร').optional(),
});

type ApproveRehireValues = z.infer<typeof approveRehireSchema>;

interface ApproveRehireModalProps {
  mode: 'approve' | 'rehire';
  user: any;
  availablePositions: any[];
  onClose: () => void;
  onSuccess: () => void;
}

export default function ApproveRehireModal({
  mode,
  user,
  availablePositions,
  onClose,
  onSuccess,
}: ApproveRehireModalProps) {
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  useEscapeKey(onClose);

  const isRehire = mode === 'rehire';

  const {
    control,
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ApproveRehireValues>({
    resolver: zodResolver(approveRehireSchema),
    defaultValues: {
      role: 'medic',
      position_id: user.position_id || '',
      reason: '',
    },
  });

  const onSubmit = async (data: ApproveRehireValues) => {
    setIsSaving(true);
    try {
      const reason = data.reason?.trim() || null;
      if (isRehire) {
        await api.admin.rehireUser({
          target_discord_id: user.discord_id,
          reason,
        });
        invalidateAfterRehire(queryClient, user.discord_id);
        showToastSuccess('รับบุคลากรกลับเข้าทำงาน (Medic / นักเรียนแพทย์) และรีเซ็ตประวัติเดิมสำเร็จ');
      } else {
        await api.admin.approveUser({
          target_discord_id: user.discord_id,
          role: data.role,
          position_id: data.position_id || null,
          reason,
        });
        queryClient.invalidateQueries({ queryKey: ['users'] });
        queryClient.invalidateQueries({ queryKey: ['personnel_history', user.discord_id] });
        showToastSuccess('อนุมัติผู้สมัครบุคลากรใหม่สำเร็จ');
      }
      onSuccess();
    } catch (error: any) {
      showToastError('เกิดข้อผิดพลาด: ' + (error?.message || 'ไม่สามารถดำเนินการได้'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isRehire ? 'รับบุคลากรกลับเข้าทำงาน' : 'อนุมัติผู้สมัครใหม่'}
      className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-md shadow-xl overflow-hidden border border-slate-200/90 animate-in zoom-in-98 duration-150 overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100 bg-white">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-600">
              {isRehire ? <RotateCcw size={16} /> : <UserCheck size={16} />}
            </div>
            <h2 className="text-sm font-bold text-slate-900 m-0">
              {isRehire ? 'รับบุคลากรกลับเข้าทำงาน' : 'อนุมัติผู้สมัครบุคลากรใหม่'}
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

        {/* Target User Info */}
        <div className="p-5 pb-0 space-y-3">
          <div className="flex items-center gap-3 p-3 bg-slate-50/80 rounded-xl border border-slate-200/80">
            <UserAvatar
              src={user.avatar_url}
              name={user.ic_name}
              alt="Avatar"
              className="w-10 h-10 rounded-lg bg-purple-100 text-purple-700 border border-purple-200/60 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="font-bold text-xs text-slate-900 truncate">{user.ic_name}</div>
              <div className="text-[11px] text-slate-500 truncate">
                {user.ic_phone || '-'} • <span className="font-mono">ID: {user.discord_id}</span>
              </div>
            </div>
          </div>

          {isRehire && user.rehire_reason && (
            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200/70 text-xs text-amber-950 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-amber-800 text-[11px]">
                <MessageSquareQuote size={13} />
                <span>เหตุผลที่ผู้ยื่นขอขอกลับเข้าทำงาน</span>
                {user.rehire_requested_at && (
                  <span className="font-normal text-amber-700/80 ml-auto">
                    {formatPersonnelDateTime(user.rehire_requested_at)}
                  </span>
                )}
              </div>
              <p className="m-0 text-slate-700 leading-relaxed">{user.rehire_reason}</p>
            </div>
          )}
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit(onSubmit)} className="p-5 flex flex-col gap-4">
          {isRehire ? (
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3.5 space-y-2">
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                <UserCheck size={14} className="text-emerald-600 shrink-0" />
                <span>กำหนดสิทธิ์และตำแหน่งเริ่มต้นอัตโนมัติ</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg bg-white/90 border border-emerald-200/60 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-400">บทบาท (Role)</div>
                  <div className="text-xs font-bold text-slate-800 mt-0.5">Medic (เจ้าหน้าที่แพทย์)</div>
                </div>
                <div className="rounded-lg bg-white/90 border border-emerald-200/60 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-400">ตำแหน่ง (Position)</div>
                  <div className="text-xs font-bold text-slate-800 mt-0.5">นักเรียนแพทย์</div>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  บทบาทที่อนุมัติ (Role) <span className="text-rose-500">*</span>
                </label>
                <Controller
                  name="role"
                  control={control}
                  render={({ field }) => (
                    <SmartSelect
                      value={field.value}
                      onChange={field.onChange}
                      options={ACTIVE_STAFF_ROLE_OPTIONS}
                    />
                  )}
                />
                {errors.role && (
                  <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.role.message}</span>
                )}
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
                      options={availablePositions.map((pos) => ({
                        value: pos.id,
                        label: pos.name,
                      }))}
                    />
                  )}
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              หมายเหตุ / เหตุผล (บันทึกลงประวัติ)
            </label>
            <input
              type="text"
              {...register('reason')}
              placeholder={
                isRehire
                  ? 'เช่น รับกลับเข้าปฏิบัติหน้าที่ตามคำร้อง'
                  : 'เช่น ผ่านการสัมภาษณ์และอนุมัติเข้าทำงาน'
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium"
            />
            {errors.reason && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.reason.message}</span>
            )}
          </div>

          {isRehire && (
            <div className="flex gap-2.5 items-start text-teal-800 text-xs bg-teal-50/80 p-3 rounded-xl border border-teal-200/70 leading-relaxed font-medium">
              <Info size={16} className="shrink-0 mt-0.5 text-teal-600" />
              <span>
                <strong>รีเซ็ตประวัติอัตโนมัติ:</strong> เมื่อรับกลับเข้าทำงาน ระบบจะล้างประวัติการทำงานเดิมทั้งหมด (เวลาเข้า-ออกเวร, ประวัติรันคิว, ใบลาเก่า, แจ้งเตือน และคิว) เพื่อเริ่มนับใหม่ โดยยังเก็บประวัติการลาออก/รับกลับไว้
              </span>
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
              className="px-4 py-2 rounded-lg border-none bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5"
              disabled={isSaving}
            >
              {isRehire ? <RotateCcw size={14} /> : <UserCheck size={14} />}
              <span>
                {isSaving
                  ? 'กำลังบันทึก...'
                  : isRehire
                  ? 'ยืนยันรับกลับเข้าทำงาน'
                  : 'ยืนยันอนุมัติสิทธิ์'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
