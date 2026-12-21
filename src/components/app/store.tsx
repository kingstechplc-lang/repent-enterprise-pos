'use client';
// Repent Enterprise — global client store (Zustand). Developed and Powered by KINGSTECH PLC.
import { create } from 'zustand';
import { apiGet, apiPost } from '@/lib/api-client';

export type AppUser = {
  id: string;
  name: string;
  email: string;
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
      window.addEventListener('online', () => set({ online: true }));
      window.addEventListener('offline', () => set({ online: false }));
    }
    await get().refreshSession();
    set({ booted: true });
  },

  refreshSession: async () => {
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
    } catch (err: any) {
      if (err?.status === 401) {
        try {
          const st = await apiGet<any>('/api/setup/status');
          set({ needsSetup: !!st.needsSetup, user: null, org: null, loadingSession: false });
        } catch {
          set({ user: null, org: null, loadingSession: false });
        }
      } else {
        set({ user: null, org: null, loadingSession: false, online: false });
      }
    }
  },

  logout: async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      /* ignore */
    }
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
