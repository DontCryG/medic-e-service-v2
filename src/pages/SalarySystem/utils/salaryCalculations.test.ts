import { describe, it, expect } from 'vitest';
import { calculateSalary } from './salaryCalculations';

describe('calculateSalary', () => {
  const baseUser = {
    discord_id: '111111111111111111',
    ic_name: 'Dr. Test',
    positions: { name: 'แพทย์ทั่วไป', rank: 4, ic_rate: 55000, oc_rate: 10 },
  };

  it('does not double-count queue_manager_bonus when both duty_logs bonus row and queue_manager_logs exist', () => {
    const dutyLogs = [
      {
        id: 'd1',
        discord_id: baseUser.discord_id,
        clock_in: '2026-11-23T05:00:00.000Z', // 12:00 BKK
        clock_out: '2026-11-23T07:00:00.000Z',
        total_break_minutes: 0,
        total_duty_minutes: 120,
        duty_type: 'normal',
      },
      {
        id: 'd2',
        discord_id: baseUser.discord_id,
        clock_in: '2026-11-23T07:00:00.000Z',
        clock_out: '2026-11-23T09:00:00.000Z',
        total_break_minutes: 0,
        total_duty_minutes: 120,
        duty_type: 'queue_manager_bonus',
      },
    ];
    const qmLogs = [
      {
        id: 'q1',
        discord_id: baseUser.discord_id,
        start_time: '2026-11-23T05:00:00.000Z',
        end_time: '2026-11-23T07:00:00.000Z',
        duration_minutes: 120,
      },
    ];

    const [res] = calculateSalary([baseUser], dutyLogs, [], [], qmLogs, {});
    // 120 normal + 120 queue manager bonus = 240 mins (4h), NOT 360 mins (6h)
    expect(res.total_minutes).toBe(240);
    expect(res.total_hours).toBe(4);
    expect(res.ic_salary).toBe(4 * 55000);
  });

  it('still awards queue manager bonus when queue_manager_logs reaches 120m without a bonus duty_log row', () => {
    const dutyLogs = [
      {
        id: 'd1',
        discord_id: baseUser.discord_id,
        clock_in: '2026-11-23T05:00:00.000Z',
        clock_out: '2026-11-23T07:00:00.000Z',
        total_break_minutes: 0,
        total_duty_minutes: 120,
        duty_type: 'normal',
      },
    ];
    const qmLogs = [
      {
        id: 'q1',
        discord_id: baseUser.discord_id,
        start_time: '2026-11-23T05:00:00.000Z',
        end_time: '2026-11-23T07:00:00.000Z',
        duration_minutes: 120,
      },
    ];

    const [res] = calculateSalary([baseUser], dutyLogs, [], [], qmLogs, {});
    expect(res.total_minutes).toBe(240);
    expect(res.total_hours).toBe(4);
  });
});
