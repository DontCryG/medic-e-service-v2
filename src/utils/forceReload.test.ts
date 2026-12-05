import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/alert', () => ({
  enterpriseSwal: {
    fire: vi.fn().mockResolvedValue({}),
  },
}));

import {
  evaluateForceReloadSignal,
  parseForceReloadSignal,
  handleForceReloadValue,
  recordInitialForceReloadBaseline,
  resetForceReloadStateForTests,
  FORCE_RELOAD_STORAGE_KEY,
} from './forceReload';

describe('forceReload signal evaluation and loop guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    sessionStorage.clear();
    resetForceReloadStateForTests();
  });

  it('parses valid JSON signals and rejects malformed payloads', () => {
    const raw = JSON.stringify({
      nonce: '1796500000000',
      triggered_at: '2026-12-05T08:00:00Z',
      triggered_at_ms: 1796500000000,
      triggered_by: 'ผอ.สมชาย',
      triggered_by_id: 'admin-1',
      reason: 'อัปเดตคิวใหม่',
    });
    const parsed = parseForceReloadSignal(raw);
    expect(parsed?.nonce).toBe('1796500000000');
    expect(parsed?.triggered_by).toBe('ผอ.สมชาย');

    expect(parseForceReloadSignal('')).toBeNull();
    expect(parseForceReloadSignal('{bad json')).toBeNull();
    expect(parseForceReloadSignal(JSON.stringify({ triggered_by: 'x' }))).toBeNull();
  });

  it('never reloads a fresh visitor on initial baseline load, but reloads sleeping tabs when nonce changes', () => {
    const oldSignal = {
      nonce: '100',
      triggered_at: '2026-12-05T08:00:00Z',
      triggered_at_ms: 100,
      triggered_by: 'Admin',
      triggered_by_id: 'admin-1',
    };
    const newSignal = { ...oldSignal, nonce: '200', triggered_at_ms: 200 };

    // Fresh tab boot (poll before baseline initialized) -> capture baseline only, NO reload
    expect(
      evaluateForceReloadSignal(oldSignal, {
        source: 'poll',
        currentUserId: 'medic-1',
        handledNonce: null,
        baselineInitialized: false,
        baselineNonce: null,
      })
    ).toBe('set_baseline');

    // Same signal on subsequent poll -> ignore
    expect(
      evaluateForceReloadSignal(oldSignal, {
        source: 'poll',
        currentUserId: 'medic-1',
        handledNonce: null,
        baselineInitialized: true,
        baselineNonce: '100',
      })
    ).toBe('ignore');

    // Sleeping tab wakes up and sees a brand new nonce -> reload!
    expect(
      evaluateForceReloadSignal(newSignal, {
        source: 'poll',
        currentUserId: 'medic-1',
        handledNonce: null,
        baselineInitialized: true,
        baselineNonce: '100',
      })
    ).toBe('reload');
  });

  it('skips the admin who triggered it and prevents duplicate reload loops via sessionStorage', () => {
    const signal = {
      nonce: '300',
      triggered_at: '2026-12-05T08:00:00Z',
      triggered_at_ms: 300,
      triggered_by: 'Admin',
      triggered_by_id: 'admin-1',
    };

    // Triggering admin should NOT have their own confirmation screen cut off
    expect(
      evaluateForceReloadSignal(signal, {
        source: 'realtime',
        currentUserId: 'admin-1',
        handledNonce: null,
        baselineInitialized: true,
        baselineNonce: null,
      })
    ).toBe('mark_seen');

    // Already handled nonce in sessionStorage -> never loop
    expect(
      evaluateForceReloadSignal(signal, {
        source: 'realtime',
        currentUserId: 'medic-1',
        handledNonce: '300',
        baselineInitialized: true,
        baselineNonce: null,
      })
    ).toBe('ignore');
  });

  it('schedules a single 3-second countdown reload for online staff and records nonce in sessionStorage', async () => {
    vi.useFakeTimers();
    const reloadFn = vi.fn();

    // Baseline boot with no prior signal
    recordInitialForceReloadBaseline(null);

    const payload = JSON.stringify({
      nonce: '400',
      triggered_at: '2026-12-05T08:05:00Z',
      triggered_at_ms: 400,
      triggered_by: 'Admin Boss',
      triggered_by_id: 'admin-1',
      reason: 'อัปเดตเวอร์ชันใหม่',
    });

    const first = handleForceReloadValue(payload, 'realtime', 'medic-2', reloadFn);
    const dup = handleForceReloadValue(payload, 'poll', 'medic-2', reloadFn);

    expect(first).toBe(true);
    expect(dup).toBe(false);
    expect(sessionStorage.getItem(FORCE_RELOAD_STORAGE_KEY)).toBe('400');
    expect(reloadFn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(3000);
    expect(reloadFn).toHaveBeenCalledTimes(1);
  });
});
