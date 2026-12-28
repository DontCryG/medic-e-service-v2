export interface NotificationTargetInput {
  type?: string | null;
  link?: string | null;
}

/**
 * Resolves the destination route when clicking a notification.
 * Maps admin queue notifications (including legacy rows without query params)
 * directly to the appropriate management tab.
 */
export function resolveNotificationTarget(
  notification: NotificationTargetInput,
  isAdmin: boolean
): string | null {
  const rawLink = notification.link?.trim() || null;

  if (isAdmin) {
    if (
      notification.type === 'leave_request' &&
      (!rawLink || rawLink === '/leave' || rawLink === '/leave/')
    ) {
      return '/leave?tab=manage';
    }
    if (
      notification.type === 'new_registration' &&
      (!rawLink || rawLink === '/personnel' || rawLink === '/personnel/')
    ) {
      return '/personnel?tab=user';
    }
    if (
      notification.type === 'rehire_request' &&
      (!rawLink || rawLink === '/personnel' || rawLink === '/personnel/')
    ) {
      return '/personnel?tab=rehire_pending';
    }
  }

  return rawLink;
}
