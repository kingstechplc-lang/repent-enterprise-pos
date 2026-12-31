'use client';
// Repent Enterprise — staff & access control: user accounts (role + branch
// scope) and role permission management. Passwords are set/hashed server-side;
// org-wide accounts and SUPER_ADMIN grants are super-admin-only and the UI
// reflects that honestly.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useMemo, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, useList, FormDialog, Field, ConfirmDialog,
  formatDate, Badge2, SearchInput, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PasswordInput } from '../app/password-input';
import { useToast } from '@/hooks/use-toast';
import { PERMISSIONS } from '@/lib/permissions';
import { isGenericRoleName } from '@/lib/staff-display';
import { UserCog, Plus, Pencil, KeyRound, Power, ShieldCheck, Store } from 'lucide-react';

// ---------- types ----------

type StaffRow = {
  id: string; name: string; email: string; username: string | null; phone: string | null;
  isActive: boolean; isSuperAdmin: boolean; mustChangePassword: boolean;
  roleId: string | null; roleName: string | null;
  branchId: string | null; branchName: string | null;
  storefrontId: string | null; storefrontName: string | null;
  posCategoryIds: string[]; posCategoryNames: string[];
  lastLoginAt: string | null; createdAt: string;
};

type CategoryOpt = { id: string; name: string; productCount: number };
type ShopOpt = { id: string; name: string; code: string; branchId: string; branchName?: string };

type RoleRow = {
  id: string; name: string; description: string | null; isSystem: boolean;
  permissions: string[]; permissionCount: number; userCount: number;
};

type BranchOpt = { id: string; code: string; name: string };

function useOptions<T>(path: string | null) {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    if (!path) return;
    let cancel = false;
    apiGet<{ items: T[] }>(path)
      .then((d) => { if (!cancel) setItems(d.items ?? []); })
      .catch(() => { if (!cancel) setItems([]); });
    return () => { cancel = true; };
  }, [path]);
  return items;
}

// =====================================================================
// Staff tab
// =====================================================================

function StaffFormDialog({ open, onOpenChange, editing, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  editing: StaffRow | null; onSaved: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const roles = useOptions<RoleRow>('/api/roles');
  const branches = useOptions<BranchOpt>('/api/branches');
  const categories = useOptions<CategoryOpt>('/api/users/categories');
  const shops = useOptions<ShopOpt>('/api/storefronts');
  const isSuper = !!user?.isSuperAdmin;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [shopId, setShopId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [posAll, setPosAll] = useState(true);
  const [posCats, setPosCats] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name); setEmail(editing.email); setUsername(editing.username ?? ''); setPhone(editing.phone ?? '');
      setPassword(''); setRoleId(editing.roleId ?? ''); setBranchId(editing.branchId ?? 'orgwide');
      setShopId(editing.storefrontId ?? '');
      setIsActive(editing.isActive);
      setPosAll(editing.isSuperAdmin || editing.posCategoryIds.length === 0);
      setPosCats(new Set(editing.posCategoryIds));
    } else {
      setName(''); setEmail(''); setUsername(''); setPhone(''); setPassword(''); setRoleId(''); setBranchId(''); setShopId(''); setIsActive(true);
      setPosAll(true); setPosCats(new Set());
    }
     
  }, [open, editing]);

  // Shops selectable for the currently chosen branch (org-wide viewers see every shop).
  const branchShops = branchId === 'orgwide' || !branchId
    ? shops
    : shops.filter((s) => s.branchId === branchId);
  // Switching branch clears a shop selection that no longer fits.
  useEffect(() => {
    if (shopId && branchShops.length > 0 && !branchShops.some((s) => s.id === shopId)) setShopId('');
  }, [branchId, branchShops.length, shopId]);

  const togglePosCat = (id: string) => {
    setPosCats((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // POS access is only sent when the category list loaded — a failed load
      // must never silently clear or widen someone's entitlement.
      const posAccess = categories.length > 0 ? { posCategoryIds: posAll ? [] : [...posCats] } : {};
      // Shop assignment is only sent when the shop list loaded — a failed load
      // must never silently unassign (or assign) a shop.
      const shopAccess = shops.length > 0 || !!editing?.storefrontId ? { storefrontId: shopId || null } : {};
      const chosenShop = shops.find((s) => s.id === shopId);
      // A shop assignment forces the branch to the shop's branch (server enforces too).
      const effectiveBranch = shopId && chosenShop ? chosenShop.branchId : (branchId === 'orgwide' ? null : branchId);
      if (editing) {
        await apiPatch(`/api/users/${editing.id}`, {
          name, username: username || null, phone: phone || null,
          ...(roleId ? { roleId } : {}),
          branchId: effectiveBranch,
          ...shopAccess,
          isActive,
          ...posAccess,
        });
        toast({ title: 'Staff account updated', description: `${name} saved.` });
      } else {
        await apiPost('/api/users', {
          name, email, username: username || null, phone: phone || null, password, roleId,
          branchId: effectiveBranch,
          ...shopAccess,
          isActive,
          ...posAccess,
        });
        toast({ title: 'Staff account created', description: `${name} can now sign in with their email${username ? ` or username “${username}”` : ''} and the starter password — at first sign-in they must choose a password of their own.` });
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not save account', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title={editing ? `Edit ${editing.name}` : 'New staff account'}
      description={editing ? 'Role, branch scope and status take effect on the staff member\'s next request.' : 'The new staff member signs in with this email (or username) and the starter password — then must set a password of their own at first sign-in.'}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create account'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Full name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Abena Owusu" maxLength={120} />
            {/* Audit guard: a role word saved as the NAME would land on receipts
                and official documents as the person — warn before it ever does. */}
            {name.trim().length > 0 && isGenericRoleName(name) && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                This looks like a role, not a person. Receipts, official sheets and audit
                records print the name as the staff member's identity — capture the
                person's real name instead (e.g. Abena Owusu), so staff sharing a role
                stay distinguishable.
              </p>
            )}
          </Field>
          <Field label="Email" required hint={editing ? 'Email cannot be changed.' : undefined}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@repententerprise.com" disabled={!!editing} />
          </Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Username" hint="Optional — a short handle they can type instead of the email (lowercase, no spaces).">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. abena" autoCapitalize="none" maxLength={40} aria-label="Username (optional sign-in handle)" />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" maxLength={40} />
          </Field>
        </div>
        {!editing && (
          <Field label="Starter password" required hint="At least 8 characters. They must set a password of their own at first sign-in — the gate.">
            <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} aria-label="Starter password" />
          </Field>
        )}
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Role" required>
            <Select value={roleId || undefined} onValueChange={setRoleId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select a role" /></SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.id} value={r.id} disabled={r.name === 'SUPER_ADMIN' && !isSuper}>
                    {r.name}{r.isSystem ? ' (system)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Branch scope" required hint={isSuper ? 'Org-wide accounts can work at every branch.' : 'Only super administrators can create org-wide accounts.'}>
            <Select value={branchId || undefined} onValueChange={setBranchId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select a branch" /></SelectTrigger>
              <SelectContent>
                {isSuper && <SelectItem value="orgwide">All branches (org-wide)</SelectItem>}
                {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>
        {/* Shop (storefront) assignment — locks this member's POS, dashboard and
            sales history to ONE shop. Leave branch-wide for multi-shop staff. */}
        <Field label="Shop (storefront)" hint={shopId
          ? 'This member is locked to this shop: its catalog, its stock, its till — nothing else.'
          : 'Branch-wide members work across every shop. Assign a shop to isolate a cashier — e.g. the Provisions Shop cashier cannot see the Books shop.'}>
          <Select value={shopId || 'branchwide'} onValueChange={setShopId}>
            <SelectTrigger className="bg-background"><SelectValue placeholder="Shop assignment" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="branchwide">Branch-wide — all shops</SelectItem>
              {branchShops.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}{(!branchId || branchId === 'orgwide') && s.branchName ? ` · ${s.branchName}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="staff-active">Account active</Label>
            <p className="text-xs text-muted-foreground">Deactivated accounts cannot sign in.</p>
          </div>
          <Switch id="staff-active" checked={isActive} onCheckedChange={setIsActive} disabled={editing?.id === user?.id} />
        </div>
        {editing?.id === user?.id && <p className="text-xs text-amber-700">You cannot deactivate your own account.</p>}

        {/* POS terminal category access */}
        <div className="rounded-lg border p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5"><Store className="h-3.5 w-3.5 text-gold-600" />POS terminal access</Label>
              <p className="text-xs text-muted-foreground mt-0.5">Restrict which product categories this member can sell at the POS — e.g. provisions only, baby &amp; mothercare only, or all.</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-xs font-medium ${posAll ? 'text-emerald-700' : 'text-gold-700'}`}>{posAll ? 'All categories' : `${posCats.size} selected`}</span>
              <Switch checked={posAll} onCheckedChange={setPosAll} disabled={!!editing?.isSuperAdmin} aria-label="Allow all POS categories" />
            </div>
          </div>
          {editing?.isSuperAdmin ? (
            <p className="text-xs text-muted-foreground">Super administrators always have access to the full catalog.</p>
          ) : !posAll && (
            categories.length === 0 ? (
              <p className="text-xs text-amber-700">Category list unavailable — POS access cannot be edited right now.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1" style={{ scrollbarWidth: 'thin' }}>
                {categories.map((c) => {
                  const checked = posCats.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center gap-2 rounded-md border px-2.5 py-2 cursor-pointer transition-colors ${checked ? 'border-gold-500/60 bg-gold-500/10' : 'hover:bg-muted/50'}`}
                    >
                      <Checkbox checked={checked} onCheckedChange={() => togglePosCat(c.id)} aria-label={`Category ${c.name}`} />
                      <span className="text-sm min-w-0 truncate">{c.name}</span>
                      <span className="ml-auto text-[11px] text-muted-foreground shrink-0">{c.productCount}</span>
                    </label>
                  );
                })}
                {posCats.size === 0 && <p className="col-span-full text-xs text-amber-700">Select at least one category — or switch back to “All categories”.</p>}
              </div>
            )
          )}
        </div>
      </div>
    </FormDialog>
  );
}

function ResetPasswordDialog({ staff, onOpenChange, onDone }: {
  staff: StaffRow | null; onOpenChange: (o: boolean) => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (staff) setNewPassword(''); }, [staff]);

  const submit = async () => {
    if (!staff || busy) return;
    setBusy(true);
    try {
      await apiPatch(`/api/users/${staff.id}`, { newPassword });
      toast({ title: 'Password reset', description: `${staff.name}'s password was changed, their sessions were signed out — and at their next sign-in they must choose a password of their own.` });
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast({ title: 'Could not reset password', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!staff} onOpenChange={onOpenChange}
      title="Reset password"
      description={staff ? `Set a new password for ${staff.name} (${staff.email}). All their sessions will be signed out, and they must set a password of their own at the next sign-in.` : ''}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || newPassword.length < 8}>{busy ? 'Resetting…' : 'Reset password'}</Button>
        </div>
      }
    >
      <Field label="New starter password" required hint="At least 8 characters. The staff member replaces it with their own at next sign-in.">
        <PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={8} aria-label="New starter password" />
      </Field>
    </FormDialog>
  );
}

function StaffTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'users.manage');
  const list = useList<StaffRow>('/api/users');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<StaffRow | null>(null);

  const toggleActive = async (s: StaffRow) => {
    try {
      await apiPatch(`/api/users/${s.id}`, { isActive: !s.isActive });
      toast({ title: s.isActive ? 'Account deactivated' : 'Account activated', description: s.name });
      list.refresh();
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setConfirmToggle(null);
    }
  };

  const columns: Column<StaffRow>[] = [
    { key: 'name', header: 'Staff member', render: (s) => (
      <div className="min-w-0">
        <p className="font-medium truncate">{s.name}</p>
        <p className="text-xs text-muted-foreground truncate">{s.email}{s.username ? ` · @${s.username}` : ''}</p>
      </div>
    ) },
    { key: 'role', header: 'Role', render: (s) => (
      <div className="flex items-center gap-1.5 flex-wrap">
        {s.isSuperAdmin && <Badge2 tone="amber">super admin</Badge2>}
        <span className="text-sm">{s.roleName ?? '—'}</span>
        {s.mustChangePassword && <Badge2 tone="gold" title="Starter password still active — they must set their own at next sign-in">must set own password</Badge2>}
      </div>
    ) },
    { key: 'branch', header: 'Branch', className: 'hidden md:table-cell', render: (s) => s.branchName ?? <Badge2 tone="sky">org-wide</Badge2> },
    { key: 'shop', header: 'Shop', className: 'hidden lg:table-cell', render: (s) =>
      s.storefrontName
        ? <span className="inline-flex items-center gap-1" title={`Locked to ${s.storefrontName}`}><Badge2 tone="navy">{s.storefrontName}</Badge2></span>
        : <span className="text-xs text-muted-foreground">All shops</span>
    },
    { key: 'posAccess', header: 'POS access', className: 'hidden xl:table-cell', render: (s) =>
      s.isSuperAdmin ? <span className="text-xs text-muted-foreground">all categories</span>
      : s.posCategoryIds.length === 0 ? <span className="text-xs text-muted-foreground">All categories</span>
      : (
        <span className="inline-flex items-center gap-1" title={s.posCategoryNames.join(', ')}>
          <Badge2 tone="gold">{s.posCategoryNames.length} categor{s.posCategoryNames.length === 1 ? 'y' : 'ies'}</Badge2>
          <span className="text-xs text-muted-foreground truncate max-w-[140px] inline-block align-middle">{s.posCategoryNames.join(', ')}</span>
        </span>
      )
    },
    { key: 'lastLogin', header: 'Last sign-in', className: 'hidden lg:table-cell', render: (s) => <span className="text-sm text-muted-foreground">{s.lastLoginAt ? formatDate(s.lastLoginAt) : 'never'}</span> },
    { key: 'status', header: 'Status', render: (s) => s.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="rose">inactive</Badge2> },
    { key: 'actions', header: '', className: 'text-right', render: (s) => canManage ? (
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <Button variant="ghost" size="icon" aria-label={`Edit ${s.name}`} onClick={() => { setEditing(s); setDialogOpen(true); }}>
          <Pencil className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" aria-label={`Reset password for ${s.name}`} onClick={() => setResetting(s)}>
          <KeyRound className="h-4 w-4" />
        </Button>
        {s.id !== user?.id && (
          s.isActive ? (
            <Button variant="ghost" size="icon" aria-label={`Deactivate ${s.name}`} onClick={() => setConfirmToggle(s)}>
              <Power className="h-4 w-4 text-rose-600" />
            </Button>
          ) : (
            <Button variant="ghost" size="icon" aria-label={`Activate ${s.name}`} onClick={() => void toggleActive(s)}>
              <Power className="h-4 w-4 text-emerald-600" />
            </Button>
          )
        )}
      </div>
    ) : null },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <SearchInput value={list.q} onChange={list.setQ} placeholder="Search staff by name or email…" />
        {canManage && (
          <Button onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus className="h-4 w-4 mr-1" /> New staff account
          </Button>
        )}
      </div>
      <DataTable columns={columns} rows={list.items} disablePagination pagination={list.pagination} loading={list.loading} />
      <StaffFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSaved={() => list.refresh()} />
      <ResetPasswordDialog staff={resetting} onOpenChange={(o) => !o && setResetting(null)} onDone={() => list.refresh()} />
      <ConfirmDialog
        open={!!confirmToggle} onOpenChange={(o) => !o && setConfirmToggle(null)}
        title="Deactivate account?"
        description={confirmToggle ? `${confirmToggle.name} will no longer be able to sign in. Their history is kept.` : ''}
        confirmLabel="Deactivate" destructive
        onConfirm={() => confirmToggle ? toggleActive(confirmToggle) : Promise.resolve()}
      />
    </div>
  );
}

// =====================================================================
// Roles tab
// =====================================================================

/** Permissions grouped by first key segment (dashboard., sales., …). */
function usePermissionGroups() {
  return useMemo(() => {
    const groups = new Map<string, { key: string; label: string; description: string }[]>();
    for (const [key, label] of Object.entries(PERMISSIONS)) {
      const prefix = key.split('.')[0];
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix)!.push({ key, label, description: label });
    }
    return [...groups.entries()]
      .map(([prefix, perms]) => ({ prefix, perms: perms.sort((a, b) => a.key.localeCompare(b.key)) }))
      .sort((a, b) => a.prefix.localeCompare(b.prefix));
  }, []);
}

function RoleEditDialog({ role, onOpenChange, onSaved }: {
  role: RoleRow | null; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const isSuper = !!user?.isSuperAdmin;
  const groups = usePermissionGroups();
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (role) {
      setDescription(role.description ?? '');
      setSelected(new Set(role.permissions));
      setExpanded(new Set(groups.filter((g) => role.permissions.some((p) => p.startsWith(g.prefix + '.'))).map((g) => g.prefix)));
    }
     
  }, [role]);

  const locked = role?.name === 'SUPER_ADMIN' && !isSuper;

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const toggleGroup = (prefix: string, keys: string[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const allOn = keys.every((k) => next.has(k));
      for (const k of keys) { if (allOn) next.delete(k); else next.add(k); }
      return next;
    });
  };

  const submit = async () => {
    if (!role || busy) return;
    setBusy(true);
    try {
      await apiPatch(`/api/roles/${role.id}`, {
        description: description || null,
        permissions: [...selected],
      });
      toast({ title: 'Role updated', description: `${role.name} now grants ${selected.size} permission${selected.size === 1 ? '' : 's'}.` });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not update role', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!role} onOpenChange={onOpenChange} wide
      title={role ? `Edit role — ${role.name}` : ''}
      description={locked
        ? 'Only a super administrator can modify the SUPER_ADMIN role.'
        : role?.isSystem
          ? 'System role: the name is fixed, but permissions can be tuned. Changes apply immediately to everyone with this role.'
          : 'Pick the permissions this role grants. Changes apply immediately to everyone with this role.'}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || locked || selected.size === 0}>{busy ? 'Saving…' : `Save role (${selected.size} permissions)`}</Button>
        </div>
      }
    >
      {role && (
        <div className="space-y-4">
          <Field label="Description">
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this role for?" maxLength={300} disabled={locked} />
          </Field>
          <div className="space-y-2">
            {groups.map((g) => {
              const keys = g.perms.map((p) => p.key);
              const on = keys.filter((k) => selected.has(k)).length;
              const allOn = on === keys.length;
              const isOpen = expanded.has(g.prefix);
              return (
                <div key={g.prefix} className="border rounded-lg">
                  <div className="flex items-center gap-2 px-3 py-2 bg-muted/40">
                    <Checkbox
                      id={`grp-${g.prefix}`}
                      checked={allOn ? true : on > 0 ? 'indeterminate' : false}
                      onCheckedChange={() => !locked && toggleGroup(g.prefix, keys)}
                      disabled={locked}
                      aria-label={`Toggle all ${g.prefix} permissions`}
                    />
                    <button
                      type="button" className="flex-1 text-left text-sm font-medium capitalize"
                      onClick={() => setExpanded((prev) => { const n = new Set(prev); if (n.has(g.prefix)) n.delete(g.prefix); else n.add(g.prefix); return n; })}
                    >
                      {g.prefix} <span className="text-muted-foreground font-normal">({on}/{keys.length})</span>
                    </button>
                    <span className="text-xs text-muted-foreground">{isOpen ? '▲' : '▼'}</span>
                  </div>
                  {isOpen && (
                    <div className="grid sm:grid-cols-2 gap-1 px-3 py-2">
                      {g.perms.map((p) => (
                        <label key={p.key} className="flex items-start gap-2 text-sm py-1 cursor-pointer">
                          <Checkbox checked={selected.has(p.key)} onCheckedChange={() => !locked && toggle(p.key)} disabled={locked} className="mt-0.5" />
                          <span>
                            <span className="font-mono text-xs">{p.key}</span>
                            <span className="block text-xs text-muted-foreground">{p.label}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </FormDialog>
  );
}

function RolesTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'roles.manage');
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<RoleRow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: RoleRow[] }>('/api/roles');
      setRoles(d.items ?? []);
    } catch {
      setRoles([]);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New role</Button>
        </div>
      )}
      {loading ? (
        <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}</div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {roles.map((r) => (
            <div key={r.id} className="border rounded-lg p-4 bg-card flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium flex items-center gap-2 flex-wrap">
                    {r.name}
                    {r.isSystem && <Badge2 tone="slate">system</Badge2>}
                  </p>
                  <p className="text-sm text-muted-foreground mt-0.5">{r.description ?? 'No description'}</p>
                </div>
                {canManage && (
                  <Button variant="outline" size="sm" onClick={() => setEditing(r)}>
                    <Pencil className="h-3.5 w-3.5 mr-1" />Permissions
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5" />{r.permissionCount} permissions</span>
                <span className="inline-flex items-center gap-1"><UserCog className="h-3.5 w-3.5" />{r.userCount} user{r.userCount === 1 ? '' : 's'}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      <RoleEditDialog role={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={load} />
      <CreateRoleDialog open={createOpen} onOpenChange={setCreateOpen} onSaved={load} />
    </div>
  );
}

function CreateRoleDialog({ open, onOpenChange, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const groups = usePermissionGroups();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setName(''); setDescription(''); setSelected(new Set()); setExpanded(new Set()); }
  }, [open]);

  const toggle = (key: string) => {
    setSelected((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  };
  const toggleGroup = (prefix: string, keys: string[]) => {
    setSelected((prev) => {
      const n = new Set(prev);
      const allOn = keys.every((k) => n.has(k));
      for (const k of keys) { if (allOn) n.delete(k); else n.add(k); }
      return n;
    });
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiPost('/api/roles', { name, description: description || null, permissions: [...selected] });
      toast({ title: 'Role created', description: `${name} with ${selected.size} permission${selected.size === 1 ? '' : 's'}.` });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not create role', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} wide
      title="New role"
      description="Create a custom permission set, then assign it to staff from the Staff tab."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || selected.size === 0 || name.length < 2}>{busy ? 'Creating…' : 'Create role'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Role name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Floor Supervisor" maxLength={60} />
          </Field>
          <Field label="Description">
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" maxLength={300} />
          </Field>
        </div>
        <div className="space-y-2">
          <Label>Permissions <span className="text-rose-600">*</span></Label>
          {groups.map((g) => {
            const keys = g.perms.map((p) => p.key);
            const on = keys.filter((k) => selected.has(k)).length;
            const allOn = on === keys.length;
            const isOpen = expanded.has(g.prefix);
            return (
              <div key={g.prefix} className="border rounded-lg">
                <div className="flex items-center gap-2 px-3 py-2 bg-muted/40">
                  <Checkbox
                    checked={allOn ? true : on > 0 ? 'indeterminate' : false}
                    onCheckedChange={() => toggleGroup(g.prefix, keys)}
                    aria-label={`Toggle all ${g.prefix} permissions`}
                  />
                  <button type="button" className="flex-1 text-left text-sm font-medium capitalize"
                    onClick={() => setExpanded((prev) => { const n = new Set(prev); if (n.has(g.prefix)) n.delete(g.prefix); else n.add(g.prefix); return n; })}>
                    {g.prefix} <span className="text-muted-foreground font-normal">({on}/{keys.length})</span>
                  </button>
                  <span className="text-xs text-muted-foreground">{isOpen ? '▲' : '▼'}</span>
                </div>
                {isOpen && (
                  <div className="grid sm:grid-cols-2 gap-1 px-3 py-2">
                    {g.perms.map((p) => (
                      <label key={p.key} className="flex items-start gap-2 text-sm py-1 cursor-pointer">
                        <Checkbox checked={selected.has(p.key)} onCheckedChange={() => toggle(p.key)} className="mt-0.5" />
                        <span>
                          <span className="font-mono text-xs">{p.key}</span>
                          <span className="block text-xs text-muted-foreground">{p.label}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Module
// =====================================================================

export default function StaffModule() {
  return (
    <div>
      <PageHeader
        title="Staff & Access Control"
        description="Manage who can sign in, what they can do, and where they work."
      />
      <Tabs defaultValue="staff">
        <TabsList className="mb-3">
          <TabsTrigger value="staff"><UserCog className="h-4 w-4 mr-1.5" />Staff</TabsTrigger>
          <TabsTrigger value="roles"><ShieldCheck className="h-4 w-4 mr-1.5" />Roles</TabsTrigger>
        </TabsList>
        <TabsContent value="staff"><StaffTab /></TabsContent>
        <TabsContent value="roles"><RolesTab /></TabsContent>
      </Tabs>
    </div>
  );
}
