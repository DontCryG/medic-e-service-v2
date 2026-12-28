import { describe, it, expect } from 'vitest';
import {
  mergePersonnelTimeline,
  type PersonnelHistoryRow,
  type ResignLeaveRow,
} from './usePersonnelHistory';

function makeHistory(overrides: Partial<PersonnelHistoryRow>): PersonnelHistoryRow {
  return {
    id: 'h-1',
    discord_id: '111111111111111111',
    event_type: 'registered',
    previous_role: null,
    new_role: 'user',
    previous_position_id: null,
    previous_position_name: null,
    new_position_id: null,
    new_position_name: null,
    reason: null,
    actor_discord_id: null,
    actor_name: null,
    source_leave_id: null,
    created_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('mergePersonnelTimeline', () => {
  it('deduplicates linked resignation leave records and attaches leave_period', () => {
    const historyRows: PersonnelHistoryRow[] = [
      makeHistory({
        id: 'h-reg',
        event_type: 'registered',
        created_at: '2026-12-01T08:00:00.000Z',
      }),
      makeHistory({
        id: 'h-app',
        event_type: 'approved',
        previous_role: 'user',
        new_role: 'medic',
        created_at: '2026-12-02T08:00:00.000Z',
      }),
      makeHistory({
        id: 'h-res',
        event_type: 'resigned',
        previous_role: 'medic',
        new_role: 'resigned',
        reason: 'ติดเรียน (หมายเหตุแอดมิน: อนุมัติแล้ว)',
        source_leave_id: 'leave-1',
        created_at: '2026-12-10T08:00:00.000Z',
      }),
      makeHistory({
        id: 'h-reh',
        event_type: 'rehired',
        previous_role: 'resigned',
        new_role: 'medic',
        created_at: '2026-12-20T08:00:00.000Z',
      }),
    ];

    const leaves: ResignLeaveRow[] = [
      {
        id: 'leave-1',
        discord_id: '111111111111111111',
        start_date: '2026-12-10',
        end_date: '2026-12-10',
        reason: 'ติดเรียน',
        status: 'approved',
        approved_by: 'Dr. Admin',
        admin_comment: 'อนุมัติแล้ว',
        created_at: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 'leave-legacy',
        discord_id: '111111111111111111',
        start_date: '2026-11-01',
        end_date: '2026-11-01',
        reason: 'ลาออกรอบเก่า',
        status: 'approved',
        approved_by: 'Dr. Director',
        admin_comment: null,
        created_at: '2026-11-01T08:00:00.000Z',
      },
    ];

    const merged = mergePersonnelTimeline(historyRows, leaves);

    expect(merged.approvedCount).toBe(1);
    expect(merged.resignedCount).toBe(2);
    expect(merged.rehiredCount).toBe(1);
    expect(merged.entries).toHaveLength(5);

    // Sorted newest first
    expect(merged.entries[0].id).toBe('h-reh');
    expect(merged.entries[1].id).toBe('h-res');
    expect(merged.entries[1].leave_period).toBe('2026-12-10 – 2026-12-10');
    expect(merged.entries[4].id).toBe('leave-leave-legacy');
    expect(merged.entries[4].reason).toBe('ลาออกรอบเก่า');
  });
});
