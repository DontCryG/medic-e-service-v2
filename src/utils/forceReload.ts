import { enterpriseSwal } from '@/utils/alert';

export const FORCE_RELOAD_SETTING_KEY = 'force_reload_signal';
export const FORCE_RELOAD_STORAGE_KEY = 'medic_handled_force_reload_nonce';
export const FORCE_RELOAD_COUNTDOWN_MS = 3000;

export interface ForceReloadSignal {
  nonce: string;
  triggered_at: string;
  triggered_at_ms: number;
  triggered_by: string;
  triggered_by_id?: string;
  reason?: string;
}

export type ForceReloadAction = 'ignore' | 'set_baseline' | 'mark_seen' | 'reload';

let baselineInitialized = false;
let baselineNonce: string | null = null;
let isReloadScheduled = false;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;

function readHandledNonce(): string | null {
  try {
    return window.sessionStorage.getItem(FORCE_RELOAD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeHandledNonce(nonce: string) {
  try {
    window.sessionStorage.setItem(FORCE_RELOAD_STORAGE_KEY, nonce);
  } catch {
    // ignore storage quota/privacy mode errors
  }
}

export function parseForceReloadSignal(raw: unknown): ForceReloadSignal | null {
  if (!raw) return null;
  let obj: any = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const nonce = typeof obj.nonce === 'string' ? obj.nonce.trim() : '';
  if (!nonce) return null;

  return {
    nonce,
    triggered_at: typeof obj.triggered_at === 'string' ? obj.triggered_at : '',
    triggered_at_ms: typeof obj.triggered_at_ms === 'number' ? obj.triggered_at_ms : 0,
    triggered_by: typeof obj.triggered_by === 'string' ? obj.triggered_by : 'ผู้ดูแลระบบ',
    triggered_by_id: typeof obj.triggered_by_id === 'string' ? obj.triggered_by_id : undefined,
    reason: typeof obj.reason === 'string' ? obj.reason : undefined,
  };
}

export function evaluateForceReloadSignal(
  signal: ForceReloadSignal,
  ctx: {
    source: 'realtime' | 'poll';
    currentUserId?: string | null;
    handledNonce: string | null;
    baselineInitialized: boolean;
    baselineNonce: string | null;
  }
): ForceReloadAction {
  if (!signal.nonce) return 'ignore';
  if (signal.nonce === ctx.handledNonce) return 'ignore';

  if (signal.triggered_by_id && ctx.currentUserId && signal.triggered_by_id === ctx.currentUserId) {
    return 'mark_seen';
  }

  if (ctx.source === 'poll') {
    if (!ctx.baselineInitialized) return 'set_baseline';
    if (signal.nonce === ctx.baselineNonce) return 'ignore';
    return 'reload';
  }

  // Postgres Realtime only emits live writes occurring after subscription
  return 'reload';
}

export function recordInitialForceReloadBaseline(rawValue: unknown) {
  if (baselineInitialized) return;
  const parsed = parseForceReloadSignal(rawValue);
  baselineNonce = parsed?.nonce ?? null;
  baselineInitialized = true;
}

export function handleForceReloadValue(
  rawValue: unknown,
  source: 'realtime' | 'poll',
  currentUserId?: string | null,
  reloadFn: () => void = () => window.location.reload()
): boolean {
  const signal = parseForceReloadSignal(rawValue);
  if (!signal) {
    if (source === 'poll' && !baselineInitialized) {
      baselineInitialized = true;
      baselineNonce = null;
    }
    return false;
  }

  const action = evaluateForceReloadSignal(signal, {
    source,
    currentUserId,
    handledNonce: readHandledNonce(),
    baselineInitialized,
    baselineNonce,
  });

  if (action === 'ignore') return false;

  if (action === 'set_baseline') {
    baselineNonce = signal.nonce;
    baselineInitialized = true;
    return false;
  }

  if (action === 'mark_seen') {
    writeHandledNonce(signal.nonce);
    baselineNonce = signal.nonce;
    baselineInitialized = true;
    return false;
  }

  // action === 'reload'
  if (isReloadScheduled) return false;
  isReloadScheduled = true;
  writeHandledNonce(signal.nonce);
  baselineNonce = signal.nonce;
  baselineInitialized = true;

  const reasonSuffix = signal.reason ? ` (${signal.reason})` : '';
  void enterpriseSwal.fire({
    icon: 'info',
    title: 'ระบบมีการอัปเดตเวอร์ชันใหม่',
    text: `${signal.triggered_by} สั่งรีเฟรชหน้าเว็บอัตโนมัติ${reasonSuffix} — กำลังรีโหลดใน 3 วินาที...`,
    timer: FORCE_RELOAD_COUNTDOWN_MS,
    timerProgressBar: true,
    showConfirmButton: false,
    allowOutsideClick: false,
    allowEscapeKey: false,
  });

  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    reloadFn();
  }, FORCE_RELOAD_COUNTDOWN_MS);

  return true;
}

export function resetForceReloadStateForTests() {
  baselineInitialized = false;
  baselineNonce = null;
  isReloadScheduled = false;
  if (reloadTimer !== null) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
}
