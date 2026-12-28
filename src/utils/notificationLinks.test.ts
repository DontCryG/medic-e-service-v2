import { describe, it, expect } from 'vitest';
import { resolveNotificationTarget } from './notificationLinks';

describe('resolveNotificationTarget', () => {
  it('routes admin leave_request notifications with legacy /leave link to manage tab', () => {
    expect(resolveNotificationTarget({ type: 'leave_request', link: '/leave' }, true)).toBe(
      '/leave?tab=manage'
    );
    expect(resolveNotificationTarget({ type: 'leave_request', link: null }, true)).toBe(
      '/leave?tab=manage'
    );
    expect(
      resolveNotificationTarget({ type: 'leave_request', link: '/leave?tab=manage' }, true)
    ).toBe('/leave?tab=manage');
  });

  it('routes admin new_registration and rehire_request notifications to matching personnel tabs', () => {
    expect(
      resolveNotificationTarget({ type: 'new_registration', link: '/personnel' }, true)
    ).toBe('/personnel?tab=user');
    expect(
      resolveNotificationTarget({ type: 'rehire_request', link: '/personnel' }, true)
    ).toBe('/personnel?tab=rehire_pending');
    expect(
      resolveNotificationTarget({ type: 'rehire_request', link: '/personnel?tab=rehire_pending' }, true)
    ).toBe('/personnel?tab=rehire_pending');
  });

  it('preserves user-facing leave links for non-admin users and non-request leave notifications', () => {
    expect(resolveNotificationTarget({ type: 'leave_request', link: '/leave' }, false)).toBe(
      '/leave'
    );
    expect(resolveNotificationTarget({ type: 'leave_approved', link: '/leave' }, true)).toBe(
      '/leave'
    );
    expect(resolveNotificationTarget({ type: 'rehire_approved', link: '/dashboard' }, false)).toBe(
      '/dashboard'
    );
  });
});
