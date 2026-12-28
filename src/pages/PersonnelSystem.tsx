import { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { showConfirmDialog, showToastSuccess, showToastError } from '@/utils/alert';
import { escapeHtml } from '@/utils/sanitize';
import { Users } from 'lucide-react';
import PageHeader from '@/components/common/PageHeader';

import PersonnelTable from './PersonnelSystem/components/PersonnelTable';
import { isAdmin } from '@/utils/permissions';

const EditPersonnelModal = lazy(() => import('./PersonnelSystem/components/EditPersonnelModal'));
const AddDutyModal = lazy(() => import('./PersonnelSystem/components/AddDutyModal'));
const ApproveRehireModal = lazy(() => import('./PersonnelSystem/components/ApproveRehireModal'));
const PersonnelHistoryModal = lazy(() => import('./PersonnelSystem/components/PersonnelHistoryModal'));
import { useUsers, isPendingRegistration, isPendingRehire } from '../hooks/useUsers';
import { usePositions } from '../hooks/usePositions';
import { useDebounce } from '../hooks/useDebounce';

const VALID_PERSONNEL_TABS = new Set([
  'all',
  'admin',
  'medic',
  'user',
  'rehire_pending',
  'resigned',
]);

export interface PersonnelSystemProps {
  profile: any;
}

export default function PersonnelSystem({ profile }: PersonnelSystemProps) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');

  const { data: usersData, isLoading: loadingUsers } = useUsers();
  const { data: positionsData, isLoading: loadingPositions } = usePositions();

  const loading = loadingUsers || loadingPositions;
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 300);
  const [filterRole, setFilterRole] = useState(() =>
    tabParam && VALID_PERSONNEL_TABS.has(tabParam) ? tabParam : 'all'
  );

  useEffect(() => {
    if (tabParam && VALID_PERSONNEL_TABS.has(tabParam)) {
      setFilterRole(tabParam);
    } else if (!tabParam) {
      setFilterRole('all');
    }
  }, [tabParam]);

  const handleFilterRoleChange = (nextRole: string) => {
    setFilterRole(nextRole);
    const nextParams = new URLSearchParams(searchParams);
    if (nextRole && nextRole !== 'all') {
      nextParams.set('tab', nextRole);
    } else {
      nextParams.delete('tab');
    }
    setSearchParams(nextParams, { replace: true });
  };

  // Modal states
  const [editingUser, setEditingUser] = useState<any>(null);
  const [addingDutyUser, setAddingDutyUser] = useState<any>(null);
  const [approvalModal, setApprovalModal] = useState<{ mode: 'approve' | 'rehire'; user: any } | null>(null);
  const [historyUser, setHistoryUser] = useState<any>(null);

  const { users, pendingRegistrations, pendingRehires } = useMemo(() => {
    if (!usersData?.raw) {
      return { users: [], pendingRegistrations: [], pendingRehires: [] };
    }
    const sortedData = [...usersData.raw].sort((a, b) => {
      const rankA = a.positions?.rank ?? 99;
      const rankB = b.positions?.rank ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });

    const pendingNew = sortedData.filter(isPendingRegistration);
    const pendingRet = sortedData
      .filter(isPendingRehire)
      .sort(
        (a, b) =>
          new Date(b.rehire_requested_at || 0).getTime() -
          new Date(a.rehire_requested_at || 0).getTime()
      );

    return { users: sortedData, pendingRegistrations: pendingNew, pendingRehires: pendingRet };
  }, [usersData]);

  const availablePositions = useMemo(() => {
    return positionsData || [];
  }, [positionsData]);

  const filteredUsers = users.filter((user) => {
    const q = debouncedSearchQuery.toLowerCase();
    const matchesSearch =
      (user.ic_name || '').toLowerCase().includes(q) ||
      (user.discord_id || '').toLowerCase().includes(q) ||
      (user.ic_phone || '').toLowerCase().includes(q);

    let matchesRole = true;
    if (filterRole === 'admin') {
      matchesRole = isAdmin(user.role);
    } else if (filterRole === 'medic') {
      matchesRole = user.role === 'medic';
    } else if (filterRole === 'user') {
      matchesRole = user.role === 'user';
    } else if (filterRole === 'rehire_pending') {
      matchesRole = user.role === 'resigned' && Boolean(user.rehire_requested_at);
    } else if (filterRole === 'resigned') {
      matchesRole = user.role === 'resigned';
    }

    return matchesSearch && matchesRole;
  });

  const handleRejectRegistration = async (user: any) => {
    const result = await showConfirmDialog({
      title: 'ปฏิเสธคำขอลงทะเบียน?',
      html: `ต้องการปฏิเสธและลบคำขอของ <b>${escapeHtml(user.ic_name || '')}</b> ใช่หรือไม่?<br/><span class="text-slate-400 text-xs mt-1 block">(ระบบจะบันทึกประวัติการปฏิเสธไว้และนำรายชื่อนี้ออกจากคิวรออนุมัติ)</span>`,
      icon: 'warning',
      input: 'text',
      inputPlaceholder: 'ระบุเหตุผล (ไม่บังคับ)...',
      confirmButtonColor: '#e11d48',
      confirmButtonText: 'ปฏิเสธคำขอ',
    });

    if (result.isConfirmed) {
      try {
        await api.admin.rejectRegistration({
          target_discord_id: user.discord_id,
          reason: typeof result.value === 'string' ? result.value.trim() || null : null,
        });
        showToastSuccess('ปฏิเสธคำขอลงทะเบียนเรียบร้อยแล้ว');
        queryClient.invalidateQueries({ queryKey: ['users'] });
        queryClient.invalidateQueries({ queryKey: ['personnel_history', user.discord_id] });
      } catch (error: any) {
        showToastError('เกิดข้อผิดพลาด: ' + (error?.message || 'ไม่สามารถดำเนินการได้'));
      }
    }
  };

  const handleRejectRehire = async (user: any) => {
    const result = await showConfirmDialog({
      title: 'ปฏิเสธคำขอขอกลับเข้าทำงาน?',
      html: `ต้องการปฏิเสธคำขอขอกลับเข้าทำงานของ <b>${escapeHtml(user.ic_name || '')}</b> ใช่หรือไม่?<br/><span class="text-slate-400 text-xs mt-1 block">(บัญชีจะยังคงสถานะพ้นสภาพและบันทึกเหตุผลลงประวัติถาวร)</span>`,
      icon: 'warning',
      input: 'text',
      inputPlaceholder: 'ระบุเหตุผล (ไม่บังคับ)...',
      confirmButtonColor: '#e11d48',
      confirmButtonText: 'ปฏิเสธคำขอ',
    });

    if (result.isConfirmed) {
      try {
        await api.admin.rejectRehire({
          target_discord_id: user.discord_id,
          reason: typeof result.value === 'string' ? result.value.trim() || null : null,
        });
        showToastSuccess('ปฏิเสธคำขอขอกลับเข้าทำงานเรียบร้อยแล้ว');
        queryClient.invalidateQueries({ queryKey: ['users'] });
        queryClient.invalidateQueries({ queryKey: ['personnel_history', user.discord_id] });
      } catch (error: any) {
        showToastError('เกิดข้อผิดพลาด: ' + (error?.message || 'ไม่สามารถดำเนินการได้'));
      }
    }
  };

  const handleDeleteUser = async (user: any) => {
    const result = await showConfirmDialog({
      title: 'ยืนยันการลบข้อมูล?',
      html: `คุณต้องการลบข้อมูลของ <b>${escapeHtml(user.ic_name || '')}</b> ใช่หรือไม่?<br/><span class="text-rose-500 text-xs mt-1 block">(การกระทำนี้ไม่สามารถกู้คืนได้ ข้อมูลประวัติและบัญชีจะถูกลบออกจากระบบ)</span>`,
      icon: 'warning',
      confirmButtonColor: '#ef4444',
      confirmButtonText: 'ลบข้อมูล',
    });

    if (result.isConfirmed) {
      try {
        await api.admin.deleteUser(user.discord_id);
        showToastSuccess('ลบข้อมูลสำเร็จ');
        queryClient.invalidateQueries({ queryKey: ['users'] });
      } catch (error: any) {
        showToastError('เกิดข้อผิดพลาด: ' + (error.message || 'ไม่สามารถลบข้อมูลได้'));
      }
    }
  };

  return (
    <div className="w-full max-w-[1400px] mx-auto flex flex-col gap-6 animate-in fade-in duration-200">
      <PageHeader
        title="ระบบจัดการบุคลากร (Personnel System)"
        subtitle="บริหารจัดการรายชื่อแพทย์ อนุมัติผู้สมัครใหม่ รับกลับเข้าทำงาน และตรวจสอบประวัติการลาออก"
        icon={<Users size={18} />}
        iconTheme="orange"
        badge={{ label: 'ระบบจัดการ (Admin Only)', variant: 'admin' }}
      />

      <PersonnelTable
        profile={profile}
        filteredUsers={filteredUsers as any}
        pendingRegistrations={pendingRegistrations as any}
        pendingRehires={pendingRehires as any}
        loading={loading}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        filterRole={filterRole}
        setFilterRole={handleFilterRoleChange}
        onApproveClick={(u) => setApprovalModal({ mode: 'approve', user: u })}
        onRejectRegistration={handleRejectRegistration}
        onRehireClick={(u) => setApprovalModal({ mode: 'rehire', user: u })}
        onRejectRehire={handleRejectRehire}
        onHistoryClick={setHistoryUser}
        onEditClick={setEditingUser}
        onAddDutyClick={setAddingDutyUser}
        onDeleteUser={handleDeleteUser}
      />

      {approvalModal && (
        <Suspense fallback={null}>
          <ApproveRehireModal
            mode={approvalModal.mode}
            user={approvalModal.user}
            availablePositions={availablePositions}
            onClose={() => setApprovalModal(null)}
            onSuccess={() => setApprovalModal(null)}
          />
        </Suspense>
      )}

      {historyUser && (
        <Suspense fallback={null}>
          <PersonnelHistoryModal
            user={historyUser}
            onClose={() => setHistoryUser(null)}
            onApproveClick={(u) => setApprovalModal({ mode: 'approve', user: u })}
            onRehireClick={(u) => setApprovalModal({ mode: 'rehire', user: u })}
          />
        </Suspense>
      )}

      {editingUser && (
        <Suspense fallback={null}>
          <EditPersonnelModal
            user={editingUser}
            availablePositions={availablePositions}
            onClose={() => setEditingUser(null)}
            onSuccess={() => {
              setEditingUser(null);
            }}
          />
        </Suspense>
      )}

      {addingDutyUser && (
        <Suspense fallback={null}>
          <AddDutyModal
            user={addingDutyUser}
            onClose={() => setAddingDutyUser(null)}
            onSuccess={() => {
              setAddingDutyUser(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
