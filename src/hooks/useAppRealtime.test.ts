import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const events: string[] = [];
const channelHandlers = new Map<string, Array<() => void>>();
let mockChannels: any[] = [];
let mockSession: any = { access_token: 'valid-jwt' };

function makeChannel(name: string, initialState = 'joining') {
  const ch: any = {
    topic: `realtime:${name}`,
    state: initialState,
    on: vi.fn((_event: string, filter: { table?: string }, cb: () => void) => {
      if (filter?.table) {
        const list = channelHandlers.get(filter.table) || [];
        list.push(cb);
        channelHandlers.set(filter.table, list);
      }
      return ch;
    }),
    subscribe: vi.fn((cb?: (status: string, err?: Error) => void) => {
      events.push(`subscribe:${name}`);
      ch.state = 'joined';
      mockChannels.push(ch);
      cb?.('SUBSCRIBED');
      return ch;
    }),
  };
  return ch;
}

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: mockSession }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    realtime: {
      setAuth: vi.fn(async () => {
        events.push('setAuth');
      }),
    },
    getChannels: vi.fn(() => mockChannels),
    channel: vi.fn((name: string) => {
      events.push(`create:${name}`);
      return makeChannel(name);
    }),
    removeChannel: vi.fn(async (ch: any) => {
      events.push(`remove_start:${ch.topic}`);
      await Promise.resolve();
      // Mirrors RealtimeClient._remove: filters by topic name!
      mockChannels = mockChannels.filter((c) => c.topic !== ch.topic);
      events.push(`remove_done:${ch.topic}`);
      return 'ok';
    }),
  },
}));

describe('useAppRealtime channel lifecycle', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useRealTimers();
    events.length = 0;
    channelHandlers.clear();
    mockChannels = [];
    mockSession = { access_token: 'valid-jwt' };
  });

  it('awaits removeChannel before creating a replacement channel with the same topic', async () => {
    const staleChannel = makeChannel('rt_duty_queue', 'errored');
    mockChannels = [staleChannel];

    const { initGlobalRealtimeChannels } = await import('./useAppRealtime');
    const qc = new QueryClient();

    await initGlobalRealtimeChannels(qc);
    // Flush microtasks in case unawaited removeChannel finishes after subscribe
    await Promise.resolve();
    await Promise.resolve();

    const removeDoneIdx = events.indexOf('remove_done:realtime:rt_duty_queue');
    const createIdx = events.indexOf('create:rt_duty_queue');

    expect(removeDoneIdx).toBeGreaterThan(-1);
    expect(createIdx).toBeGreaterThan(removeDoneIdx);
    // The new channel must NOT have been wiped out by stale removeChannel!
    expect(mockChannels.some((c) => c.topic === 'realtime:rt_duty_queue' && c.state === 'joined')).toBe(true);
  });

  it('does not open realtime channels when there is no active auth session', async () => {
    mockSession = null;
    const { initGlobalRealtimeChannels } = await import('./useAppRealtime');
    const qc = new QueryClient();

    await initGlobalRealtimeChannels(qc);

    expect(mockChannels).toHaveLength(0);
    expect(events.filter((e) => e.startsWith('subscribe:'))).toHaveLength(0);
  });

  it('coalesces burst queue_status events into one refetch and suppresses them during active queue mutations', async () => {
    vi.useFakeTimers();
    const { initGlobalRealtimeChannels } = await import('./useAppRealtime');
    const qc = new QueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const isMutatingSpy = vi.spyOn(qc, 'isMutating');

    await initGlobalRealtimeChannels(qc);
    const handlers = channelHandlers.get('queue_status') || [];
    expect(handlers.length).toBeGreaterThan(0);

    // 1. While a local queue mutation is in flight, intermediate Realtime events must NOT invalidate
    isMutatingSpy.mockReturnValue(1);
    handlers.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(300);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // 2. When no local mutation is active, 2 rapid events (2-step queued switch) coalesce into 1 refetch
    isMutatingSpy.mockReturnValue(0);
    handlers.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(50);
    handlers.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(160);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['queue_users'] });
  });
});
