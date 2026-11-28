import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useDutyTimer, MAX_BREAK_SECONDS, type DutyTimerResult } from './useDutyTimer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mountTimerHook(
  initialSession: any,
  onBreakTimeout?: () => void
) {
  let latest: DutyTimerResult | null = null;
  const container = document.createElement('div');
  const root: Root = createRoot(container);

  function Harness({ session }: { session: any }) {
    latest = useDutyTimer(session, { onBreakTimeout });
    return null;
  }

  act(() => {
    root.render(<Harness session={initialSession} />);
  });

  return {
    get current(): DutyTimerResult {
      return latest!;
    },
    rerender(nextSession: any) {
      act(() => {
        root.render(<Harness session={nextSession} />);
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
    },
  };
}

describe('useDutyTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks live duty seconds and freezes dutyTime during break', () => {
    const onDutySession = {
      id: '1',
      status: 'on_duty',
      clock_in: '2026-11-28T09:50:00Z',
      total_break_minutes: 2,
      last_break_start: null,
    };

    const hook = mountTimerHook(onDutySession);

    // 10 mins elapsed - 2 mins break = 8 mins = 480s
    expect(hook.current.dutyTime).toBe(480);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(hook.current.dutyTime).toBe(485);

    // Switch to on_break at 10:00:05Z -> dutyTime stays frozen at 485s while break counts up
    hook.rerender({
      ...onDutySession,
      status: 'on_break',
      last_break_start: '2026-11-28T10:00:05Z',
    });
    expect(hook.current.dutyTime).toBe(485);
    expect(hook.current.breakRemainingSeconds).toBe(MAX_BREAK_SECONDS);

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(hook.current.dutyTime).toBe(485);
    expect(hook.current.breakElapsedSeconds).toBe(10);
    expect(hook.current.breakRemainingSeconds).toBe(MAX_BREAK_SECONDS - 10);

    hook.unmount();
  });

  it('fires onBreakTimeout exactly once when break reaches 15 minutes', () => {
    const onBreakTimeout = vi.fn();
    const breakSession = {
      id: '2',
      status: 'on_break',
      clock_in: '2026-11-28T09:00:00Z',
      total_break_minutes: 0,
      last_break_start: '2026-11-28T09:45:02Z', // 14m58s elapsed
    };

    const hook = mountTimerHook(breakSession, onBreakTimeout);
    expect(onBreakTimeout).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onBreakTimeout).toHaveBeenCalledTimes(1);

    hook.unmount();
  });
});
