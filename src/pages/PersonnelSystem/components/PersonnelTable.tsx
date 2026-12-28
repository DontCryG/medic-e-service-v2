import { memo } from 'react';
import {
  Users,
  Search,
  Edit2,
  Trash2,
  Clock,
  UserCheck,
  UserX,
  RotateCcw,
  History,
  BellRing,
} from 'lucide-react';
import UserAvatar from '@/components/common/UserAvatar';
import { isAdmin } from '@/utils/permissions';
import TableSkeleton from '@/components/common/TableSkeleton';
import EmptyState from '@/components/common/EmptyState';
import { formatPersonnelDateTime } from '../utils/personnelUtils';

export interface UserWithPosition {
  discord_id: string;
  ic_name: string;
  ic_phone?: string;
  avatar_url?: string;
  is_admin: boolean;
  role?: string;
  created_at?: string;
  rehire_requested_at?: string | null;
  rehire_reason?: string | null;
  positions?: {
    id: string;
    name: string;
    rank: number;
    oc_rate: number;
  };
}

interface PersonnelTableProps {
  profile: any;
  filteredUsers: UserWithPosition[];
  pendingRegistrations: UserWithPosition[];
  pendingRehires: UserWithPosition[];
  loading: boolean;
  searchQuery: string;
  setSearchQuery: (val: string) => void;
  filterRole: string;
  setFilterRole: (val: string) => void;
  onApproveClick: (user: UserWithPosition) => void;
  onRejectRegistration: (user: UserWithPosition) => void;
  onRehireClick: (user: UserWithPosition) => void;
  onRejectRehire: (user: UserWithPosition) => void;
  onHistoryClick: (user: UserWithPosition) => void;
  onEditClick: (user: UserWithPosition) => void;
  onAddDutyClick: (user: UserWithPosition) => void;
  onDeleteUser: (user: UserWithPosition) => Promise<void>;
}

const PersonnelTable = memo(function PersonnelTable({
  profile,
  filteredUsers,
  pendingRegistrations,
  pendingRehires,
  loading,
  searchQuery,
  setSearchQuery,
  filterRole,
  setFilterRole,
  onApproveClick,
  onRejectRegistration,
  onRehireClick,
  onRejectRehire,
  onHistoryClick,
  onEditClick,
  onAddDutyClick,
  onDeleteUser,
}: PersonnelTableProps) {
  const roleFilters = [
    { id: 'all', label: 'ทั้งหมด', count: 0, activeClass: 'bg-slate-900 text-white shadow-sm' },
    { id: 'admin', label: 'แอดมิน (Admin)', count: 0, activeClass: 'bg-red-600 text-white shadow-sm' },
    { id: 'medic', label: 'แพทย์ (Medic)', count: 0, activeClass: 'bg-purple-600 text-white shadow-sm' },
    {
      id: 'user',
      label: 'รออนุมัติ (User)',
      count: pendingRegistrations.length,
      activeClass: 'bg-amber-500 text-white shadow-sm',
    },
    {
      id: 'rehire_pending',
      label: 'ขอกลับเข้าทำงาน',
      count: pendingRehires.length,
      activeClass: 'bg-teal-600 text-white shadow-sm',
    },
    { id: 'resigned', label: 'พ้นสภาพ', count: 0, activeClass: 'bg-slate-600 text-white shadow-sm' },
  ];

  const hasPendingActions = !loading && (pendingRegistrations.length > 0 || pendingRehires.length > 0);

  return (
    <>
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row justify-between items-center flex-wrap gap-3 mb-6">
        <div className="flex items-center gap-2.5 bg-white px-3 py-1.5 rounded-lg shadow-2xs border border-slate-200/80 w-full md:max-w-[380px] focus-within:border-purple-600 focus-within:ring-1 focus-within:ring-purple-500/20 transition-all">
          <Search size={15} className="text-slate-400 shrink-0" />
          <input
            type="text"
            placeholder="ค้นหาด้วยชื่อ IC หรือเบอร์โทร..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-transparent border-none outline-none text-xs text-slate-800 placeholder:text-slate-400 font-medium"
          />
        </div>

        <div className="flex gap-1 bg-white p-1 rounded-lg shadow-2xs border border-slate-200/80 flex-wrap justify-center sm:justify-start">
          {roleFilters.map((f) => {
            const isActive = filterRole === f.id;
            return (
              <button
                key={f.id}
                type="button"
                className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer border-none transition-colors inline-flex items-center gap-1.5 ${
                  isActive ? f.activeClass : 'bg-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                }`}
                onClick={() => setFilterRole(f.id)}
              >
                <span>{f.label}</span>
                {f.count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                      isActive ? 'bg-white/25 text-white' : 'bg-rose-500 text-white'
                    }`}
                  >
                    {f.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Pending Approvals & Rehire Requests Queue */}
      {hasPendingActions && (
        <div className="bg-white rounded-xl p-5 shadow-2xs border border-amber-200/90 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-amber-50 text-amber-700 border border-amber-200/80 flex items-center justify-center shrink-0">
                <BellRing size={15} />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 m-0">
                  รายการรออนุมัติและขอกลับเข้าทำงาน ({pendingRegistrations.length + pendingRehires.length})
                </h2>
                <p className="text-[11px] text-slate-500 m-0 mt-0.5">
                  กดอนุมัติเพื่อกำหนดบทบาทและตำแหน่ง หรือตรวจสอบประวัติการลาออกก่อนพิจารณา
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {pendingRegistrations.map((u) => (
              <div
                key={`reg-${u.discord_id}`}
                className="p-3.5 rounded-xl border border-amber-200/70 bg-amber-50/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar
                    src={u.avatar_url}
                    name={u.ic_name}
                    alt="Avatar"
                    className="w-10 h-10 rounded-lg bg-amber-100 text-amber-800 border border-amber-200/80 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-xs text-slate-900 truncate">{u.ic_name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        ผู้สมัครใหม่
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {u.ic_phone || '-'} • สมัครเมื่อ {formatPersonnelDateTime(u.created_at)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onApproveClick(u)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold border-none cursor-pointer inline-flex items-center gap-1 transition-colors"
                  >
                    <UserCheck size={14} />
                    <span>อนุมัติ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRejectRegistration(u)}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-xs font-semibold cursor-pointer inline-flex items-center gap-1 transition-colors"
                  >
                    <UserX size={14} />
                    <span>ปฏิเสธ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onHistoryClick(u)}
                    title="ดูประวัติ"
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 cursor-pointer inline-flex items-center justify-center transition-colors"
                  >
                    <History size={14} />
                  </button>
                </div>
              </div>
            ))}

            {pendingRehires.map((u) => (
              <div
                key={`rehire-${u.discord_id}`}
                className="p-3.5 rounded-xl border border-teal-200/80 bg-teal-50/30 flex flex-col gap-2.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar
                      src={u.avatar_url}
                      name={u.ic_name}
                      alt="Avatar"
                      className="w-10 h-10 rounded-lg bg-teal-100 text-teal-800 border border-teal-200/80 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-xs text-slate-900 truncate">{u.ic_name}</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-800 border border-teal-200">
                          ขอกลับเข้าทำงาน
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {u.ic_phone || '-'} • ยื่นคำขอเมื่อ {formatPersonnelDateTime(u.rehire_requested_at)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onRehireClick(u)}
                      className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold border-none cursor-pointer inline-flex items-center gap-1 transition-colors"
                    >
                      <RotateCcw size={14} />
                      <span>รับกลับเข้าทำงาน</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRejectRehire(u)}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-xs font-semibold cursor-pointer inline-flex items-center gap-1 transition-colors"
                    >
                      <UserX size={14} />
                      <span>ปฏิเสธ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onHistoryClick(u)}
                      title="ดูประวัติและเหตุผลการลาออก"
                      className="p-1.5 rounded-lg bg-white hover:bg-indigo-50 text-indigo-600 border border-indigo-200 cursor-pointer inline-flex items-center justify-center transition-colors"
                    >
                      <History size={14} />
                    </button>
                  </div>
                </div>

                {u.rehire_reason && (
                  <div className="px-3 py-2 rounded-lg bg-white/85 border border-teal-200/60 text-xs text-slate-700">
                    <span className="font-semibold text-teal-800">เหตุผลที่ขอกลับ: </span>
                    {u.rehire_reason}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Table Card */}
      <div className="bg-white rounded-xl p-5 shadow-2xs border border-slate-200/80 overflow-hidden">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-md bg-amber-50 text-amber-700 border border-amber-200/60 flex items-center justify-center shrink-0">
              <Users size={16} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-800 m-0">ทะเบียนบุคลากรแพทย์</h2>
              <p className="text-[11px] text-slate-400 m-0 mt-0.5 font-normal">รายชื่อเจ้าหน้าที่ สิทธิ์การใช้งาน และตำแหน่งในหน่วยงาน</p>
            </div>
          </div>
          <span className="text-xs font-medium text-slate-600 bg-slate-100 px-2.5 py-1 rounded-md tabular-nums">
            ทั้งหมด {filteredUsers.length} คน
          </span>
        </div>

        {loading ? (
          <div className="py-4">
            <TableSkeleton rows={6} columns={5} />
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200/80">
            <table className="w-full border-collapse min-w-[850px] text-left">
              <thead>
                <tr className="bg-slate-50/80">
                  <th className="w-[28%] p-3 text-slate-600 font-bold border-b border-slate-100 text-xs uppercase tracking-wider">ข้อมูลบุคลากร (IC)</th>
                  <th className="w-[22%] p-3 text-slate-600 font-bold border-b border-slate-100 text-xs uppercase tracking-wider">ตำแหน่ง (Position)</th>
                  <th className="w-[16%] p-3 text-slate-600 font-bold border-b border-slate-100 text-xs uppercase tracking-wider">สิทธิ์ (Role)</th>
                  <th className="w-[16%] p-3 text-slate-600 font-bold border-b border-slate-100 text-xs uppercase tracking-wider">Discord ID</th>
                  <th className="w-[18%] p-3 text-slate-600 font-bold border-b border-slate-100 text-xs uppercase tracking-wider text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.length > 0 ? filteredUsers.map(user => {
                  const isPendingUser = user.role === 'user';
                  const isResignedUser = user.role === 'resigned';
                  const hasPendingRehire = isResignedUser && Boolean(user.rehire_requested_at);

                  return (
                    <tr key={user.discord_id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="p-3 text-slate-700 align-middle">
                        <div className="flex items-center gap-3">
                          <UserAvatar
                            src={user.avatar_url}
                            name={user.ic_name}
                            alt="Avatar"
                            className="w-7 h-7 rounded-md bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0 shadow-sm"
                          />
                          <div>
                            <div className="font-semibold text-slate-800 text-sm">{user.ic_name}</div>
                            <div className="text-xs text-slate-400 mt-0.5">{user.ic_phone || '-'}</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3 text-slate-700 text-sm font-medium align-middle">{user.positions?.name || '-'}</td>
                      <td className="p-3 align-middle">
                        <div className="flex flex-col items-start gap-1">
                          <span className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-block capitalize ${
                            isAdmin(user.role) 
                              ? "bg-red-50 text-red-600 border border-red-200" 
                              : user.role === "medic" 
                              ? "bg-purple-50 text-purple-700 border border-purple-200" 
                              : isPendingUser
                              ? "bg-amber-50 text-amber-700 border border-amber-200" 
                              : "bg-slate-100 text-slate-600 border border-slate-200"
                          }`}>
                            {user.role}
                          </span>
                          {hasPendingRehire && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                              ขอกลับเข้าทำงาน
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-slate-500 text-xs font-mono align-middle">{user.discord_id}</td>
                      <td className="p-3 align-middle">
                        <div className="flex gap-1.5 justify-end flex-wrap">
                          {isPendingUser && (
                            <>
                              <button
                                type="button"
                                aria-label={`อนุมัติ ${user.ic_name}`}
                                className="px-2 h-7 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors flex items-center gap-1 cursor-pointer text-[11px] font-bold"
                                onClick={() => onApproveClick(user)}
                                title="อนุมัติเข้าทำงาน"
                              >
                                <UserCheck size={14} />
                                <span>อนุมัติ</span>
                              </button>
                              <button
                                type="button"
                                aria-label={`ปฏิเสธ ${user.ic_name}`}
                                className="w-7 h-7 rounded-md border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors flex items-center justify-center cursor-pointer"
                                onClick={() => onRejectRegistration(user)}
                                title="ปฏิเสธการลงทะเบียน"
                              >
                                <UserX size={14} />
                              </button>
                            </>
                          )}

                          {isResignedUser && (
                            <>
                              <button
                                type="button"
                                aria-label={`รับกลับเข้าทำงาน ${user.ic_name}`}
                                className="px-2 h-7 rounded-md border border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100 transition-colors flex items-center gap-1 cursor-pointer text-[11px] font-bold"
                                onClick={() => onRehireClick(user)}
                                title="รับกลับเข้าทำงาน"
                              >
                                <RotateCcw size={13} />
                                <span>รับกลับ</span>
                              </button>
                              {hasPendingRehire && (
                                <button
                                  type="button"
                                  aria-label={`ปฏิเสธคำขอรับกลับ ${user.ic_name}`}
                                  className="w-7 h-7 rounded-md border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors flex items-center justify-center cursor-pointer"
                                  onClick={() => onRejectRehire(user)}
                                  title="ปฏิเสธคำขอขอกลับเข้าทำงาน"
                                >
                                  <UserX size={14} />
                                </button>
                              )}
                            </>
                          )}

                          <button
                            type="button"
                            aria-label={`ดูประวัติ ${user.ic_name}`}
                            className="w-7 h-7 rounded-md border border-indigo-200 bg-indigo-50 text-indigo-600 hover:bg-indigo-100 transition-colors flex items-center justify-center cursor-pointer"
                            onClick={() => onHistoryClick(user)}
                            title="ดูประวัติและเหตุผลการลาออก"
                          >
                            <History size={14} />
                          </button>

                          <button 
                            type="button"
                            aria-label={`แก้ไขข้อมูล ${user.ic_name}`}
                            className="w-7 h-7 rounded-md border border-blue-200 bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors flex items-center justify-center cursor-pointer" 
                            onClick={() => onEditClick(user)} 
                            title="แก้ไขข้อมูล"
                          >
                            <Edit2 size={14} />
                          </button>

                          {!isPendingUser && !isResignedUser && (
                            <button 
                              type="button"
                              aria-label={`เพิ่มเวลาเวรย้อนหลัง ${user.ic_name}`}
                              className="w-7 h-7 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors flex items-center justify-center cursor-pointer" 
                              onClick={() => onAddDutyClick(user)} 
                              title="เพิ่มเวลาเวรย้อนหลัง"
                            >
                              <Clock size={14} />
                            </button>
                          )}

                          {user.discord_id !== profile?.discord_id && (
                            <button 
                              type="button"
                              aria-label={`ลบข้อมูล ${user.ic_name}`}
                              className="w-7 h-7 rounded-md border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors flex items-center justify-center cursor-pointer" 
                              onClick={() => onDeleteUser(user)} 
                              title="ลบข้อมูลถาวร"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                }) : (
                  <tr>
                    <td colSpan={5} className="p-8">
                      <EmptyState 
                        title="ไม่พบข้อมูลบุคลากร" 
                        description="ลองเปลี่ยนคำค้นหาหรือตัวกรองบทบาท" 
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
});

export default PersonnelTable;
