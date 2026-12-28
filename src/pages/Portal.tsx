import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { api } from '@/lib/api';
import { useNavigate } from 'react-router-dom';
import { enterpriseSwal, showErrorAlert } from '@/utils/alert';
import { useAuthStore } from '../store/authStore';
import { useMaintenanceMode } from '@/hooks/useMaintenanceMode';
import { getDiscordAvatar } from '@/utils/discordUtils';
import UserAvatar from '@/components/common/UserAvatar';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Shield, Activity, Users, ChevronRight, CheckCircle2, Stethoscope, Lock, Wrench, RotateCcw, Clock } from 'lucide-react';

const registerSchema = z.object({
  icName: z.string().trim().min(2, 'กรุณาระบุชื่อ-นามสกุล IC อย่างน้อย 2 ตัวอักษร'),
  icPhone: z.string().trim().min(4, 'กรุณาระบุเบอร์โทรศัพท์ IC ที่ถูกต้อง'),
});

const rehireSchema = z.object({
  icName: z.string().trim().min(2, 'กรุณาระบุชื่อ-นามสกุล IC อย่างน้อย 2 ตัวอักษร'),
  icPhone: z.string().trim().min(4, 'กรุณาระบุเบอร์โทรศัพท์ IC ที่ถูกต้อง'),
  reason: z.string().trim().min(2, 'กรุณาระบุเหตุผลการขอกลับเข้าทำงานอย่างน้อย 2 ตัวอักษร').max(1000, 'เหตุผลต้องไม่เกิน 1,000 ตัวอักษร'),
});

type RegisterFormValues = z.infer<typeof registerSchema>;
type RehireFormValues = z.infer<typeof rehireSchema>;

interface ResignedProfileInfo {
  discord_id: string;
  ic_name: string;
  ic_phone: string | null;
  avatar_url: string | null;
  rehire_requested_at: string | null;
  rehire_reason: string | null;
}

const DiscordIcon = () => (
  <svg className="w-4 h-4 shrink-0 fill-current" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 127.14 96.36">
    <path d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1,105.25,105.25,0,0,0,32.19-16.14c2.64-27.38-4.51-51.11-18.9-80.21ZM42.56,65.36c-5.36,0-9.8-4.93-9.8-11s4.38-11,9.8-11,9.85,4.92,9.8,11-4.43,11-9.8,11Zm42.24,0c-5.36,0-9.8-4.93-9.8-11s4.38-11,9.8-11,9.85,4.92,9.8,11-4.43,11-9.8,11Z"/>
  </svg>
);

export default function Portal() {
  const navigate = useNavigate();
  const { login } = useAuthStore();
  const { data: maintenance } = useMaintenanceMode();

  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isRegistering, setIsRegistering] = useState(false);
  const [resignedUser, setResignedUser] = useState<ResignedProfileInfo | null>(null);
  const [isEditingRehire, setIsEditingRehire] = useState(false);

  const [discordId, setDiscordId] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const checkingRef = useRef(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { icName: '', icPhone: '' },
  });

  const {
    register: registerRehire,
    handleSubmit: handleSubmitRehire,
    reset: resetRehire,
    formState: { errors: rehireErrors },
  } = useForm<RehireFormValues>({
    resolver: zodResolver(rehireSchema),
    defaultValues: { icName: '', icPhone: '', reason: '' },
  });

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
        if (session) {
          setIsCheckingAuth(true);
          void checkUserInDatabase(session);
        } else {
          setIsCheckingAuth(false);
        }
      }
    });

    return () => subscription.unsubscribe();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checkUserInDatabase = async (session: any) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    try {
      const identity = session?.user?.identities?.find((i: any) => i.provider === 'discord');
      const idData = identity?.identity_data || {};

      const providerId =
        idData.provider_id ||
        idData.sub ||
        (identity?.id && !identity.id.includes('-') ? identity.id : undefined);

      const avatar = getDiscordAvatar(session, providerId);

      if (!providerId) {
        await supabase.auth.signOut();
        showErrorAlert('ข้อผิดพลาด', 'ไม่พบรหัสยืนยันตัวตนจาก Discord ของคุณ');
        setIsCheckingAuth(false);
        return;
      }

      const { data: userData, error } = await supabase
        .from('users')
        .select('*, positions(*)')
        .eq('discord_id', providerId)
        .maybeSingle();

      if (error) throw error;

      if (!userData) {
        setDiscordId(providerId);
        setAvatarUrl(avatar);
        reset({ icName: '', icPhone: '' });
        setIsRegistering(true);
        setIsCheckingAuth(false);
        return;
      }

      if (userData.role === 'user') {
        await supabase.auth.signOut();
        enterpriseSwal.fire({
          title: 'บัญชีอยู่ระหว่างรออนุมัติ',
          text: 'ระบบได้รับข้อมูลการลงทะเบียนของคุณแล้ว โปรดรอผู้อำนวยการกดอนุมัติสิทธิ์เข้าใช้งาน',
          icon: 'info'
        });
        setIsCheckingAuth(false);
        return;
      }

      if (userData.role === 'resigned') {
        const resolvedAvatar = avatar || userData.avatar_url || '';
        setDiscordId(providerId);
        setAvatarUrl(resolvedAvatar);
        setResignedUser({
          discord_id: userData.discord_id,
          ic_name: userData.ic_name,
          ic_phone: userData.ic_phone,
          avatar_url: resolvedAvatar || null,
          rehire_requested_at: userData.rehire_requested_at ?? null,
          rehire_reason: userData.rehire_reason ?? null,
        });
        setIsEditingRehire(!userData.rehire_requested_at);
        resetRehire({
          icName: userData.ic_name || '',
          icPhone: userData.ic_phone || '',
          reason: userData.rehire_reason || '',
        });
        setIsCheckingAuth(false);
        return;
      }

      // Sync avatar: only update if user currently has no avatar, or if discord avatar was updated
      let finalAvatar = userData.avatar_url;
      if (!finalAvatar && avatar) {
        finalAvatar = avatar;
        await api.profile.syncAvatar(avatar).catch(() => {});
      } else if (avatar && userData.avatar_url && userData.avatar_url.includes('cdn.discordapp.com') && userData.avatar_url !== avatar) {
        finalAvatar = avatar;
        await api.profile.syncAvatar(avatar).catch(() => {});
      }

      login({
        discord_id: userData.discord_id,
        ic_name: userData.ic_name,
        ic_phone: userData.ic_phone || undefined,
        avatar_url: finalAvatar || undefined,
        position_id: userData.position_id,
        role: userData.role,
        position: userData.positions as any
      });
      navigate('/dashboard');
    } catch (err: any) {
      console.error(err);
      await supabase.auth.signOut();
      showErrorAlert('เกิดข้อผิดพลาดบางอย่าง', err.message || 'Error during login flow');
      setIsCheckingAuth(false);
    } finally {
      checkingRef.current = false;
    }
  };

  const handleDiscordLogin = async () => {
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'discord',
        options: { redirectTo: window.location.origin }
      });
      if (error) throw error;
    } catch (error) {
      console.error('Error logging in:', error);
      showErrorAlert('ข้อผิดพลาด', 'เกิดปัญหาในการเข้าสู่ระบบ โปรดลองใหม่อีกครั้ง');
    }
  };

  const handleRegister = async (data: RegisterFormValues) => {
    setIsSubmitting(true);
    try {
      await api.profile.register({
        ic_name: data.icName.trim(),
        ic_phone: data.icPhone.trim(),
        avatar_url: avatarUrl || null,
      });
      await supabase.auth.signOut();
      enterpriseSwal.fire({
        title: 'ลงทะเบียนสำเร็จ!',
        text: 'ระบบได้บันทึกข้อมูลของคุณแล้ว โปรดรอผู้อำนวยการปรับสิทธิ์ให้คุณสามารถเข้าใช้งานระบบได้',
        icon: 'success'
      }).then(() => setIsRegistering(false));
    } catch (error: any) {
      showErrorAlert('ข้อผิดพลาด', `ไม่สามารถลงทะเบียนได้: ${error?.message || 'โปรดติดต่อผู้ดูแลระบบ'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestRehire = async (data: RehireFormValues) => {
    setIsSubmitting(true);
    try {
      await api.profile.requestRehire({
        ic_name: data.icName.trim(),
        ic_phone: data.icPhone.trim(),
        avatar_url: avatarUrl || null,
        reason: data.reason.trim(),
      });
      await supabase.auth.signOut();
      setResignedUser(null);
      setIsEditingRehire(false);
      enterpriseSwal.fire({
        title: 'ส่งคำขอขอกลับเข้าทำงานแล้ว!',
        text: 'ระบบได้ส่งคำขอไปยังผู้อำนวยการเรียบร้อยแล้ว โปรดรอการพิจารณาอนุมัติ',
        icon: 'success',
      });
    } catch (error: any) {
      showErrorAlert('ข้อผิดพลาด', `ไม่สามารถส่งคำขอได้: ${error?.message || 'โปรดติดต่อผู้ดูแลระบบ'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderRightContent = () => {
    if (isCheckingAuth) {
      return (
        <div
          key="loading"
          className="flex flex-col items-center justify-center w-full max-w-sm mx-auto text-center py-12 animate-in fade-in duration-150"
        >
          <div className="w-10 h-10 border-2 border-slate-200 border-t-purple-600 rounded-full animate-spin mb-4" />
          <h3 className="text-sm font-bold text-slate-800 m-0">กำลังตรวจสอบสิทธิ์การเข้าใช้งาน...</h3>
          <p className="text-xs text-slate-400 mt-1 m-0">Authenticating secure session</p>
        </div>
      );
    }

    if (resignedUser) {
      const requestedAtLabel = resignedUser.rehire_requested_at
        ? new Date(resignedUser.rehire_requested_at).toLocaleString('th-TH', {
            timeZone: 'Asia/Bangkok',
            dateStyle: 'medium',
            timeStyle: 'short',
          })
        : null;

      return (
        <div
          key="rehire"
          className="w-full max-w-[390px] mx-auto animate-in fade-in duration-150"
        >
          <div className="flex items-center gap-3 mb-5 pb-4 border-b border-slate-100">
            <UserAvatar
              src={avatarUrl || resignedUser.avatar_url}
              name={resignedUser.ic_name}
              alt="Avatar"
              className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200/70 flex items-center justify-center text-amber-700 font-bold overflow-hidden shrink-0"
            />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold mb-1">
                <span>สถานะ: พ้นสภาพ (Resigned)</span>
              </div>
              <h3 className="text-base font-bold text-slate-900 m-0 truncate">{resignedUser.ic_name}</h3>
              <p className="text-xs text-slate-500 m-0 mt-0.5 truncate">Discord ID: {discordId}</p>
            </div>
          </div>

          {resignedUser.rehire_requested_at && !isEditingRehire ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200/80 text-amber-950 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-800">
                  <Clock size={15} className="shrink-0" />
                  <span>ส่งคำขอขอกลับเข้าทำงานแล้ว (รออนุมัติ)</span>
                </div>
                {requestedAtLabel && (
                  <p className="text-[11px] text-amber-800/80 m-0">ยื่นคำขอเมื่อ: {requestedAtLabel}</p>
                )}
                {resignedUser.rehire_reason && (
                  <div className="p-2.5 rounded-lg bg-white/80 border border-amber-200/60 text-xs text-slate-700">
                    <span className="font-semibold text-slate-500 block text-[11px] mb-0.5">เหตุผลที่แจ้งไว้:</span>
                    {resignedUser.rehire_reason}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingRehire(true)}
                  className="w-full h-10 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer border-none flex items-center justify-center gap-1.5"
                >
                  <RotateCcw size={14} />
                  <span>แก้ไขและส่งคำขอใหม่</span>
                </button>
                <button
                  type="button"
                  className="w-full h-9 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                  onClick={async () => {
                    await supabase.auth.signOut();
                    setResignedUser(null);
                  }}
                >
                  ออกจากระบบ / กลับหน้าแรก
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitRehire(handleRequestRehire)} className="space-y-3.5">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 leading-relaxed">
                บัญชีของคุณเคยพ้นสภาพบุคลากรแล้ว หากต้องการกลับมาปฏิบัติหน้าที่ สามารถกรอกเหตุผลเพื่อส่งคำขอให้ผู้อำนวยการพิจารณาได้
                <span className="block text-[11px] text-slate-500 mt-1">
                  * เมื่อได้รับการรับกลับเข้าทำงาน ประวัติเวลาเวร คิว และใบลาเดิมจะถูกรีเซ็ตเพื่อเริ่มนับใหม่ทั้งหมด
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ชื่อ-นามสกุล IC <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  {...registerRehire('icName')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium"
                />
                {rehireErrors.icName && (
                  <span className="text-rose-500 text-xs mt-1 block font-medium">{rehireErrors.icName.message}</span>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  เบอร์โทรศัพท์ IC <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  {...registerRehire('icPhone')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium"
                />
                {rehireErrors.icPhone && (
                  <span className="text-rose-500 text-xs mt-1 block font-medium">{rehireErrors.icPhone.message}</span>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  เหตุผลที่ขอกลับเข้าทำงาน <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  {...registerRehire('reason')}
                  placeholder="ระบุเหตุผลและความพร้อมในการกลับมาปฏิบัติหน้าที่..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium resize-none"
                />
                {rehireErrors.reason && (
                  <span className="text-rose-500 text-xs mt-1 block font-medium">{rehireErrors.reason.message}</span>
                )}
              </div>

              <div className="pt-1 flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full h-10 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-semibold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>กำลังส่งคำขอ...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw size={14} />
                      <span>ส่งคำขอขอกลับเข้าทำงาน</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  className="w-full h-9 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                  onClick={async () => {
                    if (resignedUser.rehire_requested_at) {
                      setIsEditingRehire(false);
                    } else {
                      await supabase.auth.signOut();
                      setResignedUser(null);
                    }
                  }}
                >
                  {resignedUser.rehire_requested_at ? 'กลับไปหน้าสถานะคำขอ' : 'ยกเลิก / กลับหน้าแรก'}
                </button>
              </div>
            </form>
          )}
        </div>
      );
    }

    if (isRegistering) {
      return (
        <div
          key="register"
          className="w-full max-w-[380px] mx-auto animate-in fade-in duration-150"
        >
          <div className="flex items-center gap-3 mb-6 pb-5 border-b border-slate-100">
            <UserAvatar
              src={avatarUrl}
              alt="Avatar"
              className="w-12 h-12 rounded-xl bg-purple-50 border border-purple-200/60 flex items-center justify-center text-purple-600 overflow-hidden shrink-0"
              fallback={<Users size={22} />}
            />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 m-0">ลงทะเบียนบุคลากรใหม่</h3>
              <p className="text-xs text-slate-500 m-0 mt-0.5 truncate">Discord ID: {discordId}</p>
            </div>
          </div>

          <form onSubmit={handleSubmit(handleRegister)} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                ชื่อ-นามสกุล IC <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                {...register('icName')}
                placeholder="เช่น นพ. ธนาวิน ศรีสุข"
                className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium"
              />
              {errors.icName && (
                <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.icName.message}</span>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                เบอร์โทรศัพท์ IC <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                {...register('icPhone')}
                placeholder="เช่น 081-234-5678"
                className="w-full px-3 py-2 rounded-lg border border-slate-200/90 text-xs bg-slate-50/60 focus:bg-white text-slate-800 outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 transition-all font-medium"
              />
              {errors.icPhone && (
                <span className="text-rose-500 text-xs mt-1 block font-medium">{errors.icPhone.message}</span>
              )}
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button 
                type="submit" 
                disabled={isSubmitting}
                className="w-full h-10 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-semibold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
              >
                {isSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>กำลังบันทึกข้อมูล...</span>
                  </>
                ) : (
                  <>
                    <span>บันทึกและส่งคำขอสิทธิ์</span>
                    <ChevronRight size={14} />
                  </>
                )}
              </button>

              <button
                type="button"
                className="w-full h-9 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                onClick={async () => { await supabase.auth.signOut(); setIsRegistering(false); }}
              >
                ยกเลิก
              </button>
            </div>
          </form>
        </div>
      );
    }

    return (
      <div
        key="login"
        className="w-full max-w-[380px] mx-auto flex flex-col animate-in fade-in duration-150"
      >
        <div className="mb-6 text-center sm:text-left">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-50 text-purple-700 border border-purple-200/60 text-[10px] font-bold uppercase tracking-wider mb-3">
            <Lock size={12} className="text-purple-600" />
            <span>Secure Medical Gateway</span>
          </div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight m-0">
            ลงชื่อเข้าใช้งานระบบ
          </h2>
          <p className="text-xs text-slate-500 mt-1.5 leading-relaxed m-0">
            เข้าสู่ระบบปฏิบัติงานสำหรับแพทย์และบุคลากรทางการแพทย์ WIP TOWN
          </p>
        </div>

        {/* Discord OAuth Action */}
        <button 
          type="button"
          onClick={handleDiscordLogin}
          className="w-full h-11 bg-[#5865F2] hover:bg-[#4752C4] active:scale-[0.99] text-white rounded-lg font-semibold text-xs transition-all shadow-sm flex items-center justify-center gap-2.5 cursor-pointer border-none mb-6"
        >
          <DiscordIcon />
          <span>เข้าสู่ระบบด้วย Discord</span>
        </button>

        {/* Minimal Security Info Note */}
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <Shield size={16} className="text-purple-600 shrink-0 mt-0.5" />
          <p className="text-[11px] text-slate-500 m-0 leading-relaxed font-normal">
            ระบบจะเชื่อมต่อข้อมูลบัญชี Discord เพื่อตรวจสอบสิทธิ์และสถานะการปฏิบัติงานเท่านั้น ข้อมูลทั้งหมดถูกรักษาความปลอดภัยตามมาตรฐานของหน่วยงานแพทย์
          </p>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex w-full font-sans bg-[#fafafa] antialiased select-none">
      
      {/* LEFT - Minimal Clean White Clinical Hero (Visible on md+) */}
      <div className="hidden md:flex flex-col w-[45%] lg:w-[42%] bg-white border-r border-slate-200/80 p-10 lg:p-12 justify-between relative overflow-hidden">
        
        {/* Top: Brand Header */}
        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl bg-purple-50/70 border border-purple-200/80 flex items-center justify-center shrink-0 overflow-hidden shadow-2xs">
              <img
                src="/logo.png"
                alt="Logo"
                width={30}
                height={30}
                className="w-7 h-7 object-contain shrink-0"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-black tracking-tight text-slate-900">MEDIC</span>
                <span className="text-[10px] font-mono font-bold text-purple-600 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200/60">V2.0</span>
              </div>
              <span className="text-[11px] font-medium text-slate-400 tracking-wider">WIP TOWN MEDICAL SERVICE</span>
            </div>
          </div>

          <h1 className="text-3xl font-black text-slate-900 tracking-tight leading-snug m-0">
            ระบบบริหารจัดการ<br />
            <span className="text-purple-700">หน่วยงานแพทย์แบบครบวงจร</span>
          </h1>
          <p className="text-xs text-slate-500 mt-2 leading-relaxed max-w-sm">
            ศูนย์กลางข้อมูลการปฏิบัติงานของแพทย์ บริหารคิวผู้ป่วย บันทึกเวลาเข้า-ออกเวร คำนวณค่าตอบแทน และบริหารจัดการคลังเวชภัณฑ์
          </p>
        </div>

        {/* Middle: Minimal Clean Telemetry Badges */}
        <div className="relative z-10 flex flex-col gap-2.5 my-8">
          <div className="flex items-center gap-3 p-3 bg-slate-50/80 border border-slate-200/80 rounded-xl">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/60 flex items-center justify-center text-emerald-600 shrink-0">
              <Activity size={16} />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-800">24/7 Realtime Live Service</div>
              <div className="text-[11px] text-slate-500 font-medium">ตรวจจับสถานะบุคลากรในเวรแบบเรียลไทม์</div>
            </div>
          </div>

          <div className="flex items-center gap-3 p-3 bg-slate-50/80 border border-slate-200/80 rounded-xl">
            <div className="w-8 h-8 rounded-lg bg-purple-50 border border-purple-200/60 flex items-center justify-center text-purple-600 shrink-0">
              <Stethoscope size={16} />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-800">Patient Queue Automation</div>
              <div className="text-[11px] text-slate-500 font-medium">รันคิวผู้ป่วย เรียกเคส และรายงานโบนัสรันคิว</div>
            </div>
          </div>

          <div className="flex items-center gap-3 p-3 bg-slate-50/80 border border-slate-200/80 rounded-xl">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/60 flex items-center justify-center text-blue-600 shrink-0">
              <CheckCircle2 size={16} />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-800">High Precision Salary Engine</div>
              <div className="text-[11px] text-slate-500 font-medium">คำนวณชั่วโมงเวร ค่ารอบเวร และสลิปพิมพ์มาตรฐาน</div>
            </div>
          </div>
        </div>

        {/* Bottom: Version & Copyright */}
        <div className="relative z-10 pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 font-medium">
          <span>WIP TOWN • Medic Division</span>
          <span>Version 2.0</span>
        </div>
      </div>

      {/* RIGHT - Auth Gateway Container */}
      <div className="w-full md:w-[55%] lg:w-[58%] flex items-center justify-center p-6 sm:p-12 relative bg-[#fafafa]">
        {/* Mobile Logo (Visible only on small screens) */}
        <div className="md:hidden absolute top-6 left-6 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
            <img
              src="/logo.png"
              alt="Logo"
              width={24}
              height={24}
              className="w-6 h-6 object-contain"
            />
          </div>
          <span className="font-bold text-xs text-slate-900 tracking-tight">MEDIC V2 • WIP TOWN</span>
        </div>

        <div className="w-full max-w-[420px] bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-sm">
          {maintenance?.enabled && (
            <div className="mb-5 p-3.5 rounded-xl bg-amber-50/90 border border-amber-200 text-amber-950 flex items-start gap-3">
              <div className="w-7 h-7 rounded-lg bg-amber-100 border border-amber-300/60 flex items-center justify-center text-amber-700 shrink-0 mt-0.5">
                <Wrench size={14} className="animate-pulse" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-bold text-amber-900">{maintenance.title || 'โหมดพัฒนาและปรับปรุงระบบ'}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-mono font-bold">Maintenance</span>
                </div>
                <p className="mt-1 text-[11px] text-amber-800 leading-relaxed font-normal m-0">
                  {maintenance.message || 'ระบบกำลังอยู่ระหว่างการปรับปรุงชั่วคราว เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถเข้าใช้งานได้'}
                </p>
                {maintenance.estimated_end && (
                  <div className="mt-1.5 text-[10px] font-semibold text-amber-800">
                    ⏱️ คาดว่าจะเสร็จสิ้น: <span className="font-bold text-amber-950">{maintenance.estimated_end}</span>
                  </div>
                )}
              </div>
            </div>
          )}
          {renderRightContent()}
        </div>
      </div>

    </div>
  );
}
