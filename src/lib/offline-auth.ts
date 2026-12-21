'use client';
// Repent Enterprise — offline authentication (Task 65).
// Developed and Powered by KINGSTECH PLC.
//
// HOW STAFF SIGN IN WHEN THE INTERNET IS DOWN (documented honestly):
// - On every successful ONLINE sign-in, this device stores a per-user
//   "offline ticket": a PBKDF2-SHA256 password verifier (150,000 iterations,
//   per-ticket random salt) plus a snapshot of the staff member's identity,
//   role permissions, branch/shop scope and organisation. The password itself
//   is NEVER stored — only the derived hash. Signing in offline re-derives the
//   hash from the typed password and compares.
// - Signing in offline opens an OFFLINE SESSION (12-hour lifetime, mirroring
//   the server session) that carries the ticket's snapshot into the app. Cash
//   sales queue exactly as they already do; everything else waits for the
//   server. The typed password is held in sessionStorage ONLY so the till can
//   convert the offline session into a real server session the moment
//   connectivity returns (automatic re-authentication) — then it is wiped.
// - Honest limits: tickets live on THIS device only, expire after 7 days,
//   and cannot know about server-side deactivations or password resets that
//   happened after they were saved. The Offline & Sync page lists every ticket
//   on this device and can remove them. An account flagged must-change-password
//   (admin-issued credentials) cannot sign in offline until it has connected
//   once and set its own password.

export type OfflineUserSnapshot = {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isSuperAdmin: boolean;
  role: string | null;
  permissions: string[];
  branchId: string | null;
  storefrontId: string | null;
  storefrontName: string | null;
};

export type OfflineOrgSnapshot = {
  id?: string | null;
  name: string;
  currency: string;
  currencySymbol: string;
  taxInclusive: boolean;
  receiptFooter: string | null;
};

export type OfflineBranchSnapshot = { id: string; code: string; name: string };
export type OfflineStorefrontSnapshot = { id: string; name: string; code: string; branchId: string; branchName?: string };

export type OfflineTicket = {
  userId: string;
  /** The identifier the staff member typed when the ticket was saved (display). */
  identifier: string;
  email: string;
  username: string | null;
  displayName: string;
  role: string | null;
  isSuperAdmin: boolean;
  permissions: string[];
  branchId: string | null;
  storefrontId: string | null;
  storefrontName: string | null;
  org: OfflineOrgSnapshot;
  branches: OfflineBranchSnapshot[];
  storefronts: OfflineStorefrontSnapshot[];
  /** PBKDF2 verifier. */
  salt: string; // hex
  iterations: number;
  hash: string; // hex (256-bit)
  issuedAt: number; // epoch ms
  mustChangePassword: boolean;
};

export type OfflineSessionSnapshot = {
  user: OfflineUserSnapshot;
  org: OfflineOrgSnapshot;
  branches: OfflineBranchSnapshot[];
  storefronts: OfflineStorefrontSnapshot[];
  startedAt: number;
  expiresAt: number;
};

export type OfflineVerifyResult =
  | { ok: true; session: OfflineSessionSnapshot }
  | { ok: false; reason: 'NO_MATCH' | 'EXPIRED' | 'MUST_CHANGE_PASSWORD' };

const TICKETS_KEY = 're_offline_tickets_v1';
const SESSION_KEY = 're_offline_session_v1';
const REAUTH_KEY = 're_offline_reauth_v1';

export const OFFLINE_TICKET_MAX_AGE_MS = 7 * 24 * 3600 * 1000; // 7 days
export const OFFLINE_SESSION_HOURS = 12; // mirrors the server session
const PBKDF2_ITERATIONS = 150000;

// ------------------------------ crypto (WebCrypto) ------------------------------

function randomSaltHex(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

function hexEncode(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('');
}

/** PBKDF2-SHA256(password, saltHex) -> 256-bit hex. Runs ~100-300ms in browsers. */
async function deriveVerifier(password: string, saltHex: string, iterations: number): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return hexEncode(bits);
}

/** Constant-time hex comparison (defensive; local verification, not network). */
function hexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ------------------------------ storage helpers ------------------------------

function readTickets(): OfflineTicket[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TICKETS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as OfflineTicket[]) : [];
  } catch {
    return [];
  }
}

function writeTickets(tickets: OfflineTicket[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TICKETS_KEY, JSON.stringify(tickets));
  } catch {
    /* storage full/blocked — offline sign-in simply won't be remembered */
  }
}

// ------------------------------ tickets ------------------------------

export type SaveTicketArgs = {
  identifier: string;
  password: string;
  user: OfflineUserSnapshot;
  org: OfflineOrgSnapshot;
  branches: OfflineBranchSnapshot[];
  storefronts: OfflineStorefrontSnapshot[];
};

/** Save (or refresh) this device's offline ticket for a signed-in user. */
export async function saveOfflineTicket(args: SaveTicketArgs): Promise<void> {
  if (typeof window === 'undefined') return;
  const salt = randomSaltHex();
  const hash = await deriveVerifier(args.password, salt, PBKDF2_ITERATIONS);
  const ticket: OfflineTicket = {
    userId: args.user.id,
    identifier: args.identifier.trim().toLowerCase(),
    email: args.user.email.toLowerCase(),
    username: args.user.username ? args.user.username.toLowerCase() : null,
    displayName: args.user.name,
    role: args.user.role,
    isSuperAdmin: args.user.isSuperAdmin,
    permissions: args.user.permissions,
    branchId: args.user.branchId,
    storefrontId: args.user.storefrontId,
    storefrontName: args.user.storefrontName,
    org: args.org,
    branches: args.branches,
    storefronts: args.storefronts,
    salt,
    iterations: PBKDF2_ITERATIONS,
    hash,
    issuedAt: Date.now(),
    // Task 65 — a flagged ticket (admin-issued starter password) honestly
    // refuses offline sign-in; the gate refreshes it with the user's own
    // password and a false flag once they have passed.
    mustChangePassword: (args.user as { mustChangePassword?: boolean }).mustChangePassword === true,
  };
  const tickets = readTickets().filter((t) => t.userId !== ticket.userId);
  writeTickets([...tickets, ticket]);
}

export type TicketSummary = {
  userId: string;
  displayName: string;
  email: string;
  username: string | null;
  role: string | null;
  issuedAt: number;
  expiresAt: number;
  expired: boolean;
};

/** UI listing (Offline & Sync page) — no verifier material. */
export function listOfflineTickets(): TicketSummary[] {
  const now = Date.now();
  return readTickets()
    .map((t) => ({
      userId: t.userId,
      displayName: t.displayName,
      email: t.email,
      username: t.username,
      role: t.role,
      issuedAt: t.issuedAt,
      expiresAt: t.issuedAt + OFFLINE_TICKET_MAX_AGE_MS,
      expired: t.issuedAt + OFFLINE_TICKET_MAX_AGE_MS < now,
    }))
    .sort((a, b) => b.issuedAt - a.issuedAt);
}

export function removeOfflineTicket(userId: string): void {
  writeTickets(readTickets().filter((t) => t.userId !== userId));
}

export function hasOfflineTickets(): boolean {
  return readTickets().length > 0;
}

/** Find the ticket matching a typed identifier (email OR username OR the
 *  identifier it was saved under). */
function findTicket(identifier: string): OfflineTicket | null {
  const id = identifier.trim().toLowerCase();
  if (!id) return null;
  const tickets = readTickets();
  return (
    tickets.find((t) => t.email === id) ??
    tickets.find((t) => t.username === id) ??
    tickets.find((t) => t.identifier === id) ??
    null
  );
}

// ------------------------------ offline sign-in ------------------------------

/** Verify credentials against this device's tickets and build an offline
 *  session. Refuses expired tickets and must-change-password accounts. */
export async function verifyOfflineCredentials(identifier: string, password: string): Promise<OfflineVerifyResult> {
  const ticket = findTicket(identifier);
  if (!ticket) return { ok: false, reason: 'NO_MATCH' };
  if (ticket.issuedAt + OFFLINE_TICKET_MAX_AGE_MS < Date.now()) return { ok: false, reason: 'EXPIRED' };
  if (ticket.mustChangePassword) return { ok: false, reason: 'MUST_CHANGE_PASSWORD' };

  const derived = await deriveVerifier(password, ticket.salt, ticket.iterations);
  if (!hexEqual(derived, ticket.hash)) return { ok: false, reason: 'NO_MATCH' };

  const startedAt = Date.now();
  return {
    ok: true,
    session: {
      user: {
        id: ticket.userId,
        name: ticket.displayName,
        email: ticket.email,
        username: ticket.username,
        isSuperAdmin: false, // honesty: super-admin powers are server-side; offline sessions are plain staff sessions
        role: ticket.role,
        permissions: ticket.permissions,
        branchId: ticket.branchId,
        storefrontId: ticket.storefrontId,
        storefrontName: ticket.storefrontName,
      },
      org: ticket.org,
      branches: ticket.branches,
      storefronts: ticket.storefronts,
      startedAt,
      expiresAt: startedAt + OFFLINE_SESSION_HOURS * 3600 * 1000,
    },
  };
}

// ------------------------------ offline session ------------------------------

export function saveOfflineSession(session: OfflineSessionSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* ignore */
  }
}

export function loadValidOfflineSession(): OfflineSessionSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as OfflineSessionSnapshot;
    if (!s?.user?.id || s.expiresAt < Date.now()) {
      window.localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export function clearOfflineSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

// ------------------------------ re-auth stash ------------------------------
// The credentials typed at OFFLINE sign-in are held in sessionStorage (this
// tab only, cleared by the browser when the tab closes) so the till can turn
// the offline session into a real server session the moment connectivity
// returns. They are wiped on successful re-auth, on sign-out, and by the
// browser at end of tab life. Never localStorage. Never a cookie.

export function stashReauth(identifier: string, password: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(REAUTH_KEY, JSON.stringify({ identifier, password }));
  } catch {
    /* ignore — reconnect will simply ask for a fresh sign-in */
  }
}

export function peekReauthStash(): { identifier: string; password: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(REAUTH_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    return s?.identifier && s?.password ? { identifier: s.identifier, password: s.password } : null;
  } catch {
    return null;
  }
}

export function clearReauthStash(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(REAUTH_KEY);
  } catch {
    /* ignore */
  }
}
