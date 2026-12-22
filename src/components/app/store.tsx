'use client';
// Repent Enterprise — global client store (Zustand). Developed and Powered by KINGSTECH PLC.
import { create } from 'zustand';
import { apiGet, apiPost } from '@/lib/api-client';
import {
  clearOfflineSession, clearReauthStash, loadValidOfflineSession,
  peekReauthStash, type OfflineSessionSnapshot,
} from '@/lib/offline-auth';
import { clearSyncedAndLocalData } from './offline';

export type AppUser = {
  id: string;
  name: string;
  email: string;
  username?: string | null; // Task 65 — optional sign-in handle
  mustChangePassword?: boolean; // Task 65 — admin-issued credentials: the change gate
  offline?: boolean; // Task 65 — this session came from an offline sign-in (no server cookie)
  isSuperAdmin: boolean;
  role: string | null;
  permissions: string[];
  branchId: string | null;
  storefrontId: string | null;
  storefrontName: string | null;
};

export type AppBranch = { id: string; code: string; name: string };

export type AppStorefront = { id: string; name: string; code: string; branchId: string; branchName?: string };

export type AppOrg = {
  id: string;
  name: string;
  currency: string;
  currencySymbol: string;
  taxInclusive: boolean;
  receiptFooter: string | null;
};

export type ActiveRegisterSession = {
  id: string;
  registerId: string;
  registerName: string;
  branchId: string;
  branchName: string;
  openingFloat: number;
} | null;

type AppState = {
  booted: boolean;
  loadingSession: boolean;
  user: AppUser | null;
  org: AppOrg | null;
  branches: AppBranch[];
  activeBranchId: string | null;
  storefronts: AppStorefront[];
  /** '' = all shops; an id narrows POS/dashboard/sales to that shop (shop-bound users are always forced to their own shop server-side). */
  activeStorefrontId: string;
  activeRegisterSession: ActiveRegisterSession;
  online: boolean;
  view: string;
  /** One-shot signal for the Settings module's tab focus (e.g. 'notifications')
   *  — set by other modules (the Notifications page's "Open notification settings"
   *  button), consumed and cleared when Settings mounts. */
  settingsFocus: string | null;
  needsSetup: boolean;

  setView: (v: string) => void;
  setSettingsFocus: (t: string | null) => void;
  setOnline: (v: boolean) => void;
  setNeedsSetup: (v: boolean) => void;
  boot: () => Promise<void>;
  refreshSession: () => Promise<void>;
  setActiveBranch: (branchId: string) => void;
  setActiveStorefront: (storefrontId: string) => void;
  setActiveRegisterSession: (s: ActiveRegisterSession) => void;
  /** Task 65 — turn an offline session into a real server session when
   *  connectivity returns (uses the re-auth stash from the offline sign-in). */
  adoptOfflineSession: (s: OfflineSessionSnapshot) => void;
  tryReconnect: () => Promise<void>;
  logout: () => Promise<void>;
};

function currentView(): string {
  if (typeof window === 'undefined') return 'dashboard';
  const h = window.location.hash.replace(/^#\/?/, '');
  return h || 'dashboard';
}

export const useApp = create<AppState>((set, get) => ({
  booted: false,
  loadingSession: true,
  user: null,
  org: null,
  branches: [],
  activeBranchId: null,
  storefronts: [],
  activeStorefrontId: '',
  activeRegisterSession: null,
  online: true,
  view: 'dashboard',
  settingsFocus: null,
  needsSetup: false,

  setView: (v) => {
    if (typeof window !== 'undefined') window.location.hash = `/${v}`;
    set({ view: v });
  },
  setSettingsFocus: (t) => set({ settingsFocus: t }),
  setOnline: (v) => set({ online: v }),
  setNeedsSetup: (v) => set({ needsSetup: v }),
  setActiveBranch: (branchId) => {
    // Switching branch invalidates a shop selection from the previous branch.
    const { storefronts, activeStorefrontId } = get();
    const stillValid = branchId === '' || storefronts.some((s) => s.id === activeStorefrontId && s.branchId === branchId);
    set({ activeBranchId: branchId, ...(stillValid ? {} : { activeStorefrontId: '' }) });
  },
  setActiveStorefront: (storefrontId) => set({ activeStorefrontId: storefrontId }),
  setActiveRegisterSession: (s) => set({ activeRegisterSession: s }),
  boot: async () => {
    set({ view: currentView() });
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', () => set({ view: currentView() }));
      set({ online: navigator.onLine });
      window.addEventListener('online', () => { set({ online: true }); void get().tryReconnect(); });
      window.addEventListener('offline', () => { set({ online: false }); });
      // Heartbeat: while an offline session is active, probe for connectivity
      // every 45s (navigator.onLine can lag behind a restored router).
      setInterval(() => { if (get().user?.offline) void get().tryReconnect(); }, 45000);
    }
    await get().refreshSession();
    set({ booted: true });
  },

  refreshSession: async () => {
    const wasOffline = get().user?.offline === true; // capture BEFORE the swap
    try {
      const data = await apiGet<any>('/api/auth/me');
      const storefronts: AppStorefront[] = data.storefronts ?? [];
      set({
        user: data.user,
        org: data.org,
        branches: data.branches ?? [],
        activeBranchId: data.user?.branchId ?? data.branches?.[0]?.id ?? null,
        storefronts,
        // Shop-bound users are pinned to their shop; others start at "all shops".
        activeStorefrontId: data.user?.storefrontId ?? '',
        activeRegisterSession: data.activeRegisterSession ?? null,
        loadingSession: false,
        needsSetup: false,
      });
      // A real server session replaces any offline session (the check uses the
      // PREVIOUS state — the fresh user never carries the offline flag).
      if (wasOffline) clearOfflineSession();
    } catch (err: any) {
      if (err?.status === 401) {
        try {
          const st = await apiGet<any>('/api/setup/status');
          set({ needsSetup: !!st.needsSetup, user: null, org: null, loadingSession: false });
        } catch {
          set({ user: null, org: null, loadingSession: false });
        }
      } else {
        // Server unreachable (offline / network drop) — Task 65: if this device
        // holds a valid offline session, keep the till staff working.
        const offline = loadValidOfflineSession();
        if (offline) {
          get().adoptOfflineSession(offline);
        } else {
          set({ user: null, org: null, loadingSession: false, online: false });
        }
      }
    }
  },

  adoptOfflineSession: (s) => {
    const user: AppUser = {
      ...s.user,
      offline: true,
      mustChangePassword: false, // offline sessions are never gated (flagged accounts are refused at offline sign-in)
    };
    set({
      user,
      org: s.org as any,
      branches: s.branches as any[],
      activeBranchId: s.user.branchId ?? s.branches?.[0]?.id ?? null,
      storefronts: s.storefronts as any[],
      activeStorefrontId: s.user.storefrontId ?? '',
      activeRegisterSession: null, // register sessions are server state — never trusted offline
      loadingSession: false,
      online: typeof navigator !== 'undefined' ? navigator.onLine : false,
    });
  },

  tryReconnect: async () => {
    const { user } = get();
    if (!user?.offline) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const stash = peekReauthStash();
    if (!stash) return;
    try {
      await apiPost('/api/auth/login', { identifier: stash.identifier, password: stash.password });
      // Success: the stash is spent and the offline era is over — the moment
      // the server accepts us, the stored offline session must never be
      // re-adopted, even if the very first /me probe hiccups on a connection
      // still settling (live-caught in the Task 65 production E2E: the re-login
      // succeeded but a flapping probe re-adopted the stale offline session).
      clearReauthStash();
      clearOfflineSession();
      // Small retry loop: the cookie is real, a settling connection may make the
      // first probe fail; the second or third lands the real session.
      for (let attempt = 0; attempt < 3; attempt++) {
        await get().refreshSession();
        const u = useApp.getState().user;
        if (u && !u.offline) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (err: any) {
      if (err?.status && typeof err.status === 'number') {
        // The SERVER answered and rejected the offline credentials (password
        // reset or account deactivation while this till was offline) — the
        // offline session must not continue. Honest sign-out.
        clearReauthStash();
        clearOfflineSession();
        set({ user: null, org: null, activeRegisterSession: null });
      }
      /* network errors: keep the offline session; the heartbeat retries. */
    }
  },

  logout: async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      /* ignore */
    }
    // Task 65 — an offline session and its re-auth stash never outlive sign-out.
    clearOfflineSession();
    clearReauthStash();
    // Task 67 — this device's user-scoped offline data never outlives sign-out
    // either: synced/acknowledged queue receipts are removed and the read-path
    // snapshots (sales lists + cached sale receipts of the signed-in user) are
    // wiped — a shared till never shows one cashier's history to the next.
    // PENDING sales stay: a till never discards a sale that is waiting to sync.
    try { await clearSyncedAndLocalData(); } catch { /* best-effort, local only */ }
    set({ user: null, org: null, activeRegisterSession: null });
  },
}));

export function can(user: AppUser | null, permission?: string | string[]): boolean {
  if (!permission) return true;
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  // A single permission or an ANY-of array (Stage 4: the Online Shop nav item
  // is visible to catalog staff OR orders staff).
  const required = Array.isArray(permission) ? permission : [permission];
  return required.some((p) => user.permissions.includes(p));
}
