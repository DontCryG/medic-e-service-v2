import { useState, useEffect } from 'react';
import {
  Wrench,
  Save,
  ShieldAlert,
  Clock,
  CheckCircle2,
  Eye,
  Power,
  RefreshCw
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMaintenanceMode, useSaveMaintenanceMode } from '@/hooks/useMaintenanceMode';
import type { MaintenanceConfig } from '@/hooks/useMaintenanceMode';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { FORCE_RELOAD_SETTING_KEY, parseForceReloadSignal } from '@/utils/forceReload';
import { showConfirmDialog, showSuccessAlert, showErrorAlert } from '@/utils/alert';
import MaintenanceScreen from '@/components/common/MaintenanceScreen';

const maintenanceSchema = z.object({
  title: z.string().trim().min(1, 'กรุณาระบุหัวข้อการปิดปรับปรุง'),
  message: z.string().trim().min(1, 'กรุณาระบุข้อความแจ้งเตือน'),
  estimated_end: z.string().optional(),
});

const forceReloadSchema = z.object({
  reason: z.string().trim().max(200, 'ข้อความต้องไม่เกิน 200 ตัวอักษร').optional(),
});

type MaintenanceFormValues = z.infer<typeof maintenanceSchema>;
type ForceReloadFormValues = z.infer<typeof forceReloadSchema>;

export default function MaintenanceSettings() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const { data: maintenance, isLoading } = useMaintenanceMode();
  const saveMutation = useSaveMaintenanceMode();
  const [showPreview, setShowPreview] = useState(false);

  const { data: lastReloadSignal } = useQuery({
    queryKey: ['system_settings', FORCE_RELOAD_SETTING_KEY],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', FORCE_RELOAD_SETTING_KEY)
        .maybeSingle();
      if (error) throw error;
      return parseForceReloadSignal(data?.value ?? null);
    },
    staleTime: 10 * 1000,
  });

  const forceReloadForm = useForm<ForceReloadFormValues>({
    resolver: zodResolver(forceReloadSchema),
    defaultValues: { reason: '' },
  });

  const forceReloadMutation = useMutation({
    mutationFn: (reason?: string) => api.admin.forceReload(reason),
    onSuccess: (data) => {
      queryClient.setQueryData(['system_settings', FORCE_RELOAD_SETTING_KEY], parseForceReloadSignal(data));
      queryClient.invalidateQueries({ queryKey: ['system_settings'] });
      forceReloadForm.reset({ reason: '' });
      showSuccessAlert(
        'ส่งคำสั่งรีเฟรชสำเร็จ!',
        'ทุกเครื่องที่เปิดระบบค้างอยู่จะได้รับแจ้งเตือนและรีเฟรชหน้าเว็บอัตโนมัติภายใน 3 วินาที'
      );
    },
    onError: (err: any) => {
      showErrorAlert('ส่งคำสั่งไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาดในการสั่งรีเฟรชทุกเครื่อง');
    },
  });

  const handleForceReloadSubmit = async (values: ForceReloadFormValues) => {
    const reason = values.reason?.trim() || '';
    const result = await showConfirmDialog({
      title: 'บังคับรีเฟรชหน้าเว็บทุกเครื่อง?',
      text: reason
        ? `เหตุผล: "${reason}" — เครื่องที่เปิดระบบค้างอยู่ทุกเครื่องจะรีเฟรชอัตโนมัติหลังแจ้งเตือน 3 วินาที`
        : 'ทุกเครื่องที่เปิดระบบค้างอยู่จะได้รับแจ้งเตือนและรีเฟรชหน้าเว็บอัตโนมัติใน 3 วินาที (ข้ามเครื่องของคุณ)',
      icon: 'warning',
      confirmButtonText: 'ส่งคำสั่งรีเฟรชทุกเครื่อง',
      confirmButtonColor: '#7e22ce',
    });
    if (result.isConfirmed) {
      forceReloadMutation.mutate(reason || undefined);
    }
  };

  const {
    register,
    handleSubmit,
    reset,
    watch,
    getValues,
    formState: { errors },
  } = useForm<MaintenanceFormValues>({
    resolver: zodResolver(maintenanceSchema),
    defaultValues: {
      title: 'ระบบกำลังอยู่ระหว่างการพัฒนาและปรับปรุง',
      message: 'หน่วยงานแพทย์กำลังดำเนินการอัปเดตระบบ เพื่อเพิ่มประสิทธิภาพและความปลอดภัย กรุณากลับมาใช้งานใหม่อีกครั้งในภายหลัง',
      estimated_end: '',
    },
  });

  useEffect(() => {
    if (maintenance) {
      reset({
        title: maintenance.title || 'ระบบกำลังอยู่ระหว่างการพัฒนาและปรับปรุง',
        message: maintenance.message || 'หน่วยงานแพทย์กำลังดำเนินการอัปเดตระบบ เพื่อเพิ่มประสิทธิภาพและความปลอดภัย กรุณากลับมาใช้งานใหม่อีกครั้งในภายหลัง',
        estimated_end: maintenance.estimated_end || '',
      });
    }
  }, [maintenance, reset]);

  const title = watch('title');
  const message = watch('message');
  const estimatedEnd = watch('estimated_end') || '';

  const submitMaintenance = async (values: MaintenanceFormValues, isEnabling: boolean) => {
    const actionText = isEnabling ? 'เปิดใช้งานโหมดปิดปรับปรุงระบบ' : 'ปิดโหมดปรับปรุงและเปิดระบบตามปกติ';
    const result = await showConfirmDialog({
      title: `${actionText}?`,
      text: isEnabling
        ? 'เมื่อเปิดใช้งาน บุคลากรทั่วไปจะไม่สามารถเข้าสู่ระบบหรือใช้งานหน้าเว็บได้ (ผู้ดูแลระบบยังคงใช้งานได้ตามปกติ)'
        : 'เมื่อปิด บุคลากรทุกคนจะสามารถเข้าใช้งานระบบได้ตามปกติทันที',
      icon: isEnabling ? 'warning' : 'question',
      confirmButtonText: isEnabling ? 'ยืนยันเปิดโหมดปรับปรุง' : 'เปิดระบบตามปกติ',
      confirmButtonColor: isEnabling ? '#d97706' : '#7e22ce'
    });

    if (result.isConfirmed) {
      const config: MaintenanceConfig = {
        enabled: isEnabling,
        title: values.title.trim(),
        message: values.message.trim(),
        estimated_end: (values.estimated_end || '').trim(),
        updated_by: user?.ic_name || 'ผู้ดูแลระบบ',
        updated_at: new Date().toISOString()
      };

      saveMutation.mutate(config, {
        onSuccess: () => {
          showSuccessAlert(
            'บันทึกสำเร็จ!',
            isEnabling
              ? 'ระบบเข้าสู่โหมดปิดปรับปรุงแล้ว และซิงค์สถานะผ่าน Realtime เรียบร้อยแล้ว'
              : 'เปิดระบบให้ใช้งานตามปกติเรียบร้อยแล้ว'
          );
        },
        onError: (err: any) => {
          showErrorAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถบันทึกการตั้งค่าได้');
        }
      });
    }
  };

  const handleTogglePower = () => {
    const values = getValues();
    if (!maintenance?.enabled && !values.title.trim()) {
      showErrorAlert('ข้อมูลไม่ครบ', 'กรุณาระบุหัวข้อการปิดปรับปรุง');
      return;
    }
    void submitMaintenance(values, !maintenance?.enabled);
  };

  const previewConfig: MaintenanceConfig = {
    enabled: true,
    title: title || 'ระบบกำลังอยู่ระหว่างการพัฒนาและปรับปรุง',
    message: message || 'หน่วยงานแพทย์กำลังดำเนินการอัปเดตระบบ กรุณากลับมาใช้งานใหม่อีกครั้งในภายหลัง',
    estimated_end: estimatedEnd,
    updated_by: user?.ic_name
  };

  if (isLoading) {
    return (
      <div className="p-8 text-center text-xs text-slate-400 font-medium">
        กำลังโหลดการตั้งค่าระบบ...
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      {/* Top Status Card */}
      <div className={`p-4 sm:p-5 rounded-xl border transition-all ${
        maintenance?.enabled
          ? 'bg-amber-50/70 border-amber-200/90'
          : 'bg-emerald-50/60 border-emerald-200/80'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              maintenance?.enabled
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-700'
            }`}>
              {maintenance?.enabled ? <Wrench size={20} className="animate-spin" /> : <CheckCircle2 size={20} />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 m-0">สถานะโหมดปรับปรุงและพัฒนาระบบ</h3>
                <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                  maintenance?.enabled
                    ? 'bg-amber-500 text-white shadow-2xs'
                    : 'bg-emerald-600 text-white shadow-2xs'
                }`}>
                  {maintenance?.enabled ? 'เปิดใช้งานอยู่ (Under Maintenance)' : 'ปิดใช้งาน (Normal Operation)'}
                </span>
              </div>
              <p className="text-xs text-slate-500 m-0 mt-0.5">
                {maintenance?.enabled
                  ? 'ผู้ใช้งานทั่วไปไม่สามารถเข้าสู่ระบบได้ จะเห็นหน้าแจ้งเตือนปิดปรับปรุง (Admin ยังคงเข้าใช้งานได้)'
                  : 'ระบบเปิดให้บุคลากรทุกคนเข้าใช้งานและลงชื่อเข้าเวรได้ตามปกติ'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleTogglePower}
            disabled={saveMutation.isPending}
            className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer border-none transition-all shadow-sm shrink-0 text-white ${
              maintenance?.enabled
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-amber-600 hover:bg-amber-700'
            } disabled:opacity-50`}
          >
            <Power size={14} />
            <span>{maintenance?.enabled ? 'ปิดโหมดปรับปรุง (เปิดระบบ)' : 'เปิดโหมดปรับปรุงระบบ'}</span>
          </button>
        </div>
      </div>

      {/* Settings Form */}
      <form
        onSubmit={handleSubmit((vals) => submitMaintenance(vals, Boolean(maintenance?.enabled)))}
        className="bg-white rounded-xl border border-slate-200/90 p-5 flex flex-col gap-4 shadow-2xs"
      >
        <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
          <div>
            <h4 className="text-sm font-bold text-slate-900 m-0">ข้อความและรายละเอียดที่แสดงให้ผู้ใช้เห็น</h4>
            <p className="text-xs text-slate-400 m-0 mt-0.5">กำหนดข้อความแจ้งเตือนบนหน้าจอของบุคลากรทั่วไปขณะปิดปรับปรุง</p>
          </div>
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold cursor-pointer transition-colors shadow-2xs"
            title="ดูตัวอย่างหน้าจอที่ผู้ใช้จะเห็น"
          >
            <Eye size={14} />
            <span>ดูตัวอย่างหน้าจอ</span>
          </button>
        </div>

        {/* Form Fields */}
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              หัวข้อการปิดปรับปรุง (Title) <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              {...register('title')}
              placeholder="เช่น ระบบกำลังอยู่ระหว่างการพัฒนาและปรับปรุง"
              className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 font-medium"
            />
            {errors.title && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.title.message}</span>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              ข้อความแจ้งเตือนและชี้แจง (Message) <span className="text-rose-500">*</span>
            </label>
            <textarea
              {...register('message')}
              rows={3}
              placeholder="เช่น หน่วยงานแพทย์กำลังดำเนินการอัปเดตระบบ เพื่อเพิ่มประสิทธิภาพและความปลอดภัย กรุณากลับมาใช้งานใหม่อีกครั้งในภายหลัง"
              className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 resize-none font-medium"
            />
            {errors.message && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.message.message}</span>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              เวลาที่คาดว่าจะแล้วเสร็จ (Estimated Time) <span className="text-slate-400 font-normal">(ระบุหรือไม่ก็ได้)</span>
            </label>
            <div className="relative">
              <Clock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="text"
                {...register('estimated_end')}
                placeholder="เช่น 18:30 น. หรือ วันนี้ เวลา 20:00 น."
                className="w-full !pl-9 pr-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 font-medium"
              />
            </div>
          </div>
        </div>

        {/* Buttons Row */}
        <div className="flex items-center justify-end pt-3 border-t border-slate-100">
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-5 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold cursor-pointer border-none transition-all shadow-sm disabled:opacity-50"
          >
            <Save size={14} />
            <span>{saveMutation.isPending ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่าข้อความ'}</span>
          </button>
        </div>
      </form>

      {/* Force Reload All Clients Card */}
      <form
        onSubmit={forceReloadForm.handleSubmit(handleForceReloadSubmit)}
        className="p-5 bg-white rounded-xl border border-slate-200/80 shadow-2xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-700 border border-purple-200/70 flex items-center justify-center shrink-0">
              <RefreshCw size={16} />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900 m-0">
                บังคับรีเฟรชหน้าเว็บทุกเครื่อง (Force Reload)
              </h4>
              <p className="text-[11px] text-slate-500 m-0 mt-0.5">
                ใช้หลังอัปเดตเวอร์ชันใหม่เพื่อให้ทุกเครื่องโหลดโค้ดล่าสุดอัตโนมัติ (แจ้งเตือนนับถอยหลัง 3 วินาที)
              </p>
            </div>
          </div>
          {lastReloadSignal?.triggered_at && (
            <span className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 px-2.5 py-1 rounded-md shrink-0">
              ล่าสุด: {new Date(lastReloadSignal.triggered_at).toLocaleString('th-TH')} โดย{' '}
              <strong className="text-slate-700">{lastReloadSignal.triggered_by}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <div className="flex-1 w-full">
            <input
              type="text"
              {...forceReloadForm.register('reason')}
              placeholder="ข้อความสั้น ๆ แจ้งผู้ใช้ (ไม่บังคับ) เช่น อัปเดตระบบจัดการคิวเวอร์ชันใหม่"
              className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 font-medium"
            />
            {forceReloadForm.formState.errors.reason && (
              <span className="text-rose-500 text-xs mt-1 block font-medium">
                {forceReloadForm.formState.errors.reason.message}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={forceReloadMutation.isPending}
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold cursor-pointer border-none transition-all shadow-sm disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={14} className={forceReloadMutation.isPending ? 'animate-spin' : ''} />
            <span>{forceReloadMutation.isPending ? 'กำลังส่งคำสั่ง...' : 'รีเฟรชทุกเครื่องเดี๋ยวนี้'}</span>
          </button>
        </div>
      </form>

      {/* Info Advice Banner */}
      <div className="p-4 bg-slate-50 rounded-xl border border-slate-200/80 text-xs text-slate-600 space-y-1.5">
        <div className="font-bold text-slate-800 flex items-center gap-1.5">
          <ShieldAlert size={15} className="text-purple-600" />
          <span>คำแนะนำการใช้งานโหมดกำลังพัฒนา:</span>
        </div>
        <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-500 m-0">
          <li>เมื่อเปิดโหมดนี้ ผู้ใช้งานทั่วไปที่ล็อกอินค้างอยู่จะถูกแสดงหน้าจอ <strong>Under Maintenance</strong> ทันทีผ่านระบบ Realtime</li>
          <li>ผู้ใช้งานที่ไม่ใช่ Admin จะไม่สามารถกดเข้าเวร, ส่งคำร้อง หรือทำรายการใดๆ ได้ระหว่างที่เปิดโหมดนี้</li>
          <li>ผู้ดูแลระบบ (Admin) ยังคงสามารถเข้าใช้งานและทดสอบระบบได้ตามปกติทุกหน้า พร้อมมีแถบแจ้งเตือนสีส้มที่ด้านบน</li>
          <li>เมื่อพัฒนาหรือแก้ไขระบบเสร็จสิ้นแล้ว สามารถกด <strong>"ปิดโหมดปรับปรุง (เปิดระบบ)"</strong> ได้ทุกเมื่อ</li>
        </ul>
      </div>

      {/* Fullscreen Preview Modal */}
      {showPreview && (
        <div role="dialog" aria-modal="true" aria-label="ตัวอย่างหน้าจอโหมดปรับปรุง" className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-xs flex flex-col overscroll-contain">
          <div className="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between shrink-0">
            <span className="text-xs font-bold flex items-center gap-2">
              <Eye size={15} className="text-amber-400" />
              ตัวอย่างหน้าจอที่ผู้ใช้งานทั่วไปจะเห็น (Preview Mode)
            </span>
            <button
              type="button"
              onClick={() => setShowPreview(false)}
              className="px-3 py-1 bg-white/10 hover:bg-white/20 text-white text-xs rounded-md border-none cursor-pointer font-semibold transition-colors"
            >
              ปิดหน้าต่างตัวอย่าง (Close Preview)
            </button>
          </div>
          <div className="flex-1 overflow-auto">
            <MaintenanceScreen maintenance={previewConfig} onRetry={() => setShowPreview(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
