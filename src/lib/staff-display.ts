// Repent Enterprise — staff attribution for official documents.
// Developed and Powered by KINGSTECH PLC.
//
// The owner's audit rule: a document must say WHICH PERSON acted, never just
// the role ("Admin", "Cashier", "Sales Person"). When many staff share one
// role, the name — not the job title — is what makes the audit trail
// answerable. This module is the single source of truth for turning a staff
// account into the one line documents print:
//
//   "Abena Owusu · Cashier"            — the normal case: name + humanized role
//   "Cashier (Main) — cashier@…"       — an account literally named after its
//                                        role: the login handle is appended so
//                                        two such accounts stay distinguishable
//
// Pure, isomorphic (no server imports): the API routes use it to shape
// payloads, the PDF builders print it, and the Staff form uses the detector
// to warn before a role-word is saved as a person's name.

/** Role words a person might type into a "Full name" field by mistake. Each
 *  entry is matched after lowercasing and stripping punctuation, parentheses
 *  and trailing digits — so "Cashier", "CASHIER (Main)" and "Cashier 2" all
 *  count as generic. */
const GENERIC_ROLE_WORDS = new Set([
  'admin', 'administrator', 'super admin', 'superuser', 'owner', 'proprietor',
  'manager', 'general manager', 'branch manager', 'shop manager', 'store manager',
  'supervisor', 'floor supervisor', 'cashier', 'teller', 'clerk', 'attendant',
  'shop assistant', 'sales assistant', 'salesperson', 'sales person', 'sales rep',
  'sales representative', 'sales', 'wholesale rep', 'accountant', 'accounts officer',
  'inventory officer', 'stock controller', 'storekeeper', 'store keeper',
  'warehouse manager', 'warehouse officer', 'operator', 'staff', 'user', 'worker',
  'employee', 'receptionist', 'security', 'cleaner',
]);

/** Lowercase "BRANCH_MANAGER"/"SUPER_ADMIN"-style role keys into readable
 *  words: "Branch Manager", "Super Admin". Returns null for empty input. */
export function humanRole(role: string | null | undefined): string | null {
  const r = (role ?? '').trim();
  if (!r) return null;
  return r
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w.length ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(' ');
}

/** True when a "name" is really just a role word — e.g. "Admin",
 *  "Cashier (Main)", "Sales Person 2". */
export function isGenericRoleName(name: string | null | undefined): boolean {
  const cleaned = (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')   // drop "(Main)"-style qualifiers
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*\d+\s*$/, '') // trailing "2" — "Cashier 2"
    .trim();
  if (!cleaned) return false;
  return GENERIC_ROLE_WORDS.has(cleaned);
}

/** The staff identity documents are allowed to print. */
export type StaffAttribution = {
  name: string;
  /** Role name as stored (raw key or display name — humanRole normalizes). */
  role?: string | null;
  email?: string | null;
  username?: string | null;
};

/** One audit-ready line for a document. */
export function documentStaffLine(a: StaffAttribution | null | undefined): string | null {
  if (!a) return null;
  const name = (a.name ?? '').trim();
  const email = (a.email ?? '').trim() || null;
  const username = (a.username ?? '').trim() || null;
  const handle = username ?? email;
  const fallback = name || handle || 'Staff';
  const role = humanRole(a.role);

  // An account named after its role adds NO role part (that would read
  // "Cashier · Cashier") — the login handle is what tells them apart.
  if (isGenericRoleName(name)) {
    return handle ? `${fallback} — ${handle}` : fallback;
  }
  return role ? `${fallback} · ${role}` : fallback;
}
