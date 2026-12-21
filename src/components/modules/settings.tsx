'use client';
// Repent Enterprise — settings: everything about the business in one place,
// organized in focused tabs — Organization (profile, receipt + tax), Sales &
// money (payment methods, loyalty, wholesale), Notifications (delivery methods,
// daily digest, customer order SMS — the home for notification settings),
// Devices (receipt printer, drawer, barcode scanner — per terminal) and
// Data & policies (offline policy, image storage). Each section saves
// independently and is audited.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, errorMessage } from '@/lib/api-client';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import { PageHeader, Loading, EmptyState, MoneyInput, Field, Badge2 } from '../app/shared';
import { useApp, can } from '../app/store';
import NotificationSettingsSection from './settings-notifications';
import {
  bridgeHealth, browserTestSlip, kickCashDrawer, rawTestSlip,
  usePrinterConfig, type PrintMethod, type PrinterConfig,
} from '@/lib/peripherals/printer';
import {
  attachScannerListener, beepOk, loadScannerConfig, saveScannerConfig, type ScanStats,
} from '@/lib/peripherals/scanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { Save, Building2, Percent, CreditCard, Heart, CloudOff, Boxes, AlertTriangle, Printer, ScanBarcode, Usb, Network, Banknote, CheckCircle2, XCircle, Lock, ImageIcon, HardDrive, Bell } from 'lucide-react';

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
  const { user, settingsFocus, setSettingsFocus } = useApp();
  const [data, setData] = useState<SettingsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Focused tab (one-shot: the Notifications page's "Open notification settings"
  // button sets it before navigating here); consumed on mount, then defaults.
  const [tab, setTab] = useState('business');
  const canManageNotify = Boolean(user && can(user, 'settings.manage'));

  useEffect(() => {
    if (settingsFocus) {
      setTab(settingsFocus);
      setSettingsFocus(null);
    }
  }, [settingsFocus, setSettingsFocus]);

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
      <PageHeader
        title="Settings"
        description="Everything about your business in one place — organization, sales & money, notifications, devices and data policies."
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="w-full">
          <TabsTrigger value="business"><Building2 className="mr-1.5 hidden sm:inline h-4 w-4" aria-hidden />Organization</TabsTrigger>
          <TabsTrigger value="money"><CreditCard className="mr-1.5 hidden sm:inline h-4 w-4" aria-hidden />Sales &amp; money</TabsTrigger>
          <TabsTrigger value="notifications"><Bell className="mr-1.5 hidden sm:inline h-4 w-4" aria-hidden />Notifications</TabsTrigger>
          <TabsTrigger value="devices"><Printer className="mr-1.5 hidden sm:inline h-4 w-4" aria-hidden />Devices</TabsTrigger>
          <TabsTrigger value="data"><HardDrive className="mr-1.5 hidden sm:inline h-4 w-4" aria-hidden />Data &amp; policies</TabsTrigger>
        </TabsList>

        {/* Organization: the business identity + its tax profile */}
        <TabsContent value="business" className="mt-4 space-y-4">
          <OrganizationCard org={data.org} saving={saving === 'org'} onSave={(org) => patch('org', { org }, 'Organization profile updated.')} />
          <TaxCard taxes={data.taxCategories} saving={saving === 'tax'}
            onSaveTax={(t) => patch('tax', { taxCategory: t }, `Tax category "${t.id ? '' : ''}" updated.`)} onReload={load} />
        </TabsContent>

        {/* Sales & money: the till's money levers */}
        <TabsContent value="money" className="mt-4 space-y-4">
          <PaymentsCard methods={data.paymentMethods} saving={!!saving}
            onSave={(m) => patch(`pm-${m.id}`, { paymentMethod: m }, "Payment method updated.")} />
          <LoyaltyCard config={data.settings.loyalty ?? {}} saving={saving === 'loyalty'}
            onSave={(value) => patch('loyalty', { setting: { key: 'loyalty', value } }, 'Loyalty configuration updated.')} />
          <WholesaleCard config={data.settings.wholesale ?? {}} saving={saving === 'wholesale'}
            onSave={(value) => patch('wholesale', { setting: { key: 'wholesale', value } }, 'Wholesale settings updated.')} />
        </TabsContent>

        {/* Notifications: the home for notification settings (moved from the Notifications page) */}
        <TabsContent value="notifications" className="mt-4">
          {canManageNotify ? (
            <NotificationSettingsSection />
          ) : (
            <EmptyState
              title="Notification settings need a settings manager"
              description="Delivery methods, the daily sales digest and customer order SMS are managed by holders of the settings management permission."
            />
          )}
        </TabsContent>

        {/* Devices: this terminal's hardware */}
        <TabsContent value="devices" className="mt-4 space-y-4">
          <DevicesPrinterCard orgName={data.org.name} />
          <DevicesScannerCard />
        </TabsContent>

        {/* Data & policies: offline behaviour + where images live */}
        <TabsContent value="data" className="mt-4 space-y-4">
          <OfflineCard config={data.settings.offline ?? {}} saving={saving === 'offline'}
            onSave={(value) => patch('offline', { setting: { key: 'offline', value } }, 'Offline policy updated.')} />
          <ImageStorageCard saving={saving === 'images'}
            onSave={(provider) => patch('images', { setting: { key: 'images', value: { provider } } }, 'Image storage provider updated.')} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ---------------- Organization ----------------

function OrganizationCard({ org, saving, onSave }: {
  org: SettingsBundle['org']; saving: boolean; onSave: (org: Record<string, unknown>) => void;
}) {
  const [name, setName] = useState(org.name);
  const [taxInclusive, setTaxInclusive] = useState(org.taxInclusive);
  // Custom message only — the KINGSTECH credit line is permanent (printed from
  // code) and must never live in the editable field again. Stripping it here
  // also heals early installs that seeded it inside this value.
  const [receiptFooter, setReceiptFooter] = useState(customFooterLines(org.receiptFooter).join('\n'));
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
        <Field label="Custom receipt message" hint="Your own lines (thank-you note, return policy…) printed at the bottom of every receipt.">
          <Textarea rows={3} value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} maxLength={300} />
        </Field>
        <div className="flex items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
          <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <p className="text-xs font-medium">Always printed on every receipt — cannot be edited or removed</p>
            <p className="text-xs text-muted-foreground">{BRAND_CREDIT}</p>
          </div>
        </div>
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

// ---------------- Devices: receipt printer & cash drawer ----------------

const PRINT_METHODS: { value: PrintMethod; title: string; icon: React.ReactNode; desc: string }[] = [
  {
    value: 'browser', title: 'Browser print', icon: <Printer className="h-4 w-4" />,
    desc: 'Works everywhere — cloud or local. The system print dialog opens; pick your thermal printer once.',
  },
  {
    value: 'webusb', title: 'USB printer', icon: <Usb className="h-4 w-4" />,
    desc: 'Direct cable printing from Chrome/Edge. Receipts, labels and drawer kicks send automatically — no dialog.',
  },
  {
    value: 'bridge', title: 'Local bridge', icon: <Network className="h-4 w-4" />,
    desc: 'Network (Ethernet/WiFi) thermal printers via the Repent Device Bridge running on this till.',
  },
];

function DevicesPrinterCard({ orgName }: { orgName: string }) {
  const [cfg, setCfg] = usePrinterConfig();
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const update = (patchCfg: Partial<PrinterConfig>) => setCfg({ ...cfg, ...patchCfg });

  const run = async (key: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(key);
    setStatus(null);
    try {
      setStatus(await fn());
    } finally {
      setBusy(null);
    }
  };

  const testPrint = () => {
    if (cfg.method === 'browser') {
      browserTestSlip(cfg, orgName);
      setStatus({ ok: true, message: 'Test slip sent to the print dialog — choose your thermal printer (or “Save as PDF” to preview).' });
    } else {
      void run('test', () => rawTestSlip(cfg));
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Printer className="h-4 w-4" />Receipt Printer &amp; Cash Drawer
          <span className="ml-auto text-[11px] font-normal text-muted-foreground">this terminal</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">
          {PRINT_METHODS.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={cfg.method === m.value}
              onClick={() => { update({ method: m.value }); setStatus(null); }}
              className={`text-left p-3 rounded-lg border transition-colors ${
                cfg.method === m.value
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40'
                  : 'bg-card hover:border-emerald-300'
              }`}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium">{m.icon}{m.title}</span>
              <span className="mt-1 block text-xs text-muted-foreground leading-snug">{m.desc}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Paper</span>
            {([80, 58] as const).map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={cfg.paper === w}
                onClick={() => update({ paper: w })}
                className={`px-2.5 py-1 text-xs rounded-full border ${
                  cfg.paper === w ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-card'
                }`}
              >
                {w} mm
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={cfg.autoPrint} onCheckedChange={(v) => update({ autoPrint: v })} aria-label="Print automatically when a sale completes" />
            <span>Print automatically on every sale</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={cfg.autoCut} onCheckedChange={(v) => update({ autoCut: v })} aria-label="Auto-cut receipts" />
            <span>Auto-cut receipt</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={cfg.openDrawerOnCash} onCheckedChange={(v) => update({ openDrawerOnCash: v })} aria-label="Open cash drawer on cash sales" />
            <span>Open drawer on cash sales</span>
          </label>
        </div>

        {cfg.method === 'webusb' && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-300">
            Press “Test print” once and pick your USB thermal printer — Chrome remembers it for this site and prints automatically afterwards. USB printing needs Chrome or Edge over HTTPS (or on this till’s local address).
          </div>
        )}

        {cfg.method === 'bridge' && (
          <div className="grid gap-3 sm:grid-cols-4 rounded-lg border p-3">
            <Field label="Bridge URL" hint="On this till">
              <Input value={cfg.bridgeUrl} onChange={(e) => update({ bridgeUrl: e.target.value.trim() || 'http://localhost:9130' })} placeholder="http://localhost:9130" className="bg-background" />
            </Field>
            <Field label="Printer IP / host" hint="Network printer">
              <Input value={cfg.bridgeHost} onChange={(e) => update({ bridgeHost: e.target.value.trim() })} placeholder="e.g. 192.168.1.50 (empty = printer on this till)" className="bg-background" />
            </Field>
            <Field label="Port">
              <Input inputMode="numeric" value={String(cfg.bridgePort)} onChange={(e) => update({ bridgePort: parseInt(e.target.value, 10) || 9100 })} className="bg-background" />
            </Field>
            <div className="flex items-end">
              <Button variant="outline" size="sm" disabled={busy === 'health'} onClick={() => void run('health', async () => { const h = await bridgeHealth(); return { ok: h.ok, message: h.detail }; })}>
                <Network className="h-4 w-4 mr-1.5" />{busy === 'health' ? 'Checking…' : 'Check bridge'}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy === 'test'} onClick={testPrint}>
            <Printer className="h-4 w-4 mr-1.5" />{busy === 'test' ? 'Sending…' : 'Test print'}
          </Button>
          <Button size="sm" variant="outline" disabled={busy === 'drawer'} onClick={() => void run('drawer', () => kickCashDrawer(cfg))}>
            <Banknote className="h-4 w-4 mr-1.5" />{busy === 'drawer' ? 'Kicking…' : 'Open cash drawer'}
          </Button>
          {status && (
            <span className={`flex items-center gap-1.5 text-xs min-w-0 ${status.ok ? 'text-emerald-700' : 'text-rose-600'}`} role="status">
              {status.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{status.message}</span>
            </span>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Applies to this till only (each terminal has its own devices). Raw USB/bridge printing also enables automatic receipts, shelf labels and cash-drawer kicks — see docs/PERIPHERALS.md.
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------- Devices: barcode / QR scanner ----------------

function DevicesScannerCard() {
  const [cfg, setCfg] = useState(loadScannerConfig);
  const [last, setLast] = useState<{ code: string; stats: ScanStats; at: Date } | null>(null);

  // The test pad listens with a permissive length so ANY scanner can prove
  // itself during setup, even before the minimum-length is tuned.
  useEffect(() => {
    const listener = attachScannerListener((code, stats) => {
      setLast({ code, stats, at: new Date() });
      beepOk();
    }, { minLength: 2 });
    return () => listener.detach();
  }, []);

  const update = (patch: Partial<typeof cfg>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    saveScannerConfig(next);
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <ScanBarcode className="h-4 w-4" />Barcode / QR Scanner
          <span className="ml-auto text-[11px] font-normal text-muted-foreground">this terminal</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={cfg.enabled} onCheckedChange={(v) => update({ enabled: v })} aria-label="Scanner enabled" />
            <span>Scanner capture on</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={cfg.suffixEnter} onCheckedChange={(v) => update({ suffixEnter: v })} aria-label="Scanner sends Enter after the code" />
            <span>Scanner sends Enter</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Minimum code length</span>
            <Input
              inputMode="numeric" value={String(cfg.minLength)} aria-label="Minimum scan code length"
              onChange={(e) => update({ minLength: Math.max(2, Math.min(64, parseInt(e.target.value, 10) || 4)) })}
              className="w-16 bg-background text-center"
            />
          </label>
        </div>

        <div className="rounded-lg border-2 border-dashed p-4 text-center" data-testid="scanner-test-pad">
          {last ? (
            <div className="space-y-1">
              <p className="font-mono text-sm font-semibold break-all" data-testid="scanner-test-code">{last.code}</p>
              <p className="text-xs text-muted-foreground">
                {last.stats.chars} characters in {last.stats.durationMs} ms — average gap {last.stats.avgGapMs} ms, max {last.stats.maxGapMs} ms
              </p>
              <p className="text-[11px] text-emerald-700">Captured at {last.at.toLocaleTimeString('en-GB')} — your scanner works. Scans like this will add products at the POS.</p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Scan any barcode or QR code now — the reader must be in USB “keyboard” mode (factory default). Captures appear here; typing is ignored by design.
            </p>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Fast bursts (gaps under 60 ms — only scanners do this) are treated as scans anywhere in the POS; normal typing and search behave exactly as before. Applies to this till only.
        </p>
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

// ---------------- Image Storage ----------------

type ImageStatus = {
  activeProvider: string;
  providers: {
    key: string; name: string; configured: boolean;
    requiredVars: string[]; missingVars: string[]; costNote: string;
  }[];
  usage: { totalAssets: number; totalBytes: number; byProvider: Record<string, { count: number; bytes: number }> };
  limits: { maxBytes: number; allowedMimes: string[] };
};

function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function ImageStorageCard({ saving, onSave }: {
  saving: boolean;
  onSave: (provider: string) => void;
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState<ImageStatus | null>(null);
  const [selected, setSelected] = useState<string>('DATABASE');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const load = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const d = await apiGet<ImageStatus>('/api/images/status');
      setStatus(d);
      setSelected(d.activeProvider);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const dirty = status ? selected !== status.activeProvider : false;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <ImageIcon className="h-4 w-4" />Image Storage
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <p className="min-w-0 flex-1 break-words text-xs text-amber-900">Could not load image storage status: {loadError}</p>
            <Button size="sm" variant="outline" className="shrink-0" onClick={() => void load()}>Retry</Button>
          </div>
        ) : !status ? (
          <p className="text-sm text-muted-foreground">Loading storage status…</p>
        ) : (
          <>
            <Field
              label="Active provider"
              hint="Where new product images are uploaded. The database option needs no setup; Vercel Blob is recommended for this deployment once its token is configured."
            >
              <Select value={selected} onValueChange={setSelected}>
                <SelectTrigger className="bg-background w-full" aria-label="Active image storage provider"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {status.providers.map((p) => (
                    <SelectItem key={p.key} value={p.key} disabled={!p.configured}>
                      {p.name}{!p.configured ? ' (not configured)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <div className="grid gap-3">
              {status.providers.map((p) => (
                <div
                  key={p.key}
                  className={`rounded-lg border p-3 ${p.key === status.activeProvider ? 'border-emerald-300 bg-emerald-50/40' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-sm font-medium flex items-center gap-1.5">
                      <HardDrive className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                      {p.name}
                      {p.key === status.activeProvider && <Badge2 tone="green">active</Badge2>}
                    </p>
                    {p.configured
                      ? <Badge2 tone="green">CONFIGURED</Badge2>
                      : <Badge2 tone="amber">NOT_CONFIGURED</Badge2>}
                  </div>
                  {!p.configured && p.missingVars.length > 0 && (
                    <p className="text-xs text-amber-800 mt-1.5 leading-relaxed">
                      Missing: <span className="font-mono break-words">{p.missingVars.join(', ')}</span>
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">{p.costNote}</p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2.5">
              <div className="text-xs text-muted-foreground min-w-0">
                <p className="font-medium text-foreground">Usage</p>
                <p>
                  {status.usage.totalAssets} stored image{status.usage.totalAssets === 1 ? '' : 's'} · {humanBytes(status.usage.totalBytes)} recorded ·
                  uploads up to {Math.round(status.limits.maxBytes / (1024 * 1024))} MB (JPEG, PNG, WebP, GIF)
                </p>
              </div>
              <p className="text-[11px] text-muted-foreground max-w-md">
                Approximate cost notes above — check each provider&apos;s current pricing before committing. Database storage counts against your
                PostgreSQL plan capacity.
              </p>
            </div>

            <div className="flex justify-end">
              <Button disabled={saving || !dirty} onClick={() => onSave(selected)}>
                <Save className="h-4 w-4 mr-1" />{saving ? 'Saving…' : 'Save provider'}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
