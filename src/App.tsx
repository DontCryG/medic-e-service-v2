import React, { lazy, Suspense, useEffect } from 'react';
import {
  createBrowserRouter,
  RouterProvider,
  createRoutesFromElements,
  Route,
  Navigate,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from './store/authStore';
import { useAppRealtime } from './hooks/useAppRealtime';
import { isAdmin } from './utils/permissions';
import { setSentryUser, clearSentryUser } from './lib/sentry';
import { supabase } from './lib/supabase';
import GlobalError from './components/common/GlobalError';
import { useMaintenanceMode } from './hooks/useMaintenanceMode';
import MaintenanceScreen from './components/common/MaintenanceScreen';

// Helper to automatically reload the page if a chunk fails to load (e.g. after a new deployment)
const lazyWithRetry = <T extends React.ComponentType<any>>(
  componentImport: () => Promise<{ default: T }>
) =>
  lazy(async () => {
    let pageHasAlreadyBeenForceRefreshed = false;
    try {
      pageHasAlreadyBeenForceRefreshed = JSON.parse(
        window.sessionStorage.getItem('page-has-been-force-refreshed') || 'false'
      );
    } catch {
      pageHasAlreadyBeenForceRefreshed = false;
    }

    try {
      const component = await componentImport();
      try {
        window.sessionStorage.setItem('page-has-been-force-refreshed', 'false');
      } catch {
        // ignore storage errors
      }
      return component;
    } catch (error) {
      if (!pageHasAlreadyBeenForceRefreshed) {
        try {
          window.sessionStorage.setItem('page-has-been-force-refreshed', 'true');
        } catch {
          // ignore storage errors
        }
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });

const Portal = lazyWithRetry(() => import('./pages/Portal'));
const MainLayout = lazyWithRetry(() => import('./layouts/MainLayout'));
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const PersonnelSystem = lazyWithRetry(() => import('./pages/PersonnelSystem'));
const DutySystem = lazyWithRetry(() => import('./pages/DutySystem'));
const SalarySystem = lazyWithRetry(() => import('./pages/SalarySystem'));
const LeaveSystem = lazyWithRetry(() => import('./pages/LeaveSystem'));
const QueueSystem = lazyWithRetry(() =>
  import('./pages/QueueSystem/QueueSystem').then((m) => ({ default: m.QueueSystem }))
);
const AnalyticsSystem = lazyWithRetry(() => import('./pages/AnalyticsSystem'));
const SystemSettings = lazyWithRetry(() => import('./pages/SystemSettings'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 30 * 1000,
      gcTime: 5 * 60 * 1000,
      retry: 1,
    },
  },
});

// Protected Route Wrapper
const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, logout } = useAuthStore();
  const { data: maintenance } = useMaintenanceMode();
  const isAdminRole = isAdmin(user?.role);
  const isRevoked = Boolean(user && (user.role === 'user' || user.role === 'resigned'));

  useEffect(() => {
    if (isRevoked) {
      logout();
    }
  }, [isRevoked, logout]);

  if (!user || isRevoked) return <Navigate to="/" replace />;

  // If maintenance mode is active and user is not admin, show maintenance screen
  if (maintenance?.enabled && !isAdminRole) {
    return <MaintenanceScreen maintenance={maintenance} />;
  }

  return <>{children}</>;
};

// Admin Route Wrapper
const AdminRoute = ({ children }: { children: React.ReactNode }) => {
  const { user } = useAuthStore();
  const isAdminRole = isAdmin(user?.role);

  if (!isAdminRole) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
};

// Portal Route Wrapper (Reactive)
const PortalRoute = () => {
  const { user } = useAuthStore();
  const { data: maintenance } = useMaintenanceMode();
  const isAdminRole = isAdmin(user?.role);

  if (user) {
    if (maintenance?.enabled && !isAdminRole) {
      return <MaintenanceScreen maintenance={maintenance} />;
    }
    return <Navigate to="/dashboard" replace />;
  }

  return <Portal />;
};

// Leave System Wrapper
const LeaveRoute = () => {
  const { user } = useAuthStore();
  return (
    <ProtectedRoute>
      <LeaveSystem profile={user} />
    </ProtectedRoute>
  );
};

// Duty System Wrapper
const DutyRoute = () => {
  const { user } = useAuthStore();
  return <DutySystem profile={user} />;
};

// Personnel System Wrapper
const PersonnelRoute = () => {
  const { user } = useAuthStore();
  return (
    <AdminRoute>
      <PersonnelSystem profile={user} />
    </AdminRoute>
  );
};

// Salary System Wrapper
const SalaryRoute = () => {
  const { user } = useAuthStore();
  return (
    <AdminRoute>
      <SalarySystem profile={user} />
    </AdminRoute>
  );
};

// Analytics System Wrapper
const AnalyticsRoute = () => {
  return (
    <AdminRoute>
      <AnalyticsSystem />
    </AdminRoute>
  );
};

// Component to run hooks that need QueryClient context
function AppEffects() {
  useAppRealtime();
  return null;
}

const FallbackLoader = () => (
  <div className="flex justify-center items-center h-screen bg-slate-50 font-sans">
    <div className="px-5 py-4 rounded-xl bg-white text-slate-800 shadow-md border border-slate-100 text-sm font-medium">
      กำลังดาวน์โหลดข้อมูลระบบ... (Loading System)
    </div>
  </div>
);

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route errorElement={<GlobalError />}>
      {/* Public Portal Route */}
      <Route path="/" element={<PortalRoute />} />

      {/* Protected Main Layout */}
      <Route element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/queue" element={<QueueSystem />} />
        <Route path="/duty" element={<DutyRoute />} />
        <Route path="/leave" element={<LeaveRoute />} />

        {/* Admin Routes */}
        <Route path="/personnel" element={<PersonnelRoute />} />
        <Route path="/salary" element={<SalaryRoute />} />
        <Route path="/analytics" element={<AnalyticsRoute />} />
        <Route path="/settings" element={<AdminRoute><SystemSettings /></AdminRoute>} />
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>
  )
);

export default function App() {
  const { user } = useAuthStore();

  // Force Logout Check (v2.2) — skip redirect for unauthenticated visitors already on Portal
  useEffect(() => {
    const checkVersionAndLogout = async () => {
      const FORCE_LOGOUT_VERSION = 'v2.2';
      const currentVersion = localStorage.getItem('app_force_logout_version');
      if (currentVersion !== FORCE_LOGOUT_VERSION) {
        const hadUser = Boolean(useAuthStore.getState().user);
        localStorage.setItem('app_force_logout_version', FORCE_LOGOUT_VERSION);
        if (hadUser) {
          await supabase.auth.signOut();
          useAuthStore.getState().logout();
          if (window.location.pathname !== '/') {
            window.location.href = '/';
          }
        }
      }
    };
    checkVersionAndLogout();
  }, []);

  // Sync user identity to Sentry whenever auth state changes
  useEffect(() => {
    if (user) {
      setSentryUser(user.discord_id, user.ic_name);
    } else {
      clearSentryUser();
    }
  }, [user]);

  // Global Auth Sync to prevent 401 errors when session expires
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if ((!session || error) && useAuthStore.getState().user) {
        useAuthStore.getState().logout();
      }
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || (event === 'TOKEN_REFRESHED' && !session)) {
        useAuthStore.getState().logout();
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AppEffects />
      <Suspense fallback={<FallbackLoader />}>
        <RouterProvider router={router} />
      </Suspense>
    </QueryClientProvider>
  );
}
