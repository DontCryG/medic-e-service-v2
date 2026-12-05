import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { QueueUser } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockUpdateStatus = vi.fn();
const mockUpdateVolunteer = vi.fn();
const mockUpdateRemark = vi.fn();
const mockAddVolunteer = vi.fn();
const mockRemoveVolunteer = vi.fn();
const mockShowErrorAlert = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    queue: {
      updateStatus: (...args: any[]) => mockUpdateStatus(...args),
      updateVolunteer: (...args: any[]) => mockUpdateVolunteer(...args),
      updateRemark: (...args: any[]) => mockUpdateRemark(...args),
      addVolunteer: (...args: any[]) => mockAddVolunteer(...args),
      removeVolunteer: (...args: any[]) => mockRemoveVolunteer(...args),
    },
  },
}));

vi.mock('@/utils/alert', () => ({
  showErrorAlert: (...args: any[]) => mockShowErrorAlert(...args),
}));

import { applyOptimisticQueueStatus, useQueueMutations } from './useQueueMutations';

function makeUsers(): QueueUser[] {
  return [
    {
      discord_id: 'mgr',
      ic_name: 'Dr. Manager',
      avatar_url: null,
      is_current_user: false,
      clock_in: '2026-12-05T01:00:00.000Z',
      status_record: {
        discord_id: 'mgr',
        status: 'manager',
        manager_start_time: '2026-12-05T01:05:00.000Z',
        remark: 'รันคิว',
        updated_at: '2026-12-05T01:05:00.000Z',
      },
    },
    {
      discord_id: 'docA',
      ic_name: 'Dr. A',
      avatar_url: null,
      is_current_user: true,
      clock_in: '2026-12-05T02:00:00.000Z',
      status_record: {
        discord_id: 'docA',
        status: 'queued',
        manager_start_time: null,
        remark: 'อยู่หน้า รพ.',
        updated_at: '2026-12-05T02:05:00.000Z',
      },
    },
    {
      discord_id: 'docB',
      ic_name: 'Dr. B',
      avatar_url: null,
      is_current_user: false,
      clock_in: '2026-12-05T03:00:00.000Z',
      status_record: null,
    },
  ];
}

function mountMutations(queryClient: QueryClient) {
  let latest!: ReturnType<typeof useQueueMutations>;
  function Harness() {
    latest = useQueueMutations();
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    );
  });
  return {
    get: () => latest,
    unmount: () => act(() => root.unmount()),
  };
}

describe('useQueueMutations optimistic cache behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('optimistically ticks target as queued, clears previous queued user, and preserves remark/sorting', () => {
    const initial = makeUsers();
    const next = applyOptimisticQueueStatus(initial, 'docB', 'queued');

    expect(next.find((u) => u.discord_id === 'docB')?.status_record?.status).toBe('queued');
    expect(next.find((u) => u.discord_id === 'docA')?.status_record?.status).toBeNull();
    expect(next.find((u) => u.discord_id === 'docA')?.status_record?.remark).toBe('อยู่หน้า รพ.');
    expect(next.find((u) => u.discord_id === 'mgr')?.status_record?.status).toBe('manager');

    // Marking docA unavailable moves docA to the bottom (rank 3)
    const afterUnavail = applyOptimisticQueueStatus(next, 'docA', 'unavailable');
    expect(afterUnavail.map((u) => u.discord_id)).toEqual(['mgr', 'docB', 'docA']);
  });

  it('updates React Query cache immediately on click and never flickers back to stale state after API resolves', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['queue_users'], makeUsers());

    let resolveApi!: () => void;
    mockUpdateStatus.mockImplementation(
      () =>
        new Promise<void>((res) => {
          resolveApi = res;
        })
    );
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const harness = mountMutations(queryClient);

    let pendingPromise!: Promise<void>;
    await act(async () => {
      pendingPromise = harness.get().updateStatus({ discord_id: 'docB', newStatus: 'queued' });
      // Wait a microtask for onMutate cancelQueries + setQueryData
      await Promise.resolve();
    });

    // Frame 1 (during in-flight API): cache ALREADY shows docB = queued, docA = null
    const midCache = queryClient.getQueryData<QueueUser[]>(['queue_users'])!;
    expect(midCache.find((u) => u.discord_id === 'docB')?.status_record?.status).toBe('queued');
    expect(midCache.find((u) => u.discord_id === 'docA')?.status_record?.status).toBeNull();

    // Frame 2 (API resolves while background refetch hasn't returned yet): cache MUST STILL show docB = queued!
    await act(async () => {
      resolveApi();
      await pendingPromise;
    });

    const postCache = queryClient.getQueryData<QueueUser[]>(['queue_users'])!;
    expect(postCache.find((u) => u.discord_id === 'docB')?.status_record?.status).toBe('queued');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['queue_users'] });

    harness.unmount();
  });

  it('rolls back cache and shows a single error alert when API fails', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['queue_users'], makeUsers());
    mockUpdateStatus.mockRejectedValue(new Error('Forbidden'));

    const harness = mountMutations(queryClient);

    await act(async () => {
      await expect(
        harness.get().updateStatus({ discord_id: 'docB', newStatus: 'queued' })
      ).rejects.toThrow('Forbidden');
    });

    const rolledBack = queryClient.getQueryData<QueueUser[]>(['queue_users'])!;
    expect(rolledBack.find((u) => u.discord_id === 'docB')?.status_record).toBeNull();
    expect(rolledBack.find((u) => u.discord_id === 'docA')?.status_record?.status).toBe('queued');
    expect(mockShowErrorAlert).toHaveBeenCalledTimes(1);

    harness.unmount();
  });

  it('does not let an earlier failed mutation clobber a newer rapid click', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['queue_users'], makeUsers());

    let rejectFirst!: (err: Error) => void;
    let resolveSecond!: () => void;
    mockUpdateStatus
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectFirst = rej;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((res) => {
            resolveSecond = res;
          })
      );
    vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const harness = mountMutations(queryClient);

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    await act(async () => {
      p1 = harness.get().updateStatus({ discord_id: 'docB', newStatus: 'queued' }).catch(() => {});
      await Promise.resolve();
      p2 = harness.get().updateStatus({ discord_id: 'docB', newStatus: 'unavailable' });
      await Promise.resolve();
    });

    // Earlier click fails AFTER second click has already updated cache to unavailable
    await act(async () => {
      rejectFirst(new Error('stale failure'));
      await p1;
    });

    const afterFirstFail = queryClient.getQueryData<QueueUser[]>(['queue_users'])!;
    expect(afterFirstFail.find((u) => u.discord_id === 'docB')?.status_record?.status).toBe(
      'unavailable'
    );

    await act(async () => {
      resolveSecond();
      await p2;
    });

    harness.unmount();
  });
});
