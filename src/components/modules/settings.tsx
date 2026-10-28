'use client';
// Repent Enterprise — organization settings: profile & receipt, tax categories
// (with Ghana VAT advisory warning), payment methods, loyalty, offline policy
// and wholesale controls. Each section saves independently and is audited.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, errorMessage } from '@/lib/api-client';
import { PageHeader, Loading, EmptyState, MoneyInput, Field } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Save, Building2, Percent, CreditCard, Heart, CloudOff, Boxes, AlertTriangle } from 'lucide-react';

type SettingsBundle = {
  org: {
    name: string; legalName: string | null; currency: string; currencySymbol: string;
    taxInclusive: boolean; receiptFooter: string | null; address: string | null;
    phone: string | null; email: string | null; timezone: string;
  };
  settings: Record<string, any>;
  paymentMethods: { id: string; name: string; type: string; isActive: boolean; requiresReference: boolean; requiresVerification: boolean }[];
  taxCategories: { id: string; name: string; rateBp: number; description: string | null; isDefault: boolean; isActive: boolean }[];
};

export default function SettingsModule() {
  const { toast } = useToast();
  const [data, setData] = useState<SettingsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setData(await apiGet<SettingsBundle>('/api/settings'));
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const patch = async (key: string, body: Record<string, unknown>, successMsg: string) => {
    if (saving) return;
    setSaving(key);
    try {
      await apiPatch('/api/settings', body);
      toast({ title: 'Settings saved', description: successMsg });
      await load();
    } catch (err) {
      toast({ title: 'Could not save', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  if (loading) return <Loading rows={10} />;
  if (loadError || !data) {
    return (
      <div>
        <PageHeader title="Settings" />
        <EmptyState title="Settings unavailable" description={loadError ?? 'Could not load settings.'}
          action={<Button onClick={() => void load()}>Try again</Button>} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Settings" description="Organization profile, tax, payments, loyalty and offline policy." />
      <div className="space-y-4">
        <OrganizationCard org={data.org} saving={saving === 'org'} onSave={(org) => patch('org', { org }, 'Organization profile updated.')} />
        <TaxCard taxes={data.taxCategories} saving={saving === 'tax'}
          onSaveTax={(t) => patch('tax', { taxCategory: t }, `Tax category "${t.id ? '' : ''}" updated.`)} onReload={load} />
        <PaymentsCard methods={data.paymentMethods} saving={!!saving}
          onSave={(m) => patch(`pm-${m.id}`, { paymentMethod: m }, "Payment method updated.")} />
        <LoyaltyCard config={data.settings.loyalty ?? {}} saving={saving === 'loyalty'}
          onSave={(value) => patch('loyalty', { setting: { key: 'loyalty', value } }, 'Loyalty configuration updated.')} />
        <OfflineCard config={data.settings.offline ?? {}} saving={saving === 'offline'}
          onSave={(value) => patch('offline', { setting: { key: 'offline', value } }, 'Offline policy updated.')} />
        <WholesaleCard config={data.settings.wholesale ?? {}} saving={saving === 'wholesale'}
          onSave={(value) => patch('wholesale', { setting: { key: 'wholesale', value } }, 'Wholesale settings updated.')} />
      </div>
    </div>
  );
}

// ---------------- Organization ----------------

function OrganizationCard({ org, saving, onSave }: {
  org: SettingsBundle['org']; saving: boolean; onSave: (org: Record<string, unknown>) => void;
}) {
  const [name, setName] = useState(org.name);
  const [taxInclusive, setTaxInclusive] = useState(org.taxInclusive);
  const [receiptFooter, setReceiptFooter] = useState(org.receiptFooter ?? '');
  const [address, setAddress] = useState(org.address ?? '');
  const [phone, setPhone] = useState(org.phone ?? '');
  const [email, setEmail] = useState(org.email ?? '');

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><Building2 className="h-4 w-4" />Organization</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Organization name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} className="bg-background" />
          </Field>
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-background" />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} className="bg-background" />
          </Field>
          <Field label="Address">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} className="bg-background" />
          </Field>
        </div>
        <Field label="Receipt footer" hint="Printed at the bottom of every receipt.">
          <Textarea rows={3} value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} maxLength={300} />
        </Field>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="tax-inclusive">Prices include tax</Label>
            <p className="text-xs text-muted-foreground">When on, shelf prices are tax-inclusive (Ghana standard).</p>
          </div>
          <Switch id="tax-inclusive" checked={taxInclusive} onCheckedChange={setTaxInclusive} />
        </div>
        <div className="flex justify-end">
          <Button disabled={saving} onClick={() => onSave({ name, taxInclusive, receiptFooter: receiptFooter || null, address: address || null, phone: phone || null, email: email || null })}>
            <Save className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save organization'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------- Tax categories ----------------

function TaxCard({ taxes, saving, onSaveTax, onReload }: {
  taxes: SettingsBundle['taxCategories'];
  saving: boolean;
  onSaveTax: (t: { id: string; rateBp?: number; isActive?: boolean; isDefault?: boolean }) => void;
  onReload: () => void;
}) {
  const [rates, setRates] = useState<Record<string, string>>(() => Object.fromEntries(taxes.map((t) => [t.id, String(t.rateBp / 100)])));
  const [prevTaxes, setPrevTaxes] = useState(taxes);
  if (prevTaxes !== taxes) {
    setPrevTaxes(taxes);
    setRates(Object.fromEntries(taxes.map((t) => [t.id, String(t.rateBp / 100)])));
  }

  const saveRate = (t: SettingsBundle['taxCategories'][number]) => {
    const pct = parseFloat(rates[t.id] || '0');
    const bp = Math.round((isNaN(pct) ? 0 : pct) * 100);
    onSaveTax({ id: t.id, rateBp: bp });
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2"><Percent className="h-4 w-4" />Tax Categories</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>Verify current Ghana VAT rates with your tax advisor before enabling. Rates are entered as percentages (e.g. 15 for 15%).</span>
        </div>
        <RadioGroup
          value={taxes.find((t) => t.isDefault)?.id ?? ''}
          onValueChange={(id) => onSaveTax({ id, isDefault: true })}
          className="gap-0"
        >
          {taxes.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center gap-2 sm:gap-3 py-2.5 border-b last:border-0">
              <RadioGroupItem value={t.id} id={`tax-${t.id}`} disabled={saving} aria-label={`Make ${t.name} the default`} />
              <div className="min-w-0 flex-1">
                <Label htmlFor={`tax-${t.id}`} className="text-sm font-medium cursor-pointer">{t.name}</Label>
                {t.description && <p className="text-xs text-muted-foreground">{t.description}</p>}
              </div>
              <div className="flex items-center gap-1">
                <Input
                  className="w-20 bg-background text-right" inputMode="decimal" aria-label={`Rate for ${t.name}`}
                  value={rates[t.id] ?? ''}
                  onChange={(e) => setRates((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  disabled={saving}
                />
                <span className="text-sm text-muted-foreground">%</span>
              </div>
              <Button variant="outline" size="sm" disabled={saving} onClick={() => saveRate(t)}>Set rate</Button>
              <div className="flex items-center gap-2">
                <Switch
                  checked={t.isActive} disabled={saving}
                  onCheckedChange={(isActive) => onSaveTax({ id: t.id, isActive })}
                  aria-label={`${t.isActive ? 'Deactivate' : 'Activate'} ${t.name}`}
                />
                <span className="text-xs text-muted-foreground w-12">{t.isActive ? 'Active' : 'Off'}</span>
              </div>
              {t.isDefault && <span className="text-xs font-medium text-emerald-700">default</span>}
            </div>
          ))}
        </RadioGroup>
        <p className="text-xs text-muted-foreground">Making a category the default moves the default flag off the previous one. New products start on the default category.</p>
        <Button variant="ghost" size="sm" onClick={onReload}>Refresh</Button>
      </CardContent>
    </Card>
  );
}

// ---------------- Payment methods ----------------

function PaymentsCard({ methods, saving, onSave }: {
  methods: SettingsBundle['paymentMethods']; saving: boolean;
  onSave: (m: { id: string; name?: string; isActive?: boolean; requiresReference?: boolean }) => void;
}) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><CreditCard className="h-4 w-4" />Payment Methods</CardTitle></CardHeader>
      <CardContent>
        <div className="divide-y">
          {methods.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{m.name} <span className="text-xs text-muted-foreground font-mono">{m.type}</span></p>
                {m.requiresVerification && <p className="text-xs text-amber-700">Payments land as pending verification until reconciled.</p>}
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor={`pm-active-${m.id}`} className="text-xs text-muted-foreground">Accept</Label>
                <Switch id={`pm-active-${m.id}`} checked={m.isActive} disabled={saving}
                  onCheckedChange={(isActive) => onSave({ id: m.id, isActive })} />
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor={`pm-ref-${m.id}`} className="text-xs text-muted-foreground">Requires reference</Label>
                <Switch id={`pm-ref-${m.id}`} checked={m.requiresReference} disabled={saving}
                  onCheckedChange={(requiresReference) => onSave({ id: m.id, requiresReference })} />
              </div>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground mt-2">“Requires reference” forces cashiers to enter a reference (e.g. cheque/MoMo transaction ID) at the POS.</p>
      </CardContent>
    </Card>
  );
}

// ---------------- Loyalty ----------------

function LoyaltyCard({ config, saving, onSave }: {
  config: Record<string, any>; saving: boolean;
  onSave: (value: Record<string, unknown>) => void;
}) {
  const [enabled, setEnabled] = useState(config.enabled === true);
  const [earn, setEarn] = useState(String(config.earnPointsPerCedi ?? 1));
  const [pointValue, setPointValue] = useState(config.pointValueMinor ?? 5);
  const [minRedeem, setMinRedeem] = useState(String(config.minRedeemPoints ?? 100));
  const [signupBonus, setSignupBonus] = useState(String(config.signupBonus ?? 0));

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><Heart className="h-4 w-4" />Loyalty Program</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="loyalty-enabled">Loyalty enabled</Label>
            <p className="text-xs text-muted-foreground">Customers earn points on purchases and redeem them at the POS.</p>
          </div>
          <Switch id="loyalty-enabled" checked={enabled} onCheckedChange={setEnabled} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Field label="Points per GH₵ 1" hint="Earn rate.">
            <Input inputMode="numeric" value={earn} onChange={(e) => setEarn(e.target.value)} className="bg-background" />
          </Field>
          <Field label="Point value" hint="What 1 point is worth.">
            <MoneyInput value={pointValue} onChange={setPointValue} />
          </Field>
          <Field label="Min redeem" hint="Minimum points per redemption.">
            <Input inputMode="numeric" value={minRedeem} onChange={(e) => setMinRedeem(e.target.value)} className="bg-background" />
          </Field>
          <Field label="Signup bonus" hint="Points granted at enrolment.">
            <Input inputMode="numeric" value={signupBonus} onChange={(e) => setSignupBonus(e.target.value)} className="bg-background" />
          </Field>
        </div>
        <div className="flex justify-end">
          <Button disabled={saving} onClick={() => onSave({
            enabled,
            earnPointsPerCedi: Math.max(0, parseInt(earn, 10) || 0),
            pointValueMinor: pointValue,
            minRedeemPoints: Math.max(0, parseInt(minRedeem, 10) || 0),
            signupBonus: Math.max(0, parseInt(signupBonus, 10) || 0),
          })}>
            <Save className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save loyalty settings'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------- Offline policy ----------------

function OfflineCard({ config, saving, onSave }: {
  config: Record<string, any>; saving: boolean;
  onSave: (value: Record<string, unknown>) => void;
}) {
  const [allowCash, setAllowCash] = useState(config.allowOfflineCashSales !== false);
  const [blockNonCash, setBlockNonCash] = useState(config.blockNonCashOffline !== false);
  const [maxValue, setMaxValue] = useState(config.maxOfflineSaleValueMinor ?? 500000);

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><CloudOff className="h-4 w-4" />Offline Policy</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="offline-cash">Allow offline cash sales</Label>
            <p className="text-xs text-muted-foreground">Cashiers can complete cash sales while disconnected; they sync automatically with retries.</p>
          </div>
          <Switch id="offline-cash" checked={allowCash} onCheckedChange={setAllowCash} />
        </div>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="offline-noncash">Block non-cash payments offline</Label>
            <p className="text-xs text-muted-foreground">Card/MoMo/bank require online verification, so they are refused while offline.</p>
          </div>
          <Switch id="offline-noncash" checked={blockNonCash} onCheckedChange={setBlockNonCash} />
        </div>
        <Field label="Maximum offline sale value" hint="Sales above this amount must wait for connectivity.">
          <div className="max-w-xs">
            <MoneyInput value={maxValue} onChange={setMaxValue} />
          </div>
        </Field>
        <div className="flex justify-end">
          <Button disabled={saving} onClick={() => onSave({ allowOfflineCashSales: allowCash, blockNonCashOffline: blockNonCash, maxOfflineSaleValueMinor: maxValue })}>
            <Save className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save offline policy'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------- Wholesale ----------------

function WholesaleCard({ config, saving, onSave }: {
  config: Record<string, any>; saving: boolean;
  onSave: (value: Record<string, unknown>) => void;
}) {
  const [threshold, setThreshold] = useState(config.requireApprovalOverMinor ?? 1000000);
  const [terms, setTerms] = useState(String(config.defaultCreditTermsDays ?? 30));
  const [creditEnabled, setCreditEnabled] = useState(config.creditEnabled === true);

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><Boxes className="h-4 w-4" />Wholesale</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Approval threshold" hint="Orders above this value require manager approval.">
            <MoneyInput value={threshold} onChange={setThreshold} />
          </Field>
          <Field label="Default credit terms (days)">
            <Input inputMode="numeric" value={terms} onChange={(e) => setTerms(e.target.value)} className="bg-background" />
          </Field>
        </div>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="ws-credit">Credit sales enabled</Label>
            <p className="text-xs text-muted-foreground">Allows wholesale orders to be invoiced on customer credit accounts.</p>
          </div>
          <Switch id="ws-credit" checked={creditEnabled} onCheckedChange={setCreditEnabled} />
        </div>
        <div className="flex justify-end">
          <Button disabled={saving} onClick={() => onSave({
            requireApprovalOverMinor: threshold,
            defaultCreditTermsDays: Math.min(365, Math.max(0, parseInt(terms, 10) || 0)),
            creditEnabled,
          })}>
            <Save className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save wholesale settings'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
