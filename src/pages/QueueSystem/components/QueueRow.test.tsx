import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import type { QueueUser } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockUpdateStatus = vi.fn();
const mockUpdateRemark = vi.fn();
const mockUpdateVolunteer = vi.fn();
const mockRemoveVolunteer = vi.fn();

vi.mock('../hooks/useQueueMutations', () => ({
  useQueueMutations: () => ({
    updateStatus: mockUpdateStatus,
    updateRemark: mockUpdateRemark,
    updateVolunteer: mockUpdateVolunteer,
    removeVolunteer: mockRemoveVolunteer,
  }),
}));

import { QueueRow } from './QueueRow';

function makeDoctor(status: QueueUser['status_record'] = null): QueueUser {
  return {
    discord_id: 'doc-1',
    ic_name: 'นพ.ทดสอบ',
    avatar_url: null,
    is_current_user: true,
    clock_in: '2026-12-09T10:00:00.000Z',
    status_record: status,
  };
}

function renderRow(props: {
  user: QueueUser;
  canBecomeManager?: boolean;
  minDoctorsForManager?: number;
  activeDoctorCount?: number;
}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <table>
        <tbody>
          <QueueRow {...props} />
        </tbody>
      </table>
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('QueueRow manager minimum doctors lock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateStatus.mockResolvedValue(undefined);
  });

  it('disables and blocks Queue Manager checkbox when fewer than minimum doctors are on duty, while keeping other checkboxes active', () => {
    const { container, unmount } = renderRow({
      user: makeDoctor(null),
      canBecomeManager: false,
      minDoctorsForManager: 3,
      activeDoctorCount: 2,
    });

    const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(3);
    const [unavailCb, queuedCb, managerCb] = Array.from(checkboxes);

    expect(unavailCb.disabled).toBe(false);
    expect(queuedCb.disabled).toBe(false);
    expect(managerCb.disabled).toBe(true);

    // Clicking disabled manager checkbox must NOT trigger updateStatus
    act(() => {
      managerCb.click();
    });
    expect(mockUpdateStatus).not.toHaveBeenCalled();

    // Clicking queued checkbox MUST still work
    act(() => {
      queuedCb.click();
    });
    expect(mockUpdateStatus).toHaveBeenCalledWith(
      expect.objectContaining({ discord_id: 'doc-1', newStatus: 'queued' })
    );

    unmount();
  });

  it('allows ticking Queue Manager when minimum doctors requirement is met', () => {
    const { container, unmount } = renderRow({
      user: makeDoctor(null),
      canBecomeManager: true,
      minDoctorsForManager: 3,
      activeDoctorCount: 3,
    });

    const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const managerCb = checkboxes[2];
    expect(managerCb.disabled).toBe(false);

    act(() => {
      managerCb.click();
    });
    expect(mockUpdateStatus).toHaveBeenCalledWith(
      expect.objectContaining({ discord_id: 'doc-1', newStatus: 'manager' })
    );

    unmount();
  });
});
