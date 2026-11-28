import { describe, it, expect, vi } from 'vitest';
import { fetchAllRows } from './supabasePagination';

describe('fetchAllRows', () => {
  it('enforces deterministic ordering and stops at maxPages cap', async () => {
    const orderSpy = vi.fn();
    let calls = 0;

    const builder: any = {
      order: (...args: any[]) => {
        orderSpy(...args);
        return builder;
      },
      range: async (from: number, to: number) => {
        calls++;
        const len = to - from + 1;
        return { data: Array.from({ length: len }, (_, i) => ({ id: from + i })), error: null };
      },
    };

    const rows = await fetchAllRows(builder, 10, { maxPages: 3 });
    expect(orderSpy).toHaveBeenCalledWith('id', { ascending: true });
    expect(calls).toBe(3);
    expect(rows).toHaveLength(30);
  });
});
