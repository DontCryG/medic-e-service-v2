import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const events: string[] = [];
let mockChannels: any[] = [];
let mockSession: any = { access_token: 'valid-jwt' };

function makeChannel(name: string, initialState = 'joining') {
  const ch: any = {
    topic: `realtime:${name}`,
    state: initialState,
    on: vi.fn().mockReturnThis(),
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
    events.length = 0;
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
});
