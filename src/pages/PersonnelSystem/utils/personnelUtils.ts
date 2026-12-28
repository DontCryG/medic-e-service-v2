import type { QueryClient } from '@tanstack/react-query';

export interface SalaryRate {
  position_name: string;
  rank?: number;
}

export interface RoleOption {
  value: string;
  label: string;
}

export const ACTIVE_STAFF_ROLE_OPTIONS: RoleOption[] = [
  { value: 'medic', label: 'Medic (เจ้าหน้าที่แพทย์)' },
  { value: 'management', label: 'Management (ฝ่ายบริหาร)' },
  { value: 'co-director', label: 'Co-Director (ผู้ช่วยผู้อำนวยการ)' },
  { value: 'deputy_director', label: 'Deputy Director (รองผู้อำนวยการ)' },
  { value: 'director', label: 'Director (ผู้อำนวยการ)' },
  { value: 'admin', label: 'Admin (ผู้ดูแลระบบ)' },
];

export const ALL_ROLE_OPTIONS: RoleOption[] = [
  { value: 'user', label: 'User (บุคคลทั่วไป / รออนุมัติ)' },
  ...ACTIVE_STAFF_ROLE_OPTIONS,
  { value: 'resigned', label: 'Resigned (ลาออก/พ้นสภาพ)' },
];

const ROLE_LABELS: Record<string, string> = {
  user: 'User (รออนุมัติ)',
  medic: 'Medic (เจ้าหน้าที่แพทย์)',
  management: 'Management (ฝ่ายบริหาร)',
  'co-director': 'Co-Director (ผู้ช่วยผู้อำนวยการ)',
  deputy_director: 'Deputy Director (รองผู้อำนวยการ)',
  director: 'Director (ผู้อำนวยการ)',
  admin: 'Admin (ผู้ดูแลระบบ)',
  superadmin: 'Superadmin',
  resigned: 'Resigned (ลาออก/พ้นสภาพ)',
};

export const getRoleDisplayLabel = (role: string | null | undefined): string => {
  if (!role) return '-';
  const normalized = role.trim().toLowerCase();
  return ROLE_LABELS[normalized] ?? role;
};

export const formatPersonnelDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
};

export const getPositionRank = (position: string | undefined | null, salaryRates: SalaryRate[] = []): number => {
  if (!position) return 99;
  const cleanPosition = position.replace(' (พ้นสภาพ)', '').trim();
  const rateData = salaryRates.find(r => r.position_name === cleanPosition);
  return rateData ? Number(rateData.rank ?? 99) : 99;
};

export const getInitial = (name: string | undefined | null): string => name ? name.charAt(0).toUpperCase() : '?';

export function invalidateAfterRehire(queryClient: QueryClient, discordId: string) {
  queryClient.invalidateQueries({ queryKey: ['users'] });
  queryClient.invalidateQueries({ queryKey: ['personnel_history', discordId] });
  queryClient.invalidateQueries({ queryKey: ['duty'] });
  queryClient.invalidateQueries({ queryKey: ['leaves'] });
  queryClient.invalidateQueries({ queryKey: ['queue_users'] });
  queryClient.invalidateQueries({ queryKey: ['queue_manager_history'] });
  queryClient.invalidateQueries({ queryKey: ['salary'] });
  queryClient.invalidateQueries({ queryKey: ['analytics'] });
  queryClient.invalidateQueries({ queryKey: ['notifications'] });
}
