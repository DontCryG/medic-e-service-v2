import * as Sentry from '@sentry/react';

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN || '';

export function initSentry() {
  const enabled = import.meta.env.PROD && Boolean(SENTRY_DSN);
  if (!enabled) return;

  Sentry.init({
    dsn: SENTRY_DSN,
    environment: import.meta.env.MODE,
    enabled,

    // Capture 100% of errors, 10% of performance traces
    tracesSampleRate: 0.1,

    // Attach user info to each error report while masking PII in replays
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        maskAllText: true,
        blockAllMedia: true,
      }),
    ],

    // Capture 10% of sessions for replay (only on error: 100%)
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,

    // Filter out noisy / irrelevant errors
    ignoreErrors: [
      'Network request failed',
      'NetworkError',
      'Failed to fetch',
      'Load failed',
      'ResizeObserver loop limit exceeded',
      'Non-Error promise rejection captured',
      'Importing a module script failed',
      'Failed to fetch dynamically imported module',
      'dynamically imported module',
    ],

    beforeSend(event) {
      // Don't send errors triggered by browser extensions
      if (event.exception?.values?.[0]?.stacktrace?.frames?.some(
        f => f.filename?.includes('extension://')
      )) {
        return null;
      }
      return event;
    },
  });
}

/**
 * Set Sentry user context after login.
 * Call this whenever a user logs in so errors are linked to their Discord ID.
 */
export function setSentryUser(discordId: string, icName: string) {
  Sentry.setUser({
    id: discordId,
    username: icName,
  });
}

/**
 * Clear Sentry user context after logout.
 */
export function clearSentryUser() {
  Sentry.setUser(null);
}

/**
 * Capture a Supabase error with extra context.
 * Use this anywhere you do `const { data, error } = await supabase.from(...)`
 */
export function captureSupabaseError(
  error: { message: string; code?: string; details?: string; hint?: string },
  context: { operation: string; table?: string; [key: string]: unknown }
) {
  Sentry.withScope((scope) => {
    scope.setTag('type', 'supabase_error');
    scope.setTag('operation', context.operation);
    if (context.table) scope.setTag('table', context.table);
    scope.setContext('supabase', {
      code: error.code,
      details: error.details,
      hint: error.hint,
      ...context,
    });
    Sentry.captureException(new Error(`[Supabase] ${context.operation}: ${error.message}`));
  });
}

export { Sentry };
