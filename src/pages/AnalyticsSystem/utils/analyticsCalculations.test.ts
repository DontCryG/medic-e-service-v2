import { describe, it, expect } from 'vitest';
import { computeHeatmapMatrix } from './analyticsCalculations';

describe('analyticsCalculations', () => {
  it('picks the longest contiguous low-coverage window instead of spanning non-adjacent hours', () => {
    // 1 day (Monday 2026-11-23 local): cover hours 00..02 and 05..22 with 2 doctors, leaving 03..04 (2h) and 23 (1h) empty
    const start = new Date(2026, 10, 23, 0, 0, 0, 0);
    const end = new Date(2026, 10, 23, 23, 59, 59, 999);

    const makeLog = (id: string, doc: string, hStart: number, hEnd: number) => ({
      id,
      discord_id: doc,
      clock_in: new Date(2026, 10, 23, hStart, 0, 0, 0).toISOString(),
      clock_out: new Date(2026, 10, 23, hEnd, 0, 0, 0).toISOString(),
      total_break_minutes: 0,
      total_duty_minutes: (hEnd - hStart) * 60,
    });

    const logs = [
      makeLog('1', 'doc1', 0, 3),
      makeLog('2', 'doc2', 0, 3),
      makeLog('3', 'doc1', 5, 23),
      makeLog('4', 'doc2', 5, 23),
    ];

    const { insights } = computeHeatmapMatrix(logs, start, end);
    const shortage = insights.find((i) => i.type === 'critical_shortage');
    expect(shortage?.timeRange).toBe('03:00 - 05:00 น.');
  });

  it('detects overnight 3-hour peak windows crossing midnight (22:00 - 01:00)', () => {
    const start = new Date(2026, 10, 23, 0, 0, 0, 0);
    const end = new Date(2026, 10, 24, 23, 59, 59, 999);

    const logs = [
      // Heavy coverage at 22:00-24:00 on Nov 23 and 00:00-01:00 on Nov 24
      ...['d1', 'd2', 'd3', 'd4', 'd5'].map((doc, idx) => ({
        id: `n-${idx}`,
        discord_id: doc,
        clock_in: new Date(2026, 10, 23, 22, 0, 0, 0).toISOString(),
        clock_out: new Date(2026, 10, 24, 1, 0, 0, 0).toISOString(),
        total_break_minutes: 0,
        total_duty_minutes: 180,
      })),
    ];

    const { insights } = computeHeatmapMatrix(logs, start, end);
    const peak = insights.find((i) => i.type === 'peak_hours');
    expect(peak?.timeRange).toBe('22:00 - 01:00 น.');
  });
});
