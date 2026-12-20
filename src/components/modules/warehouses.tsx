'use client';
// Repent Enterprise — Warehouses & stock locations management.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, FormDialog, Field, Badge2, SearchInput, EmptyState, Loading, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { STOCK_LOCATION_TYPES, WAREHOUSE_TYPES } from '@/lib/types';
import { Warehouse, MapPin, Plus, Pencil, ChevronRight, Building2 } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type WhLocation = { id: string; code: string; name: string; type: string; isActive: boolean };

type WarehouseRow = {
  id: string; code: string; name: string; type: string;
  address: string | null; contactPerson: string | null; phone: string | null;
  isActive: boolean; branchId: string | null; branchName: string | null;
  locationCount: number; activeLocationCount: number; locations: WhLocation[];
};

type LocationRow = {
  id: string; code: string; name: string; type: string; isActive: boolean;
  branchId: string | null; branchName: string | null;
  warehouseId: string | null; warehouseName: string | null;
  storefrontId: string | null; storefrontName: string | null;
};

type BranchOpt = { id: string; code: string; name: string };
type ShopOpt = { id: string; name: string; code: string; branchId: string };

const LOCATION_TYPE_LABELS: Record<string, string> = {
  SALES_FLOOR: 'Sales floor',
  STORAGE: 'Storage',
  RECEIVING: 'Receiving',
  QUARANTINE: 'Quarantine',
  PICKING: 'Picking',
  PACKING: 'Packing',
  DISPATCH: 'Dispatch',
  STAGING: 'Staging',
};

function typeLabel(t: string): string {
  return LOCATION_TYPE_LABELS[t] ?? t.replaceAll('_', ' ').toLowerCase();
}

// ---------- module ----------

export default function WarehousesModule() {
  return (
    <div>
      <PageHeader
        title="Warehouses & Locations"
        description="Manage warehouses, their storage zones and branch sales locations."
      />
      <Tabs defaultValue="warehouses">
        <TabsList className="mb-3">
          <TabsTrigger value="warehouses"><Warehouse className="h-4 w-4 mr-1.5" />Warehouses</TabsTrigger>
          <TabsTrigger value="locations"><MapPin className="h-4 w-4 mr-1.5" />All locations</TabsTrigger>
        </TabsList>
        <TabsContent value="warehouses"><WarehousesTab /></TabsContent>
        <TabsContent value="locations"><LocationsTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// =====================================================================
// Tab 1: warehouses with expandable locations
// =====================================================================

function WarehousesTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'warehouses.manage');

  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [whDialog, setWhDialog] = useState<null | { mode: 'create' } | { mode: 'edit'; warehouse: WarehouseRow }>(null);
  const [locDialog, setLocDialog] = useState<null | { mode: 'create'; warehouseId?: string } | { mode: 'edit'; location: LocationRow }>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: WarehouseRow[] }>('/api/warehouses');
      setWarehouses(d.items ?? []);
    } catch (err) {
      toast({ title: 'Could not load warehouses', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return warehouses;
    return warehouses.filter((w) =>
      w.code.toLowerCase().includes(needle) ||
      w.name.toLowerCase().includes(needle) ||
      (w.branchName ?? '').toLowerCase().includes(needle));
  }, [warehouses, q]);

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={q} onChange={setQ} placeholder="Search warehouses…" />
        </div>
        {canManage && (
          <Button onClick={() => setWhDialog({ mode: 'create' })} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> Add warehouse
          </Button>
        )}
      </div>

      {loading ? (
        <Loading rows={3} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No warehouses found"
          description={q ? 'Try clearing the search.' : 'Add your first warehouse to start managing stock locations.'}
          action={canManage && !q ? <Button variant="outline" onClick={() => setWhDialog({ mode: 'create' })}><Plus className="h-4 w-4 mr-1" /> Add warehouse</Button> : undefined}
        />
      ) : (
        <div className="border rounded-lg overflow-auto max-h-[70vh]" style={{ scrollbarWidth: 'thin' }}>
          <table className="w-full text-sm">
            <thead className="thead-brand sticky top-0 z-10">
              <tr>
                <th className="w-10" aria-label="Expand" />
                {['Code', 'Warehouse', 'Type', 'Branch', 'Locations', 'Status', ''].map((h, i) => (
                  <th key={i} className={`text-left font-medium px-3 py-2.5 whitespace-nowrap ${i >= 4 ? 'text-right' : ''} ${i === 3 ? 'hidden md:table-cell' : ''}`}>{h}</th>
                ))}
                {canManage && <th />}
              </tr>
            </thead>
            <tbody>
              {filtered.map((w) => (
                <React.Fragment key={w.id}>
                  <tr
                    className="border-t hover:bg-muted/40 cursor-pointer"
                    onClick={() => setExpandedId(expandedId === w.id ? null : w.id)}
                  >
                    <td className="px-2 py-2.5">
                      <ChevronRight className={`h-4 w-4 text-muted-foreground transition-transform ${expandedId === w.id ? 'rotate-90' : ''}`} />
                    </td>
                    <td className="px-3 py-2.5 font-medium">{w.code}</td>
                    <td className="px-3 py-2.5 min-w-0">
                      <p className="truncate font-medium">{w.name}</p>
                      {w.address && <p className="text-xs text-muted-foreground truncate hidden sm:block">{w.address}</p>}
                    </td>
                    <td className="px-3 py-2.5"><Badge2 tone={w.type === 'CENTRAL' ? 'sky' : 'slate'}>{w.type === 'CENTRAL' ? 'Central' : 'Branch'}</Badge2></td>
                    <td className="px-3 py-2.5 text-muted-foreground hidden md:table-cell">{w.branchName ?? '—'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {w.activeLocationCount}{w.locationCount !== w.activeLocationCount ? <span className="text-muted-foreground"> / {w.locationCount}</span> : ''}
                    </td>
                    <td className="px-3 py-2.5 text-right"><Badge2 tone={w.isActive ? 'green' : 'slate'}>{w.isActive ? 'Active' : 'Inactive'}</Badge2></td>
                    {canManage && (
                      <td className="px-2 py-2.5 text-right">
                        <Button variant="ghost" size="icon" aria-label={`Edit ${w.name}`} onClick={(e) => { e.stopPropagation(); setWhDialog({ mode: 'edit', warehouse: w }); }}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </td>
                    )}
                  </tr>
                  {expandedId === w.id && (
                    <tr className="bg-muted/30 border-t">
                      <td colSpan={canManage ? 9 : 8} className="px-4 sm:px-8 py-3">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <h4 className="text-sm font-semibold flex items-center gap-1.5"><MapPin className="h-4 w-4 text-muted-foreground" /> Locations in {w.name}</h4>
                          {canManage && (
                            <Button variant="outline" size="sm" onClick={() => setLocDialog({ mode: 'create', warehouseId: w.id })}>
                              <Plus className="h-4 w-4 mr-1" /> Add location
                            </Button>
                          )}
                        </div>
                        {w.locations.length === 0 ? (
                          <p className="text-sm text-muted-foreground py-2">No locations yet in this warehouse.</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {w.locations.map((l) => (
                              <div key={l.id} className="flex items-center justify-between gap-2 border rounded-md px-3 py-2 bg-card">
                                <div className="min-w-0">
                                  <p className="text-sm font-medium truncate">
                                    <span className="text-muted-foreground">{l.code}</span> · {l.name}
                                  </p>
                                  <p className="text-xs text-muted-foreground">{typeLabel(l.type)}{!l.isActive && ' · inactive'}</p>
                                </div>
                                {canManage && (
                                  <Button
                                    variant="ghost" size="icon" aria-label={`Edit location ${l.name}`}
                                    onClick={() => setLocDialog({
                                      mode: 'edit',
                                      location: {
                                        id: l.id, code: l.code, name: l.name, type: l.type, isActive: l.isActive,
                                        branchId: null, branchName: null, warehouseId: w.id, warehouseName: w.name,
                                      },
                                    })}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <WarehouseDialog
        dialog={whDialog}
        onClose={() => setWhDialog(null)}
        onSaved={() => { void load(); }}
      />
      <LocationDialog
        dialog={locDialog}
        onClose={() => setLocDialog(null)}
        onSaved={() => { void load(); }}
      />
    </div>
  );
}

// =====================================================================
// Tab 2: all locations (branch + warehouse owned)
// =====================================================================

function LocationsTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'warehouses.manage');

  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [ownerFilter, setOwnerFilter] = useState('all'); // all | branch | warehouse

  const [locDialog, setLocDialog] = useState<null | { mode: 'create'; warehouseId?: string } | { mode: 'edit'; location: LocationRow }>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: LocationRow[] }>(`/api/warehouses/locations${qs({ includeInactive: 'true' })}`);
      setLocations(d.items ?? []);
    } catch (err) {
      toast({ title: 'Could not load locations', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return locations.filter((l) => {
      if (needle && !(`${l.code} ${l.name}`.toLowerCase().includes(needle))) return false;
      if (typeFilter !== 'all' && l.type !== typeFilter) return false;
      if (ownerFilter === 'branch' && !l.branchId) return false;
      if (ownerFilter === 'warehouse' && !l.warehouseId) return false;
      return true;
    });
  }, [locations, q, typeFilter, ownerFilter]);

  const columns: Column<LocationRow>[] = [
    { key: 'code', header: 'Code', render: (r) => <span className="font-medium">{r.code}</span> },
    { key: 'name', header: 'Location', render: (r) => <span className="truncate block max-w-[200px]">{r.name}</span> },
    { key: 'type', header: 'Type', render: (r) => <Badge2 tone="slate">{typeLabel(r.type)}</Badge2> },
    {
      key: 'owner', header: 'Belongs to',
      render: (r) => r.warehouseName ? (
        <span className="flex items-center gap-1.5 text-muted-foreground"><Warehouse className="h-3.5 w-3.5" />{r.warehouseName}</span>
      ) : r.branchName ? (
        <span className="flex items-center gap-1.5 text-muted-foreground flex-wrap">
          <Building2 className="h-3.5 w-3.5" />{r.branchName}
          {r.storefrontName && <Badge2 tone="navy">{r.storefrontName}</Badge2>}
        </span>
      ) : '—',
    },
    { key: 'status', header: 'Status', render: (r) => <Badge2 tone={r.isActive ? 'green' : 'slate'}>{r.isActive ? 'Active' : 'Inactive'}</Badge2> },
    ...(canManage ? [{
      key: 'actions', header: '', className: 'w-12 text-right',
      render: (r: LocationRow) => (
        <Button variant="ghost" size="icon" aria-label={`Edit ${r.name}`} onClick={() => setLocDialog({ mode: 'edit', location: r })}>
          <Pencil className="h-4 w-4" />
        </Button>
      ),
    }] : []),
  ];

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={q} onChange={setQ} placeholder="Search locations…" />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-full sm:w-[170px] bg-background" aria-label="Filter by type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {STOCK_LOCATION_TYPES.map((t) => <SelectItem key={t} value={t}>{typeLabel(t)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={ownerFilter} onValueChange={setOwnerFilter}>
          <SelectTrigger className="w-full sm:w-[170px] bg-background" aria-label="Filter by owner"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All owners</SelectItem>
            <SelectItem value="warehouse">Warehouses</SelectItem>
            <SelectItem value="branch">Branches</SelectItem>
          </SelectContent>
        </Select>
        {canManage && (
          <Button onClick={() => setLocDialog({ mode: 'create' })} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> Add location
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={filtered}
        loading={loading}
        empty={<EmptyState title="No locations found" description="Adjust the filters, or add a new stock location." />}
      />

      <LocationDialog
        dialog={locDialog}
        onClose={() => setLocDialog(null)}
        onSaved={() => { void load(); }}
      />
    </div>
  );
}

// =====================================================================
// Warehouse add/edit dialog
// =====================================================================

function WarehouseDialog({ dialog, onClose, onSaved }: {
  dialog: null | { mode: 'create' } | { mode: 'edit'; warehouse: WarehouseRow };
  onClose: () => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const open = !!dialog;
  const editing = dialog?.mode === 'edit' ? dialog.warehouse : null;

  const [branches, setBranches] = useState<BranchOpt[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('CENTRAL');
  const [branchId, setBranchId] = useState('none');
  const [address, setAddress] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCode(editing?.code ?? '');
    setName(editing?.name ?? '');
    setType(editing?.type ?? 'CENTRAL');
    setBranchId(editing?.branchId ?? 'none');
    setAddress(editing?.address ?? '');
    setContactPerson(editing?.contactPerson ?? '');
    setPhone(editing?.phone ?? '');
    setIsActive(editing?.isActive ?? true);
    apiGet<{ items: BranchOpt[] }>('/api/branches')
      .then((d) => setBranches(d.items ?? []))
      .catch(() => setBranches([]));
  }, [open, editing]);

  const submit = async () => {
    if (!code.trim() || !name.trim()) {
      toast({ title: 'Code and name required', description: 'Give the warehouse a unique code and a name.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        code: code.trim(),
        name: name.trim(),
        type,
        branchId: branchId !== 'none' ? branchId : null,
        address: address.trim() || null,
        contactPerson: contactPerson.trim() || null,
        phone: phone.trim() || null,
      };
      if (editing) payload.isActive = isActive;
      const res = editing
        ? await apiPatch<{ code: string }>(`/api/warehouses/${editing.id}`, payload)
        : await apiPost<{ code: string }>('/api/warehouses', payload);
      toast({ title: editing ? `Warehouse ${res.code} updated` : `Warehouse ${res.code} created`, description: editing ? 'Changes saved.' : 'You can now add storage locations to it.' });
      onClose();
      onSaved();
    } catch (err) {
      toast({ title: 'Could not save warehouse', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!o && !saving) onClose(); }}
      title={editing ? `Edit warehouse ${editing.code}` : 'Add warehouse'}
      description={editing ? 'Warehouses holding stock cannot be deactivated — move or write off the stock first.' : 'A warehouse groups storage, picking, packing and dispatch locations.'}
      footer={
        <div className="flex gap-2 justify-end w-full">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create warehouse'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Code" required hint="Short unique code, e.g. CW-02.">
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="CW-02" />
          </Field>
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kasoa Depot" />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Type">
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                {WAREHOUSE_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t === 'CENTRAL' ? 'Central warehouse' : 'Branch warehouse'}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Linked branch" hint="Optional — a warehouse may serve one branch.">
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not linked</SelectItem>
                {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Field label="Address">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Contact person">
            <Input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Optional" />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" inputMode="tel" />
          </Field>
        </div>
        {editing && (
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Active</p>
              <p className="text-xs text-muted-foreground">Inactive warehouses are hidden from transfers and receiving.</p>
            </div>
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Warehouse active" />
          </div>
        )}
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Location add/edit dialog
// =====================================================================

function LocationDialog({ dialog, onClose, onSaved }: {
  dialog: null | { mode: 'create'; warehouseId?: string } | { mode: 'edit'; location: LocationRow };
  onClose: () => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const open = !!dialog;
  const editing = dialog?.mode === 'edit' ? dialog.location : null;

  const [branches, setBranches] = useState<BranchOpt[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [shops, setShops] = useState<ShopOpt[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('STORAGE');
  const [owner, setOwner] = useState<string>(''); // 'w:<id>' | 'b:<id>'
  const [shopOwner, setShopOwner] = useState<string>(''); // '' = branch-shared
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCode(editing?.code ?? '');
    setName(editing?.name ?? '');
    setType(editing?.type ?? 'STORAGE');
    setIsActive(editing?.isActive ?? true);
    setShopOwner(editing?.storefrontId ?? '');
    if (editing) {
      setOwner(editing.warehouseId ? `w:${editing.warehouseId}` : editing.branchId ? `b:${editing.branchId}` : '');
    } else if (dialog?.mode === 'create' && dialog.warehouseId) {
      setOwner(`w:${dialog.warehouseId}`);
    } else {
      setOwner('');
    }
    Promise.all([
      apiGet<{ items: BranchOpt[] }>('/api/branches').catch(() => ({ items: [] as BranchOpt[] })),
      apiGet<{ items: WarehouseRow[] }>('/api/warehouses').catch(() => ({ items: [] as WarehouseRow[] })),
      apiGet<{ items: ShopOpt[] }>('/api/storefronts').catch(() => ({ items: [] as ShopOpt[] })),
    ]).then(([b, w, s]) => {
      setBranches(b.items ?? []);
      setWarehouses((w.items ?? []).filter((x) => x.isActive));
      setShops((s.items ?? []).filter((x) => x.isActive));
    });
  }, [open, editing, dialog]);

  // Shop options follow the chosen branch; warehouses own no shops.
  const ownerKind = owner.split(':')[0];
  const ownerBranchId = ownerKind === 'b' ? owner.split(':')[1] : '';
  const branchShops = shops.filter((s) => s.branchId === ownerBranchId);
  useEffect(() => {
    if (ownerKind !== 'b' || (shopOwner && !branchShops.some((s) => s.id === shopOwner))) setShopOwner('');
  }, [owner, branchShops.length]);

  const submit = async () => {
    if (!editing && !code.trim()) {
      toast({ title: 'Code required', description: 'Give the location a unique code.', variant: 'destructive' });
      return;
    }
    if (!name.trim()) {
      toast({ title: 'Name required', description: 'Give the location a descriptive name.', variant: 'destructive' });
      return;
    }
    if (!owner) {
      toast({ title: 'Owner required', description: 'A location must belong to a branch or a warehouse.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const [kind, id] = owner.split(':');
      if (editing) {
        await apiPatch(`/api/warehouses/locations/${editing.id}`, {
          name: name.trim(),
          type,
          isActive,
        });
        toast({ title: `Location ${editing.code} updated`, description: 'Changes saved.' });
      } else {
        await apiPost('/api/warehouses/locations', {
          code: code.trim(),
          name: name.trim(),
          type,
          branchId: kind === 'b' ? id : null,
          warehouseId: kind === 'w' ? id : null,
          // Shop ownership — this is how a shop gets its own floor/stock room so
          // goods can be stocked INTO the shop (transfers & goods receipts).
          storefrontId: kind === 'b' && shopOwner ? shopOwner : null,
        });
        toast({
          title: `Location ${code.trim()} created`,
          description: shopOwner && kind === 'b'
            ? `It belongs to ${shops.find((s) => s.id === shopOwner)?.name ?? 'the shop'} — stock it via transfers or goods receipts.`
            : 'It is ready to hold stock.',
        });
      }
      onClose();
      onSaved();
    } catch (err) {
      toast({ title: 'Could not save location', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!o && !saving) onClose(); }}
      title={editing ? `Edit location ${editing.code}` : 'Add stock location'}
      description={editing
        ? 'Locations holding stock cannot be deactivated — transfer or write off the stock first.'
        : 'Every location belongs to exactly one branch (e.g. a sales floor) or one warehouse (e.g. a storage aisle).'}
      footer={
        <div className="flex gap-2 justify-end w-full">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create location'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Code" required hint={editing ? 'Codes are fixed once created.' : 'Short unique code, e.g. CW-B1.'}>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="CW-B1" disabled={!!editing} />
          </Field>
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Aisle B — Rice & Grains" />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Type">
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STOCK_LOCATION_TYPES.map((t) => <SelectItem key={t} value={t}>{typeLabel(t)}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Belongs to" required hint={editing ? 'Ownership is fixed once created.' : 'Pick the branch or warehouse that owns this location.'}>
            <Select value={owner} onValueChange={setOwner} disabled={!!editing}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select owner" /></SelectTrigger>
              <SelectContent>
                {warehouses.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Warehouses</SelectLabel>
                    {warehouses.map((w) => <SelectItem key={`w:${w.id}`} value={`w:${w.id}`}>{w.name} ({w.code})</SelectItem>)}
                  </SelectGroup>
                )}
                {branches.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Branches</SelectLabel>
                    {branches.map((b) => <SelectItem key={`b:${b.id}`} value={`b:${b.id}`}>{b.name}</SelectItem>)}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
          </Field>
        </div>
        {!editing && ownerKind === 'b' && (
          <Field label="Shop (optional)" hint={branchShops.length === 0
            ? 'This branch has no shops yet — the location will be branch-shared (all shops can sell from it).'
            : 'Assign this location to one shop to stock goods INTO that shop — its cashiers sell from it first. Leave branch-shared for general floor stock.'}>
            <Select value={shopOwner || 'shared'} onValueChange={(v) => setShopOwner(v === 'shared' ? '' : v)}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Shop ownership" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="shared">Branch-shared — every shop can sell from it</SelectItem>
                {branchShops.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} ({s.code})</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        )}
        {editing && (
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Active</p>
              <p className="text-xs text-muted-foreground">Inactive locations are hidden from transfers, receiving and stocktakes.</p>
            </div>
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Location active" />
          </div>
        )}
      </div>
    </FormDialog>
  );
}
