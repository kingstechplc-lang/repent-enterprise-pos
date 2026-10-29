'use client';
// Repent Enterprise — customer loyalty: configuration, liability stats and
// member accounts with audited point adjustments.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, Badge2,
  SearchInput, PaginationBar, EmptyState, StatCard, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Heart, Coins, Scale, Users, Plus, Minus } from 'lucide-react';

type LoyaltyConfig = {
  enabled: boolean;
  earnPointsPerCedi: number;
  pointValueMinor: number;
  minRedeemPoints: number;
};

type LoyaltyTotals = { accounts: number; pointsOutstanding: number; liabilityValueMinor: number };

type AccountRow = {
  id: string; customerId: string; code: string; name: string; phone: string | null;
  customerType: string; isActive: boolean; pointsBalance: number; tier: 'Bronze' | 'Silver' | 'Gold';
};

export default function LoyaltyModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'loyalty.manage');

  const [config, setConfig] = useState<LoyaltyConfig | null>(null);
  const [totals, setTotals] = useState<LoyaltyTotals | null>(null);
  const [cfgLoading, setCfgLoading] = useState(true);
  const [savingCfg, setSavingCfg] = useState(false);

  // editable config draft
  const [draft, setDraft] = useState<LoyaltyConfig | null>(null);

  const loadHead = useCallback(async () => {
    setCfgLoading(true);
    try {
      const data = await apiGet<{ config: LoyaltyConfig; totals: LoyaltyTotals }>('/api/loyalty');
      setConfig(data.config);
      setTotals(data.totals);
      setDraft(data.config);
    } catch (err) {
      toast({ title: 'Could not load loyalty settings', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setCfgLoading(false);
    }
  }, []);

  useEffect(() => { loadHead(); }, [loadHead]);

  const saveConfig = async () => {
    if (!draft) return;
    setSavingCfg(true);
    try {
      const data = await apiPatch<{ config: LoyaltyConfig; totals: LoyaltyTotals }>('/api/loyalty', {
        enabled: draft.enabled,
        earnPointsPerCedi: Math.max(0, Math.round(Number(draft.earnPointsPerCedi) || 0)),
        pointValueMinor: Math.max(0, Math.round(Number(draft.pointValueMinor) || 0)),
        minRedeemPoints: Math.max(0, Math.round(Number(draft.minRedeemPoints) || 0)),
      });
      setConfig(data.config);
      setTotals(data.totals);
      setDraft(data.config);
      toast({ title: 'Loyalty settings saved', description: 'Configuration updated and audited.' });
    } catch (err) {
      toast({ title: 'Could not save settings', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSavingCfg(false);
    }
  };

  // ------------------------------ accounts ------------------------------
  const [search, setSearch] = useState('');
  const list = useList<AccountRow>('/api/loyalty/accounts', {});
  useEffect(() => {
    const t = setTimeout(() => { list.setQ(search.trim()); list.setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // ------------------------------ adjust dialog ------------------------------
  const [adjustRow, setAdjustRow] = useState<AccountRow | null>(null);
  const [adjPoints, setAdjPoints] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const openAdjust = (row: AccountRow) => { setAdjustRow(row); setAdjPoints(''); setAdjReason(''); };

  const submitAdjust = async () => {
    if (!adjustRow) return;
    const pts = parseInt(adjPoints, 10);
    if (!Number.isFinite(pts) || pts === 0) {
      toast({ title: 'Invalid points', description: 'Enter a non-zero amount — use a minus sign to deduct.', variant: 'destructive' });
      return;
    }
    if (adjReason.trim().length < 5) {
      toast({ title: 'Reason required', description: 'Record why this adjustment was made (minimum 5 characters).', variant: 'destructive' });
      return;
    }
    setAdjusting(true);
    try {
      const res = await apiPost<{ pointsBalance: number; journalPosted: boolean }>('/api/loyalty/accounts', {
        customerId: adjustRow.customerId,
        points: pts,
        reason: adjReason.trim(),
      });
      toast({
        title: 'Points adjusted',
        description: `${adjustRow.name} — new balance ${res.pointsBalance.toLocaleString('en-GH')} points.${res.journalPosted ? ' Journal posted against loyalty liability.' : ''}`,
      });
      setAdjustRow(null);
      loadHead();
      list.refresh();
    } catch (err) {
      toast({ title: 'Adjustment failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setAdjusting(false);
    }
  };

  const columns: Column<AccountRow>[] = [
    {
      key: 'customer', header: 'Customer',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium truncate">{r.name}</p>
          <p className="text-xs text-muted-foreground">{r.code}{r.phone ? ` · ${r.phone}` : ''}</p>
        </div>
      ),
    },
    { key: 'tier', header: 'Tier', render: (r) => <Badge2 tone={r.tier === 'Gold' ? 'amber' : r.tier === 'Silver' ? 'sky' : 'slate'}>{r.tier}</Badge2> },
    { key: 'balance', header: 'Points balance', className: 'text-right', render: (r) => <span className="tabular-nums font-semibold">{r.pointsBalance.toLocaleString('en-GH')}</span> },
    { key: 'value', header: 'Redemption value', className: 'text-right hidden sm:table-cell', render: (r) => <Money minor={r.pointsBalance * (config?.pointValueMinor ?? 0)} className="tabular-nums text-muted-foreground" /> },
    ...(canManage ? [{
      key: 'actions', header: '', className: 'text-right',
      render: (r: AccountRow) => (
        <Button
          variant="outline" size="sm" className="h-8"
          onClick={(e) => { e.stopPropagation(); openAdjust(r); }}
        >
          Adjust points
        </Button>
      ),
    } as Column<AccountRow>] : []),
  ];

  const previewBalance = adjustRow ? (adjustRow.pointsBalance + (parseInt(adjPoints, 10) || 0)) : 0;

  return (
    <div>
      <PageHeader
        title="Customer Loyalty"
        description="Points programme configuration, member tiers and manual adjustments."
      />

      {cfgLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-xl bg-muted/40 animate-pulse" />)}
        </div>
      ) : (
        <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <StatCard title="Members" value={totals?.accounts ?? 0} sub="enrolled loyalty accounts" icon={<Users className="h-5 w-5" />} tone="navy" />
          <StatCard title="Points outstanding" value={(totals?.pointsOutstanding ?? 0).toLocaleString('en-GH')} sub="unredeemed points" icon={<Coins className="h-5 w-5" />} tone="gold" />
          <StatCard title="Liability value" value={<Money minor={totals?.liabilityValueMinor ?? 0} />} sub="points × point value" icon={<Scale className="h-5 w-5" />} tone="rose" />
          <StatCard
            title="Programme"
            value={config?.enabled ? 'Enabled' : 'Disabled'}
            sub={config ? `${config.earnPointsPerCedi} pt / GH₵1 · min redeem ${config.minRedeemPoints}` : undefined}
            tone={config?.enabled ? 'green' : 'gold'}
            icon={<Heart className="h-5 w-5" />}
          />
        </div>
      )}

      {/* Config card */}
      {canManage && draft && (
        <Card className="mb-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Programme configuration</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="loyalty-enabled">Programme enabled</Label>
                <div className="flex items-center gap-2 h-9 rounded-lg border bg-card px-3">
                  <Switch id="loyalty-enabled" checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} aria-label="Enable loyalty programme" />
                  <span className="text-sm text-muted-foreground">{draft.enabled ? 'Earning & redeeming active' : 'Paused'}</span>
                </div>
              </div>
              <Field label="Earn rate (points per GH₵1)">
                <Input
                  inputMode="numeric" type="number" min={0} step={1}
                  value={draft.earnPointsPerCedi}
                  onChange={(e) => setDraft({ ...draft, earnPointsPerCedi: parseInt(e.target.value, 10) || 0 })}
                />
              </Field>
              <Field label="Point value (GH₵ per point)">
                <MoneyInput value={draft.pointValueMinor} onChange={(v) => setDraft({ ...draft, pointValueMinor: v })} />
              </Field>
              <Field label="Minimum redemption (points)">
                <Input
                  inputMode="numeric" type="number" min={0} step={1}
                  value={draft.minRedeemPoints}
                  onChange={(e) => setDraft({ ...draft, minRedeemPoints: parseInt(e.target.value, 10) || 0 })}
                />
              </Field>
            </div>
            <div className="flex justify-end mt-3">
              <Button onClick={saveConfig} disabled={savingCfg || !draft} className="bg-emerald-600 hover:bg-emerald-700">
                {savingCfg ? 'Saving…' : 'Save configuration'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Accounts */}
      <div className="mb-3 max-w-sm">
        <SearchInput value={search} onChange={setSearch} placeholder="Search members by name, phone or code…" />
      </div>
      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        empty={<EmptyState title="No loyalty members yet" description="Members appear here once they earn or are awarded points." />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      {/* Adjust dialog */}
      <FormDialog
        open={!!adjustRow}
        onOpenChange={(o) => { if (!adjusting && !o) setAdjustRow(null); }}
        title="Adjust loyalty points"
        description={adjustRow ? `${adjustRow.name} (${adjustRow.code}) — current balance ${adjustRow.pointsBalance.toLocaleString('en-GH')} points · ${adjustRow.tier} tier` : ''}
      >
        <div className="space-y-4">
          <Field label="Points (signed)" required hint="Positive to award, negative to deduct.">
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="icon" aria-label="Deduct 100" onClick={() => setAdjPoints(String((parseInt(adjPoints, 10) || 0) - 100))}><Minus className="h-4 w-4" /></Button>
              <Input
                inputMode="numeric" type="number" step={1}
                value={adjPoints}
                onChange={(e) => setAdjPoints(e.target.value)}
                placeholder="e.g. 100 or -50"
                className="text-center font-medium"
              />
              <Button type="button" variant="outline" size="icon" aria-label="Award 100" onClick={() => setAdjPoints(String((parseInt(adjPoints, 10) || 0) + 100))}><Plus className="h-4 w-4" /></Button>
            </div>
          </Field>
          <div className="rounded-lg border bg-muted/30 p-3 text-sm flex justify-between">
            <span className="text-muted-foreground">New balance (preview)</span>
            <span className={`font-semibold tabular-nums ${previewBalance < 0 ? 'text-rose-600' : ''}`}>{previewBalance.toLocaleString('en-GH')} points</span>
          </div>
          <Field label="Reason" required hint="Minimum 5 characters — stored with the transaction and audit trail.">
            <Textarea rows={3} value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Goodwill adjustment for a pricing complaint at the counter" />
          </Field>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setAdjustRow(null)} disabled={adjusting}>Cancel</Button>
          <Button onClick={submitAdjust} disabled={adjusting} className="bg-emerald-600 hover:bg-emerald-700">
            {adjusting ? 'Applying…' : 'Apply adjustment'}
          </Button>
        </div>
      </FormDialog>
    </div>
  );
}
