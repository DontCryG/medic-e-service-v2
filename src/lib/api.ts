import { supabase } from './supabase';

const API_BASE_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');

export interface ApiResponse<T = any> {
  success: boolean;
  message: string;
  data?: T;
}

export class ApiError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
  }
}

async function request<T = any>(endpoint: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;

  if (!token) {
    throw new ApiError('กรุณาเข้าสู่ระบบก่อนทำรายการ', 401);
  }

  const url = `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const body: ApiResponse<T> = await res.json().catch(() => ({
    success: false,
    message: `API Error: ${res.status} ${res.statusText}`,
  }));

  if (!res.ok || !body.success) {
    throw new ApiError(body.message || `Request failed with status ${res.status}`, res.status);
  }

  return body;
}

export const api = {
  profile: {
    register: async (payload: { ic_name: string; ic_phone: string; avatar_url?: string | null }) => {
      return request('/api/profile/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    requestRehire: async (payload: {
      ic_name: string;
      ic_phone: string;
      avatar_url?: string | null;
      reason: string;
    }) => {
      return request('/api/profile/request-rehire', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    update: async (payload: { ic_name: string; ic_phone: string; avatar_url?: string | null }) => {
      return request('/api/profile/update', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    syncAvatar: async (avatarUrl: string) => {
      return request('/api/profile/sync-avatar', {
        method: 'POST',
        body: JSON.stringify({ avatar_url: avatarUrl }),
      });
    },
  },

  notifications: {
    markRead: async (id: string) => {
      return request('/api/notifications/mark-read', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
    },
    markAllRead: async () => {
      return request('/api/notifications/mark-all-read', {
        method: 'POST',
      });
    },
    delete: async (id: string) => {
      return request('/api/notifications/delete', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
    },
    deleteAll: async () => {
      return request('/api/notifications/delete-all', {
        method: 'POST',
      });
    },
  },

  duty: {
    clockIn: async (targetDiscordId?: string) => {
      return request('/api/duty/clock-in', {
        method: 'POST',
        body: JSON.stringify({ target_discord_id: targetDiscordId || null }),
      });
    },

    toggleBreak: async (targetDiscordId?: string) => {
      return request<{ status: string }>('/api/duty/toggle-break', {
        method: 'POST',
        body: JSON.stringify({ target_discord_id: targetDiscordId || null }),
      });
    },

    clockOut: async (targetDiscordId?: string) => {
      return request<{ deleted: boolean; total_duty_minutes: number }>('/api/duty/clock-out', {
        method: 'POST',
        body: JSON.stringify({ target_discord_id: targetDiscordId || null }),
      });
    },

    adminAdd: async (payload: {
      discord_id: string;
      clock_in: string;
      clock_out: string;
      total_break_minutes?: number;
      duty_type?: string;
      notify_title?: string;
      notify_message?: string;
    }) => {
      return request('/api/admin/duty/add', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    adminUpdate: async (payload: {
      id: string;
      clock_in: string;
      clock_out: string;
      total_break_minutes?: number;
      duty_type?: string | null;
    }) => {
      return request('/api/admin/duty/update', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    adminDelete: async (id: string) => {
      return request('/api/admin/duty/delete', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
    },
  },

  queue: {
    updateStatus: async (status: string | null, targetDiscordId?: string) => {
      return request('/api/queue/status', {
        method: 'POST',
        body: JSON.stringify({
          status: status || null,
          target_discord_id: targetDiscordId || null,
        }),
      });
    },

    clear: async (targetDiscordId?: string) => {
      return request('/api/queue/clear', {
        method: 'POST',
        body: JSON.stringify({ target_discord_id: targetDiscordId || null }),
      });
    },

    updateRemark: async (remark: string, targetDiscordId?: string) => {
      return request('/api/queue/remark', {
        method: 'POST',
        body: JSON.stringify({
          remark,
          target_discord_id: targetDiscordId || null,
        }),
      });
    },

    addVolunteer: async (name: string) => {
      return request('/api/queue/volunteers/add', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
    },

    updateVolunteer: async (id: string, status: string | null) => {
      return request('/api/queue/volunteers/update', {
        method: 'POST',
        body: JSON.stringify({ id, status: status || null }),
      });
    },

    removeVolunteer: async (id: string) => {
      return request('/api/queue/volunteers/remove', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
    },
  },

  admin: {
    approveUser: async (payload: {
      target_discord_id: string;
      role: string;
      position_id?: string | null;
      reason?: string | null;
    }) => {
      return request('/api/admin/user/approve', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    rejectRegistration: async (payload: { target_discord_id: string; reason?: string | null }) => {
      return request('/api/admin/user/reject-registration', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    rehireUser: async (payload: {
      target_discord_id: string;
      role: string;
      position_id?: string | null;
      reason?: string | null;
    }) => {
      return request('/api/admin/user/rehire', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    rejectRehire: async (payload: { target_discord_id: string; reason?: string | null }) => {
      return request('/api/admin/user/reject-rehire', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    updateUser: async (payload: {
      target_discord_id: string;
      role: string;
      position_id?: string | null;
      reason?: string | null;
    }) => {
      return request('/api/admin/user/update', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    deleteUser: async (targetDiscordId: string) => {
      return request('/api/admin/user/delete', {
        method: 'POST',
        body: JSON.stringify({ target_discord_id: targetDiscordId }),
      });
    },

    positions: {
      add: async (payload: { name: string; rank: number; oc_rate: number; ic_rate: number }) => {
        const res = await request('/api/admin/positions/add', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      update: async (payload: { id: string; name: string; rank: number; oc_rate: number; ic_rate: number }) => {
        const res = await request('/api/admin/positions/update', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      delete: async (id: string) => {
        return request('/api/admin/positions/delete', {
          method: 'POST',
          body: JSON.stringify({ id }),
        });
      },
    },

    settings: {
      save: async (payload: { key: string; value: string; description: string; type: string }) => {
        const res = await request('/api/admin/settings/save', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      delete: async (key: string) => {
        return request('/api/admin/settings/delete', {
          method: 'POST',
          body: JSON.stringify({ key }),
        });
      },
    },

    saveMaintenance: async (payload: {
      enabled: boolean;
      title: string;
      message: string;
      estimated_end?: string;
    }) => {
      const res = await request('/api/admin/maintenance/save', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    },

    forceReload: async (reason?: string) => {
      const res = await request('/api/admin/force-reload', {
        method: 'POST',
        body: JSON.stringify({ reason: reason?.trim() || null }),
      });
      return res.data;
    },

    groups: {
      add: async (kind: 'gang' | 'family', name: string) => {
        const res = await request('/api/admin/groups/add', {
          method: 'POST',
          body: JSON.stringify({ kind, name }),
        });
        return res.data;
      },
      update: async (kind: 'gang' | 'family', id: string, name: string) => {
        const res = await request('/api/admin/groups/update', {
          method: 'POST',
          body: JSON.stringify({ kind, id, name }),
        });
        return res.data;
      },
      delete: async (kind: 'gang' | 'family', id: string) => {
        return request('/api/admin/groups/delete', {
          method: 'POST',
          body: JSON.stringify({ kind, id }),
        });
      },
    },
  },

  salary: {
    calculate: async (startDate: string, endDate: string) => {
      const res = await request('/api/salary/calculate', {
        method: 'POST',
        body: JSON.stringify({ start_date: startDate, end_date: endDate }),
      });
      return res.data;
    },
  },

  analytics: {
    summary: async (startDate: string, endDate: string) => {
      const res = await request('/api/analytics/summary', {
        method: 'POST',
        body: JSON.stringify({ start_date: startDate, end_date: endDate }),
      });
      return res.data;
    },
  },

  leave: {
    request: async (params: { leave_type: string; start_date: string; end_date: string; reason: string }) => {
      return request('/api/leave/request', {
        method: 'POST',
        body: JSON.stringify(params),
      });
    },
    review: async (params: { id: string; status: 'approved' | 'rejected'; admin_comment?: string }) => {
      return request('/api/leave/review', {
        method: 'POST',
        body: JSON.stringify(params),
      });
    },
    delete: async (id: string) => {
      return request('/api/leave/delete', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
    },
  },

  audit: {
    getLogs: async (limit = 50, offset = 0) => {
      const res = await request(`/api/admin/audit-logs?limit=${limit}&offset=${offset}`, {
        method: 'GET',
      });
      return res.data;
    },
  },

  database: {
    getCleanupStatus: async () => {
      const res = await request('/api/admin/db/cleanup-status', {
        method: 'GET',
      });
      return res.data;
    },
    saveCleanupConfig: async (config: {
      autoEnabled: boolean;
      staleShiftEnabled: boolean;
      staleShiftHours: number;
      queueResetEnabled: boolean;
      dutyRetentionDays: number;
      leaveRetentionDays: number;
      auditRetentionDays: number;
    }) => {
      const res = await request('/api/admin/db/cleanup-config', {
        method: 'POST',
        body: JSON.stringify(config),
      });
      return res.data;
    },
    cleanNow: async (resetQueue = false) => {
      const res = await request('/api/admin/db/clean-now', {
        method: 'POST',
        body: JSON.stringify({ resetQueue }),
      });
      return res.data;
    },
  },

  health: async () => {
    const res = await fetch(`${API_BASE_URL}/api/health`);
    return res.json();
  },
};
