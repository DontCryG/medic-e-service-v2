import {
  X,
  History,
  UserPlus,
  UserCheck,
  UserX,
  ArrowRight,
  LogOut,
  RotateCcw,
  ShieldAlert,
  UserCog,
  Calendar,
} from 'lucide-react';
import UserAvatar from '@/components/common/UserAvatar';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { usePersonnelHistory, type TimelineEventType } from '../hooks/usePersonnelHistory';
import { formatPersonnelDateTime, getRoleDisplayLabel } from '../utils/personnelUtils';

interface PersonnelHistoryModalProps {
  user: any;
  onClose: () => void;
  onApproveClick?: (user: any) => void;
  onRehireClick?: (user: any) => void;
}

const EVENT_STYLE_MAP: Record<
  TimelineEventType,
  {
    label: string;
    badgeClass: string;
    iconBgClass: string;
    Icon: typeof History;
  }
> = {
  registered: {
    label: 'ลงทะเบียนเข้าสู่ระบบ',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    iconBgClass: 'bg-sky-100 text-sky-700 border-sky-200',
    Icon: UserPlus,
  },
  approved: {
    label: 'อนุมัติเข้าทำงาน',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    iconBgClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    Icon: UserCheck,
  },
  rejected: {
    label: 'ปฏิเสธคำขอลงทะเบียน',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80',
    iconBgClass: 'bg-rose-100 text-rose-700 border-rose-200',
    Icon: UserX,
  },
  role_changed: {
    label: 'ปรับบทบาท / ตำแหน่ง',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    iconBgClass: 'bg-indigo-100 text-indigo-700 border-indigo-200',
    Icon: UserCog,
  },
  resigned: {
    label: 'ลาออก / พ้นสภาพ',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80',
    iconBgClass: 'bg-rose-100 text-rose-700 border-rose-200',
    Icon: LogOut,
  },
  rehire_requested: {
    label: 'ยื่นคำขอขอกลับเข้าทำงาน',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80',
    iconBgClass: 'bg-amber-100 text-amber-700 border-amber-200',
    Icon: RotateCcw,
  },
  rehired: {
    label: 'รับกลับเข้าทำงาน',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200/80',
    iconBgClass: 'bg-teal-100 text-teal-700 border-teal-200',
    Icon: RotateCcw,
  },
  rehire_rejected: {
    label: 'ปฏิเสธคำขอขอกลับเข้าทำงาน',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200/80',
    iconBgClass: 'bg-slate-100 text-slate-600 border-slate-200',
    Icon: ShieldAlert,
  },
};

export default function PersonnelHistoryModal({
  user,
  onClose,
  onApproveClick,
  onRehireClick,
}: PersonnelHistoryModalProps) {
  useEscapeKey(onClose);
  const { data, isLoading, error } = usePersonnelHistory(user?.discord_id);

  const entries = data?.entries ?? [];
  const resignLeaves = data?.resignLeaves ?? [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ประวัติบุคลากรและการลาออก"
      className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-xl overflow-hidden border border-slate-200/90 animate-in zoom-in-98 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100 bg-white shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-200/70 flex items-center justify-center text-indigo-600">
              <History size={17} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 m-0">ประวัติบุคลากรและการลาออก</h2>
              <p className="text-[11px] text-slate-400 m-0 mt-0.5">
                บันทึกถาวรตั้งแต่ลงทะเบียน การปรับตำแหน่ง การลาออก และรับกลับเข้าทำงาน
              </p>
            </div>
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

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* User Summary Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-slate-50/90 rounded-xl border border-slate-200/80">
            <div className="flex items-center gap-3 min-w-0">
              <UserAvatar
                src={user.avatar_url}
                name={user.ic_name}
                alt="Avatar"
                className="w-11 h-11 rounded-lg bg-purple-100 text-purple-700 border border-purple-200/60 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0"
              />
              <div className="min-w-0">
                <div className="font-bold text-sm text-slate-900 truncate">{user.ic_name}</div>
                <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap mt-0.5">
                  <span>{getRoleDisplayLabel(user.role)}</span>
                  <span>•</span>
                  <span>ตำแหน่ง: {user.positions?.name || '-'}</span>
                  <span>•</span>
                  <span className="font-mono">ID: {user.discord_id}</span>
                </div>
              </div>
            </div>

            {user.role === 'user' && onApproveClick && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onApproveClick(user);
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold border-none cursor-pointer flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <UserCheck size={14} />
                <span>อนุมัติเข้าทำงาน</span>
              </button>
            )}

            {user.role === 'resigned' && onRehireClick && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRehireClick(user);
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold border-none cursor-pointer flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <RotateCcw size={14} />
                <span>รับกลับเข้าทำงาน</span>
              </button>
            )}
          </div>

          {/* Summary Counters */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/70">
              <div className="text-[11px] font-semibold text-emerald-700">อนุมัติเข้างาน</div>
              <div className="text-lg font-black text-emerald-900 mt-0.5 tabular-nums">
                {data?.approvedCount ?? 0} <span className="text-xs font-medium">ครั้ง</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200/70">
              <div className="text-[11px] font-semibold text-rose-700">ประวัติลาออก/พ้นสภาพ</div>
              <div className="text-lg font-black text-rose-900 mt-0.5 tabular-nums">
                {data?.resignedCount ?? 0} <span className="text-xs font-medium">ครั้ง</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-teal-50/60 border border-teal-200/70">
              <div className="text-[11px] font-semibold text-teal-700">รับกลับเข้าทำงาน</div>
              <div className="text-lg font-black text-teal-900 mt-0.5 tabular-nums">
                {data?.rehiredCount ?? 0} <span className="text-xs font-medium">ครั้ง</span>
              </div>
            </div>
          </div>

          {/* Timeline */}
          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-400 text-xs gap-2">
              <div className="w-6 h-6 border-2 border-slate-200 border-t-purple-600 rounded-full animate-spin" />
              <span>กำลังโหลดประวัติบุคลากร...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              ไม่สามารถโหลดประวัติได้: {(error as Error).message}
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 bg-slate-50/70 rounded-xl border border-slate-200/70">
              ยังไม่มีบันทึกประวัติสำหรับบุคลากรท่านนี้
            </div>
          ) : (
            <div className="relative pl-6 space-y-3.5 before:content-[''] before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
              {entries.map((entry) => {
                const meta = EVENT_STYLE_MAP[entry.event_type];
                const Icon = meta.Icon;
                const hasRoleTransition =
                  entry.previous_role && entry.new_role && entry.previous_role !== entry.new_role;
                const hasPositionTransition =
                  (entry.previous_position_name || entry.new_position_name) &&
                  entry.previous_position_name !== entry.new_position_name;

                return (
                  <div key={entry.id} className="relative">
                    <div
                      className={`absolute -left-6 top-1 w-6 h-6 rounded-full border flex items-center justify-center shadow-2xs ${meta.iconBgClass}`}
                    >
                      <Icon size={12} />
                    </div>

                    <div
                      className={`p-3.5 rounded-xl border bg-white ${
                        entry.event_type === 'resigned'
                          ? 'border-rose-200 bg-rose-50/20'
                          : entry.event_type === 'rehired'
                          ? 'border-teal-200 bg-teal-50/20'
                          : 'border-slate-200/90'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="text-[11px] text-slate-400 font-medium">
                          {formatPersonnelDateTime(entry.created_at)}
                        </span>
                      </div>

                      {(hasRoleTransition || hasPositionTransition || entry.new_role) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700 mb-1.5">
                          {hasRoleTransition ? (
                            <span className="inline-flex items-center gap-1 font-medium">
                              <span className="text-slate-500">{getRoleDisplayLabel(entry.previous_role)}</span>
                              <ArrowRight size={12} className="text-slate-400" />
                              <span className="font-bold text-slate-900">{getRoleDisplayLabel(entry.new_role)}</span>
                            </span>
                          ) : entry.new_role ? (
                            <span className="font-medium text-slate-600">
                              บทบาท: <span className="text-slate-900 font-bold">{getRoleDisplayLabel(entry.new_role)}</span>
                            </span>
                          ) : null}

                          {hasPositionTransition ? (
                            <span className="inline-flex items-center gap-1 font-medium">
                              <span className="text-slate-500">ตำแหน่ง: {entry.previous_position_name || '-'}</span>
                              <ArrowRight size={12} className="text-slate-400" />
                              <span className="font-bold text-purple-700">{entry.new_position_name || '-'}</span>
                            </span>
                          ) : entry.new_position_name ? (
                            <span className="font-medium text-slate-600">
                              ตำแหน่ง: <span className="font-bold text-purple-700">{entry.new_position_name}</span>
                            </span>
                          ) : null}
                        </div>
                      )}

                      {entry.leave_period && (
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 mb-1.5">
                          <Calendar size={12} />
                          <span>วันที่มีผลตามคำขอ: {entry.leave_period}</span>
                        </div>
                      )}

                      {entry.reason && (
                        <div
                          className={`text-xs leading-relaxed p-2.5 rounded-lg border mt-1 ${
                            entry.event_type === 'resigned'
                              ? 'bg-rose-50/70 border-rose-200/70 text-rose-950'
                              : 'bg-slate-50/80 border-slate-200/70 text-slate-700'
                          }`}
                        >
                          <span className="font-semibold text-[11px] text-slate-500 block mb-0.5">
                            {entry.event_type === 'resigned' ? 'เหตุผลการลาออก / พ้นสภาพ:' : 'เหตุผล / หมายเหตุ:'}
                          </span>
                          {entry.reason}
                        </div>
                      )}

                      {entry.actor_name && (
                        <div className="text-[11px] text-slate-400 mt-2">
                          ผู้ดำเนินการ: <span className="font-semibold text-slate-600">{entry.actor_name}</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Unapproved/Rejected Resignation Leave Requests Reference (if any) */}
          {resignLeaves.some((l) => l.status !== 'approved') && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-bold text-slate-700">คำขอลาออกอื่นๆ (รออนุมัติ / ไม่อนุมัติ)</div>
              <div className="space-y-2">
                {resignLeaves
                  .filter((l) => l.status !== 'approved')
                  .map((l) => (
                    <div
                      key={l.id}
                      className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/60 text-xs flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-700">
                          สถานะ: {l.status === 'pending' ? 'รออนุมัติ' : 'ปฏิเสธคำขอลาออก'} ({l.start_date})
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {formatPersonnelDateTime(l.created_at)}
                        </span>
                      </div>
                      <div className="text-slate-600">เหตุผล: {l.reason}</div>
                      {l.admin_comment && (
                        <div className="text-slate-500 text-[11px]">หมายเหตุแอดมิน: {l.admin_comment}</div>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
}
