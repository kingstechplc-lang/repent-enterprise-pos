'use client';
// Repent Enterprise — branches: directory with staff/location/register counts,
// creation (auto-provisions a sales floor + first register) and guarded
// activation/deactivation. Deactivation is blocked while the branch holds stock
// or has an open register session — the server enforces it and explains why.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, FormDialog, Field, ConfirmDialog,
  Badge2, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { Building2, Plus, Pencil, Power } from 'lucide-react';

type BranchRow = {
  id: string; code: string; name: string; address: string | null; phone: string | null;
  email: string | null; timezone: string; isActive: boolean; createdAt: string;
  staffCount: number; registerCount: number; locationCount: number; salesCount: number;
};

export default function BranchesModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'branches.manage');
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<BranchRow | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<BranchRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: BranchRow[] }>('/api/branches?includeInactive=true');
      setBranches(d.items ?? []);
    } catch {
      setBranches([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggleActive = async (b: BranchRow) => {
    try {
      await apiPatch(`/api/branches/${b.id}`, { isActive: !b.isActive });
      toast({ title: b.isActive ? 'Branch deactivated' : 'Branch activated', description: b.name });
      await load();
    } catch (err) {
      toast({ title: b.isActive ? 'Cannot deactivate branch' : 'Cannot activate branch', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setConfirmToggle(null);
    }
  };

  const columns: Column<BranchRow>[] = [
    { key: 'code', header: 'Code', render: (b) => <span className="font-mono text-sm font-medium">{b.code}</span> },
    { key: 'name', header: 'Branch', render: (b) => (
      <div className="min-w-0">
        <p className="font-medium truncate">{b.name}</p>
        {b.address && <p className="text-xs text-muted-foreground truncate max-w-[220px]">{b.address}</p>}
      </div>
    ) },
    { key: 'phone', header: 'Phone', className: 'hidden md:table-cell', render: (b) => <span className="text-sm">{b.phone ?? '—'}</span> },
    { key: 'staff', header: 'Staff', className: 'hidden sm:table-cell', render: (b) => (
      <span className="text-sm tabular-nums">{b.staffCount}</span>
    ) },
    { key: 'resources', header: 'Locations / Registers', className: 'hidden lg:table-cell', render: (b) => (
      <span className="text-sm text-muted-foreground tabular-nums">{b.locationCount} / {b.registerCount}</span>
    ) },
    { key: 'status', header: 'Status', render: (b) => b.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="rose">inactive</Badge2> },
    { key: 'actions', header: '', className: 'text-right', render: (b) => canManage ? (
      <div className="flex items-center justify-end gap-1">
        <Button variant="ghost" size="icon" aria-label={`Edit ${b.name}`} onClick={() => setEditing(b)}>
          <Pencil className="h-4 w-4" />
        </Button>
        {b.isActive ? (
          <Button variant="ghost" size="icon" aria-label={`Deactivate ${b.name}`} onClick={() => setConfirmToggle(b)}>
            <Power className="h-4 w-4 text-rose-600" />
          </Button>
        ) : (
          <Button variant="ghost" size="icon" aria-label={`Activate ${b.name}`} onClick={() => void toggleActive(b)}>
            <Power className="h-4 w-4 text-emerald-600" />
          </Button>
        )}
      </div>
    ) : null },
  ];

  return (
    <div>
      <PageHeader
        title="Branches"
        description="Physical sales locations. New branches get a sales floor and register automatically."
        actions={canManage ? (
          <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New branch</Button>
        ) : undefined}
      />

      <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
        Deactivation is blocked while a branch still holds stock or has an open register session — transfer or write off stock first.
      </div>

      <DataTable
        columns={columns} rows={branches} loading={loading}
        empty={<div className="flex flex-col items-center justify-center py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <Building2 className="h-10 w-10 text-muted-foreground/50 mb-3" />
          <p className="font-medium">No branches yet</p>
          <p className="text-sm text-muted-foreground mt-1">Create your first branch to start selling.</p>
        </div>}
      />

      <CreateBranchDialog open={createOpen} onOpenChange={setCreateOpen} onSaved={load} />

      <EditBranchDialog branch={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={load} />

      <ConfirmDialog
        open={!!confirmToggle} onOpenChange={(o) => !o && setConfirmToggle(null)}
        title="Deactivate branch?"
        description={confirmToggle
          ? `"${confirmToggle.name}" will be hidden from operations. The server will refuse if it still holds stock or has an open register session.`
          : ''}
        confirmLabel="Deactivate" destructive
        onConfirm={() => confirmToggle ? toggleActive(confirmToggle) : Promise.resolve()}
      />
    </div>
  );
}

function CreateBranchDialog({ open, onOpenChange, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setCode(''); setName(''); setAddress(''); setPhone(''); }
  }, [open]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const d = await apiPost<{ name: string; salesFloorLocation: { code: string }; register: { name: string } }>('/api/branches', {
        code, name, address: address || null, phone: phone || null,
      });
      toast({
        title: 'Branch created',
        description: `${d.name} is ready — sales floor ${d.salesFloorLocation.code} and ${d.register.name} were provisioned automatically.`,
      });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not create branch', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title="New branch"
      description="A sales floor location and a first register are created automatically so you can receive stock and sell immediately."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || code.length < 2 || name.length < 2}>{busy ? 'Creating…' : 'Create branch'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-4">
          <Field label="Code" required hint="Letters/numbers, e.g. TEMA.">
            <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="TEMA" maxLength={16} />
          </Field>
          <div className="col-span-2">
            <Field label="Branch name" required>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tema Branch" maxLength={120} />
            </Field>
          </div>
        </div>
        <Field label="Address">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" maxLength={300} />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" maxLength={40} />
        </Field>
      </div>
    </FormDialog>
  );
}

function EditBranchDialog({ branch, onOpenChange, onSaved }: {
  branch: BranchRow | null; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (branch) { setName(branch.name); setAddress(branch.address ?? ''); setPhone(branch.phone ?? ''); }
  }, [branch]);

  const submit = async () => {
    if (!branch || busy) return;
    setBusy(true);
    try {
      await apiPatch(`/api/branches/${branch.id}`, { name, address: address || null, phone: phone || null });
      toast({ title: 'Branch updated', description: name });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not update branch', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!branch} onOpenChange={onOpenChange}
      title={branch ? `Edit ${branch.code}` : ''}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </div>
      }
    >
      {branch && (
        <div className="space-y-4">
          <Field label="Branch name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Address">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
          </Field>
        </div>
      )}
    </FormDialog>
  );
}
