'use client';
// Repent Enterprise — wholesale price lists & quantity breaks: list, create,
// detail rule editor and live price preview via the server-side resolver.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, Money, MoneyInput, FormDialog, Field, Badge2, SearchInput, EmptyState, formatDate,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Plus, Tags, Trash2, Sparkles, Users } from 'lucide-react';

// ---------- types ----------

type PriceListRow = {
  id: string; name: string; type: string; isDefault: boolean; description: string | null;
  isActive: boolean; ruleCount: number; customerCount: number; createdAt: string;
};

type PriceRuleRow = {
  id: string; productId: string; productName: string; sku: string; unit: string | null;
  minQty: number; unitPrice: number; productWholesalePrice: number | null; productRetailPrice: number;
};

type PriceListDetail = {
  id: string; name: string; type: string; isDefault: boolean; description: string | null;
  isActive: boolean; customerCount: number; createdAt: string; rules: PriceRuleRow[];
  customers: { id: string; code: string; name: string }[];
};

type ProductOption = { id: string; name: string; sku: string; wholesalePrice: number | null; retailPrice: number; unit: string | null; stockTotal: number; isActive?: boolean };

type PreviewResult = {
  productName: string; sku: string; qty: number; unitPrice: number; lineTotal: number;
  matchedRule: { minQty: number; unitPrice: number } | null; source: string;
};

export default function PriceListsModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'wholesale.prices.manage');

  const [lists, setLists] = useState<PriceListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const loadLists = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<{ items: PriceListRow[] }>('/api/wholesale/price-lists');
      setLists(data.items);
      setSelectedId((prev) => (prev && data.items.some((l) => l.id === prev) ? prev : data.items[0]?.id ?? null));
    } catch (err) {
      toast({ title: 'Could not load price lists', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void loadLists(); }, [loadLists]);

  // ---- create dialog ----
  const [createOpen, setCreateOpen] = useState(false);
  const [fName, setFName] = useState('');
  const [fDesc, setFDesc] = useState('');
  const [fDefault, setFDefault] = useState(false);
  const [saving, setSaving] = useState(false);

  const submitCreate = async () => {
    if (fName.trim().length < 1) {
      toast({ title: 'Name required', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const res = await apiPost<{ id: string }>('/api/wholesale/price-lists', {
        name: fName.trim(),
        description: fDesc.trim() || null,
        isDefault: fDefault,
      });
      toast({ title: 'Price list created', description: `${fName.trim()} is ready for quantity-break rules.` });
      setCreateOpen(false);
      setFName(''); setFDesc(''); setFDefault(false);
      await loadLists();
      setSelectedId(res.id);
    } catch (err) {
      toast({ title: 'Could not create price list', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Price Lists & Breaks"
        description="Wholesale pricing tiers — quantity breaks resolve automatically on every order line."
        actions={canManage && (
          <Button onClick={() => setCreateOpen(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> New Price List
          </Button>
        )}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 items-start">
        {/* ---- lists column ---- */}
        <div className="space-y-2">
          {loading ? (
            <p className="text-sm text-muted-foreground py-6 text-center border border-dashed rounded-lg">Loading…</p>
          ) : lists.length === 0 ? (
            <EmptyState title="No price lists yet" description="Create your first wholesale pricing tier." />
          ) : (
            lists.map((l) => (
              <button
                key={l.id}
                onClick={() => setSelectedId(l.id)}
                aria-pressed={selectedId === l.id}
                className={`w-full text-left border rounded-lg p-3 transition-colors ${selectedId === l.id ? 'border-emerald-600 bg-emerald-50/60' : 'bg-card hover:bg-muted/50'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium truncate">{l.name}</span>
                  {l.isDefault && <Badge2 tone="green">default</Badge2>}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {l.ruleCount} rule{l.ruleCount === 1 ? '' : 's'} · {l.customerCount} customer{l.customerCount === 1 ? '' : 's'}
                </p>
                {l.description && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{l.description}</p>}
              </button>
            ))
          )}
        </div>

        {/* ---- detail column ---- */}
        {selectedId ? (
          <PriceListEditor key={selectedId} listId={selectedId} onChanged={loadLists} />
        ) : (
          <EmptyState title="Select a price list" description="Choose a list to manage its quantity-break rules." />
        )}
      </div>

      {/* ---- create dialog ---- */}
      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New price list"
        description="A wholesale pricing tier with quantity-break rules."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submitCreate} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {saving ? 'Creating…' : 'Create'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Name" required>
            <Input value={fName} onChange={(e) => setFName(e.target.value)} placeholder="e.g. Kasoa Traders Tier" autoFocus />
          </Field>
          <Field label="Description">
            <Textarea rows={2} value={fDesc} onChange={(e) => setFDesc(e.target.value)} placeholder="Who this tier is for…" />
          </Field>
          <div className="flex items-center gap-2">
            <Switch id="pl-default" checked={fDefault} onCheckedChange={setFDefault} />
            <label htmlFor="pl-default" className="text-sm">Set as default wholesale list</label>
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

// ---------- detail editor ----------

function PriceListEditor({ listId, onChanged }: { listId: string; onChanged: () => void | Promise<void> }) {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'wholesale.prices.manage');

  const [detail, setDetail] = useState<PriceListDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDetail(await apiGet<PriceListDetail>(`/api/wholesale/price-lists/${listId}`));
    } catch (err) {
      toast({ title: 'Could not load price list', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [listId, toast]);

  useEffect(() => { void load(); }, [load]);

  const patchList = async (payload: Record<string, unknown>, successTitle: string) => {
    try {
      const res = await apiPatch<{ result: unknown; priceList: PriceListDetail }>(`/api/wholesale/price-lists/${listId}`, payload);
      setDetail(res.priceList);
      toast({ title: successTitle });
      void onChanged();
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  // ---- add rule ----
  const [ruleProduct, setRuleProduct] = useState<ProductOption | null>(null);
  const [ruleMinQty, setRuleMinQty] = useState(10);
  const [rulePrice, setRulePrice] = useState(0);
  const [adding, setAdding] = useState(false);

  const submitAddRule = async () => {
    if (!ruleProduct) {
      toast({ title: 'Pick a product', description: 'Search and select a product for the rule.', variant: 'destructive' });
      return;
    }
    if (ruleMinQty < 1) {
      toast({ title: 'Minimum quantity must be at least 1', variant: 'destructive' });
      return;
    }
    if (rulePrice <= 0) {
      toast({ title: 'Unit price required', description: 'Enter the wholesale price per unit for this break.', variant: 'destructive' });
      return;
    }
    setAdding(true);
    try {
      await patchList({ action: 'add_rule', productId: ruleProduct.id, minQty: ruleMinQty, unitPrice: rulePrice }, `Rule added for ${ruleProduct.name}`);
      setRuleProduct(null);
      setRuleMinQty(10);
      setRulePrice(0);
    } finally {
      setAdding(false);
    }
  };

  if (loading && !detail) {
    return <p className="text-sm text-muted-foreground py-6 text-center border border-dashed rounded-lg">Loading rules…</p>;
  }
  if (!detail) return <EmptyState title="Price list unavailable" />;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold flex items-center gap-1.5"><Tags className="h-4 w-4" /> {detail.name}</h2>
              <p className="text-sm text-muted-foreground mt-0.5">{detail.description ?? 'No description.'}</p>
              <p className="text-xs text-muted-foreground mt-1">
                Created {formatDate(detail.createdAt ?? '', false)} · {detail.customerCount} customer{detail.customerCount === 1 ? '' : 's'} assigned (assign in the customer editor)
              </p>
            </div>
            <div className="flex items-center gap-2">
              {detail.isDefault && <Badge2 tone="green">default</Badge2>}
              {!detail.isDefault && canManage && (
                <Button variant="outline" size="sm" onClick={() => void patchList({ isDefault: true }, 'Set as default')}>Make default</Button>
              )}
            </div>
          </div>
          {detail.customers.length > 0 && (
            <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1 flex-wrap">
              <Users className="h-3.5 w-3.5" />
              {detail.customers.slice(0, 6).map((c) => c.name).join(', ')}
              {detail.customers.length > 6 ? ` +${detail.customers.length - 6} more` : ''}
            </p>
          )}
        </CardContent>
      </Card>

      {/* ---- rules table ---- */}
      <div className="border rounded-lg overflow-auto max-h-[46vh]">
        <table className="w-full text-sm">
          <thead className="thead-brand sticky top-0">
            <tr>
              <th className="text-left font-medium px-3 py-2.5">Product</th>
              <th className="text-right font-medium px-3 py-2.5">Min qty</th>
              <th className="text-right font-medium px-3 py-2.5">Unit price</th>
              <th className="text-right font-medium px-3 py-2.5 hidden md:table-cell">vs list price</th>
              {canManage && <th className="px-3 py-2.5 w-10" aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {detail.rules.length === 0 ? (
              <tr><td colSpan={canManage ? 5 : 4} className="px-3 py-8 text-center text-muted-foreground">No rules yet — add a quantity break below.</td></tr>
            ) : (
              detail.rules.map((r) => {
                const base = r.productWholesalePrice ?? r.productRetailPrice;
                const delta = base > 0 ? Math.round(((r.unitPrice - base) / base) * 100) : 0;
                return (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-2.5">
                      <p className="font-medium">{r.productName}</p>
                      <p className="text-xs text-muted-foreground">{r.sku}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">≥ {r.minQty}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium"><Money minor={r.unitPrice} /></td>
                    <td className="px-3 py-2.5 text-right hidden md:table-cell">
                      <Badge2 tone={delta < 0 ? 'green' : delta > 0 ? 'amber' : 'slate'}>
                        {delta > 0 ? '+' : ''}{delta}%
                      </Badge2>
                    </td>
                    {canManage && (
                      <td className="px-3 py-2.5 text-right">
                        <Button
                          variant="ghost" size="icon" aria-label={`Remove rule for ${r.productName}`}
                          className="text-rose-600 hover:bg-rose-50"
                          onClick={() => void patchList({ action: 'remove_rule', ruleId: r.id }, `Rule removed for ${r.productName}`)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ---- add rule ---- */}
      {canManage && (
        <div className="border rounded-lg p-3 space-y-2">
          <h3 className="text-sm font-semibold flex items-center gap-1.5"><Plus className="h-4 w-4" /> Add quantity break</h3>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[220px]">
              <label className="text-[11px] text-muted-foreground">Product</label>
              <RuleProductSearch selected={ruleProduct} onPick={setRuleProduct} />
            </div>
            <div className="w-24">
              <label className="text-[11px] text-muted-foreground">Min qty</label>
              <Input type="number" min={1} value={ruleMinQty} onChange={(e) => setRuleMinQty(Math.max(1, parseInt(e.target.value, 10) || 1))} />
            </div>
            <div className="w-32">
              <label className="text-[11px] text-muted-foreground">Unit price</label>
              <MoneyInput value={rulePrice} onChange={setRulePrice} />
            </div>
            <Button onClick={submitAddRule} disabled={adding} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {adding ? 'Adding…' : 'Add rule'}
            </Button>
          </div>
          {ruleProduct && (
            <p className="text-xs text-muted-foreground">
              {ruleProduct.name} list wholesale price: <Money minor={ruleProduct.wholesalePrice ?? ruleProduct.retailPrice} /> — set a break price for orders of {ruleMinQty}+ units.
            </p>
          )}
        </div>
      )}

      {/* ---- live preview ---- */}
      <PricePreview listId={listId} />
    </div>
  );
}

// ---------- product search for rules ----------

function RuleProductSearch({ selected, onPick }: { selected: ProductOption | null; onPick: (p: ProductOption | null) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<ProductOption[]>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (q.trim().length < 2) {
        setResults([]);
        setOpen(false);
        return;
      }
      try {
        const data = await apiGet<{ items: ProductOption[] }>(`/api/products?pageSize=8&q=${encodeURIComponent(q.trim())}`);
        setResults(data.items.filter((p) => p.isActive));
        setOpen(true);
      } catch (err) {
        toast({ title: 'Product search failed', description: errorMessage(err), variant: 'destructive' });
      }
    }, 350);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q]);

  if (selected) {
    return (
      <div className="flex items-center justify-between border rounded-md px-3 py-2 bg-muted/20">
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{selected.name}</p>
          <p className="text-xs text-muted-foreground">{selected.sku}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onPick(null)} aria-label="Clear product">
          change
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <SearchInput value={q} onChange={(v) => setQ(v)} placeholder="Search products…" />
      {open && results.length > 0 && (
        <div className="absolute z-30 mt-1 w-full bg-popover border rounded-lg shadow-lg max-h-60 overflow-y-auto">
          {results.map((p) => (
            <button
              key={p.id}
              className="w-full text-left px-3 py-2 hover:bg-muted/60 text-sm"
              onClick={() => {
                onPick(p);
                setQ('');
                setResults([]);
                setOpen(false);
              }}
            >
              <p className="font-medium truncate">{p.name}</p>
              <p className="text-xs text-muted-foreground">{p.sku} · wholesale <Money minor={p.wholesalePrice ?? p.retailPrice} /></p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- live price preview ----------

function PricePreview({ listId }: { listId: string }) {
  const [product, setProduct] = useState<ProductOption | null>(null);
  const [qty, setQty] = useState(12);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (!product || qty < 1) {
        setResult(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        setResult(await apiGet<PreviewResult>(`/api/wholesale/price-lists/${listId}/preview?productId=${product.id}&qty=${qty}`));
      } catch {
        setResult(null);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [listId, product, qty]);

  return (
    <div className="border rounded-lg p-3">
      <h3 className="text-sm font-semibold flex items-center gap-1.5 mb-2"><Sparkles className="h-4 w-4" /> Live price preview</h3>
      <p className="text-xs text-muted-foreground mb-2">Check exactly what a customer would pay — resolved by the same server logic used on orders.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[220px]">
          <RuleProductSearch selected={product} onPick={setProduct} />
        </div>
        <div className="w-24">
          <label className="text-[11px] text-muted-foreground">Qty</label>
          <Input type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, parseInt(e.target.value, 10) || 1))} />
        </div>
      </div>
      {loading && <p className="text-sm text-muted-foreground mt-2">Resolving…</p>}
      {!loading && result && (
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
          <div><p className="text-xs text-muted-foreground">Unit price</p><p className="font-semibold"><Money minor={result.unitPrice} /></p></div>
          <div><p className="text-xs text-muted-foreground">Line total</p><p className="font-semibold"><Money minor={result.lineTotal} /></p></div>
          <div><p className="text-xs text-muted-foreground">Matched rule</p><p className="font-medium">{result.matchedRule ? `≥ ${result.matchedRule.minQty} @ ${formatMoneyMinor(result.matchedRule.unitPrice)}` : 'none'}</p></div>
          <div><p className="text-xs text-muted-foreground">Source</p><p className="font-medium">{result.source === 'RULE' ? 'price rule' : result.source === 'PRODUCT_WHOLESALE' ? 'product wholesale price' : 'product retail price'}</p></div>
        </div>
      )}
    </div>
  );
}

function formatMoneyMinor(minor: number): string {
  return `GH₵ ${(minor / 100).toFixed(2)}`;
}
