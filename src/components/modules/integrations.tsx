'use client';
// Repent Enterprise — Integrations: the credential hub (Task 71).
// The admin configures provider credentials DIRECTLY here — AES-256-GCM
// encrypted at rest, dashboard values taking precedence over environment
// variables — with per-field source labels, masked previews, per-field clear,
// honest connection tests (live vs format), summary tiles and a precedence
// explainer. Environment variables remain a fully supported fallback and are
// never deleted. Users without the manage permission get a read-only view.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Loading, EmptyState, ConfirmDialog } from '../app/shared';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PasswordInput } from '../app/password-input';
import { useToast } from '@/hooks/use-toast';
import {
  Plug, CreditCard, MessageSquare, Mail, Calculator, ExternalLink,
  Database, Terminal, CircleSlash, ChevronDown, ShieldCheck, CheckCircle2,
  XCircle, AlertTriangle, Loader2, Save, Trash2, FlaskConical, Sparkles,
  Image as ImageIcon, RefreshCw, Webhook, ArrowRight, Undo2, FileJson,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Types (mirror the API)
// ---------------------------------------------------------------------------
type FieldStatus = {
  key: string; label: string; envVar: string; required: boolean; secret: boolean;
  placeholder?: string; help?: string; multiline?: boolean;
  source: 'database' | 'environment' | null;
  masked: string | null;
  overridden: boolean;
};

type ProviderStatus = {
  key: string; name: string; category: 'payments' | 'messaging' | 'email' | 'media' | 'ai';
  purpose: string; docsUrl?: string;
  fields: FieldStatus[];
  missingRequired: string[];
  configured: boolean;
  testKind: 'live' | 'format';
  testNote?: string;
  requiredHint?: string;
  hasDashboardValues: boolean;
  overriddenCount: number;
};

type TestResult = { ok: boolean; kind: 'live' | 'format'; message: string; at: string };

type IntegrationsData = {
  providers: ProviderStatus[];
  dashboardUpdatedAt: string | null;
  summary: { configured: number; environmentOnly: number; needingAttention: number };
  precedence: { rank: number; source: string; label: string; description: string }[];
  paystackWebhook: { path: string; signature: string; registered: boolean };
  accountingExport: {
    key: string; name: string; purpose: string; status: string; configured: boolean;
    requiredVars: string[]; missingVars: string[]; note: string;
  };
  channels: { smsProvider: string | null; whatsappProvider: string | null; emailProvider: string | null; digitalReceiptsEnabled: boolean };
  note: string;
};

type SaveResponse = { saved: string[]; cleared: string[]; provider: ProviderStatus | null };
type ClearResponse = { cleared: boolean; provider: ProviderStatus | null };
type TestResponse = { test: TestResult };

// ---------------------------------------------------------------------------
// Category presentation
// ---------------------------------------------------------------------------
const CATEGORY_META: Record<ProviderStatus['category'], { icon: React.ReactNode; tint: string; label: string }> = {
  payments: { icon: <CreditCard className="h-5 w-5" />, tint: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300', label: 'Payments' },
  messaging: { icon: <MessageSquare className="h-5 w-5" />, tint: 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300', label: 'Messaging' },
  email: { icon: <Mail className="h-5 w-5" />, tint: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300', label: 'Email' },
  media: { icon: <ImageIcon className="h-5 w-5" />, tint: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300', label: 'Image storage' },
  ai: { icon: <Sparkles className="h-5 w-5" />, tint: 'bg-gold-100 text-gold-900 dark:bg-gold-950/60 dark:text-gold-300', label: 'AI' },
};

type ProviderState = 'connected' | 'environment' | 'partial' | 'unconfigured';

function providerState(p: ProviderStatus): ProviderState {
  if (p.configured) return p.hasDashboardValues ? 'connected' : 'environment';
  return p.hasDashboardValues ? 'partial' : 'unconfigured';
}

const STATE_META: Record<ProviderState, { label: string; className: string; dot: string }> = {
  connected: { label: 'Connected', className: 'bg-emerald-600 text-white border-transparent', dot: 'bg-white' },
  environment: { label: 'Environment', className: 'bg-navy-100 text-navy-800 border-transparent dark:bg-navy-800/70 dark:text-navy-100', dot: 'bg-navy-600 dark:bg-navy-300' },
  partial: { label: 'Incomplete', className: 'bg-amber-100 text-amber-800 border-transparent dark:bg-amber-950/70 dark:text-amber-300', dot: 'bg-amber-500' },
  unconfigured: { label: 'Not configured', className: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground/50' },
};

function SourceBadge({ source, required }: { source: FieldStatus['source']; required: boolean }) {
  if (source === 'database') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
        <Database className="h-3 w-3" aria-hidden />Dashboard
      </span>
    );
  }
  if (source === 'environment') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-navy-200 bg-navy-50 px-1.5 py-0.5 text-[10px] font-semibold text-navy-700 dark:border-navy-700 dark:bg-navy-900/70 dark:text-navy-200">
        <Terminal className="h-3 w-3" aria-hidden />Environment
      </span>
    );
  }
  if (required) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
        <CircleSlash className="h-3 w-3" aria-hidden />Missing
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
      Not set
    </span>
  );
}

function StatTile({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: 'emerald' | 'navy' | 'amber' }) {
  const tones = {
    emerald: 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40',
    navy: 'border-navy-200 bg-navy-50 dark:border-navy-700 dark:bg-navy-900/50',
    amber: 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40',
  } as const;
  const iconTones = {
    emerald: 'text-emerald-600 dark:text-emerald-400',
    navy: 'text-navy-600 dark:text-navy-300',
    amber: 'text-amber-600 dark:text-amber-400',
  } as const;
  return (
    <div className={`rounded-xl border p-3 sm:p-4 flex items-center gap-3 ${tones[tone]}`}>
      <span className={`shrink-0 ${iconTones[tone]}`}>{icon}</span>
      <div className="min-w-0">
        <p className="text-xl font-extrabold tabular-nums leading-none">{value}</p>
        <p className="text-[11px] font-medium text-muted-foreground mt-1 truncate">{label}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------
export default function IntegrationsModule() {
  const { setView, user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'integrations.manage');

  const [data, setData] = useState<IntegrationsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Per-provider edit state: draft values + explicitly-marked per-field clears.
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [clears, setClears] = useState<Record<string, string[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const [clearConfirm, setClearConfirm] = useState<string | null>(null);

  const load = useCallback((isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    return apiGet<IntegrationsData>('/api/integrations')
      .then((d) => {
        setData(d);
        // Auto-expand what needs the admin's attention; collapse what's healthy.
        setExpanded((prev) => {
          const next = { ...prev };
          for (const p of d.providers) {
            if (!(p.key in next)) next[p.key] = !p.configured;
          }
          return next;
        });
      })
      .catch(() => {
        if (!isRefresh) {
          setData(null);
          toast({ title: 'Could not load integrations', description: 'Please refresh.', variant: 'destructive' });
        } else {
          toast({ title: 'Refresh failed', description: 'Check your connection and try again.', variant: 'destructive' });
        }
      })
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
      });
  }, [toast]);

  useEffect(() => {
    let cancel = false;
    if (!cancel) void load();
    return () => { cancel = true; };
  }, [load]);

  const applyProvider = (p: ProviderStatus | null) => {
    if (!p) return;
    setData((d) => (d ? { ...d, providers: d.providers.map((x) => (x.key === p.key ? p : x)) } : d));
  };

  const draftFor = (providerKey: string): Record<string, string> => drafts[providerKey] ?? {};
  const setDraft = (providerKey: string, fieldKey: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [providerKey]: { ...(prev[providerKey] ?? {}), [fieldKey]: value } }));
  };
  const clearsFor = (providerKey: string): string[] => clears[providerKey] ?? [];
  const toggleClearField = (providerKey: string, fieldKey: string) => {
    setClears((prev) => {
      const current = prev[providerKey] ?? [];
      return { ...prev, [providerKey]: current.includes(fieldKey) ? current.filter((k) => k !== fieldKey) : [...current, fieldKey] };
    });
    setDrafts((prev) => {
      const current = { ...(prev[providerKey] ?? {}) };
      delete current[fieldKey];
      return { ...prev, [providerKey]: current };
    });
  };

  const isDirty = (p: ProviderStatus) => {
    const draft = draftFor(p.key);
    const hasDraft = Object.values(draft).some((v) => v.trim() !== '');
    const hasClears = clearsFor(p.key).length > 0;
    return hasDraft || hasClears;
  };

  const saveProvider = async (p: ProviderStatus) => {
    const draft = draftFor(p.key);
    const markedClears = clearsFor(p.key);
    const values: Record<string, string> = { ...draft };
    for (const fieldKey of markedClears) values[fieldKey] = '';
    setSavingKey(p.key);
    try {
      const res = await apiPost<SaveResponse>('/api/integrations', { action: 'save', provider: p.key, values });
      applyProvider(res.provider);
      setDrafts((prev) => { const next = { ...prev }; delete next[p.key]; return next; });
      setClears((prev) => { const next = { ...prev }; delete next[p.key]; return next; });
      const bits: string[] = [];
      if (res.saved.length > 0) bits.push(`${res.saved.length} value${res.saved.length === 1 ? '' : 's'} saved`);
      if (res.cleared.length > 0) bits.push(`${res.cleared.length} cleared`);
      toast({ title: `${p.name} updated`, description: `${bits.join(' · ')} — encrypted and live immediately.` });
      void load(true);
    } catch (err) {
      toast({ title: 'Save failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSavingKey(null);
    }
  };

  const testProvider = async (p: ProviderStatus) => {
    setTestingKey(p.key);
    try {
      const res = await apiPost<TestResponse>('/api/integrations', { action: 'test', provider: p.key });
      setTestResults((prev) => ({ ...prev, [p.key]: res.test }));
    } catch (err) {
      setTestResults((prev) => ({ ...prev, [p.key]: { ok: false, kind: p.testKind, message: errorMessage(err), at: new Date().toISOString() } }));
    } finally {
      setTestingKey(null);
    }
  };

  const clearProvider = async (providerKey: string) => {
    setClearConfirm(null);
    try {
      const res = await apiPost<ClearResponse>('/api/integrations', { action: 'clear', provider: providerKey });
      applyProvider(res.provider);
      setDrafts((prev) => { const next = { ...prev }; delete next[providerKey]; return next; });
      setClears((prev) => { const next = { ...prev }; delete next[providerKey]; return next; });
      setTestResults((prev) => { const next = { ...prev }; delete next[providerKey]; return next; });
      toast({ title: 'Dashboard credentials cleared', description: 'The environment variables (if any) take over again.' });
      void load(true);
    } catch (err) {
      toast({ title: 'Clear failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const summary = data?.summary;
  const lastChanged = useMemo(() => {
    if (!data?.dashboardUpdatedAt) return null;
    return new Date(data.dashboardUpdatedAt).toLocaleString();
  }, [data?.dashboardUpdatedAt]);

  if (loading) return <Loading rows={6} />;
  if (!data) {
    return (
      <div>
        <PageHeader title="Integrations" />
        <EmptyState title="Integrations unavailable" description="Could not load integration status." />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Integrations"
        description="Connect external providers — paste credentials right here (encrypted at rest), or keep using environment variables. Dashboard values always win."
        actions={(
          <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={refreshing}>
            {refreshing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
            Refresh
          </Button>
        )}
      />

      {/* Precedence explainer — the binding contract, in plain sight */}
      <div className="mb-4 rounded-xl border border-navy-800/40 bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 p-4 sm:p-5 text-white shadow-lg">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="h-4 w-4 text-gold-300" aria-hidden />
          How credentials resolve
        </div>
        <ol className="grid gap-2.5 sm:grid-cols-3">
          {data.precedence.map((step) => (
            <li key={step.rank} className="rounded-lg bg-white/10 p-3 ring-1 ring-white/15">
              <div className="mb-1 flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gold-400 text-[11px] font-extrabold text-navy-900" aria-hidden>
                  {step.rank}
                </span>
                <span className="text-xs font-semibold">{step.label}</span>
              </div>
              <p className="text-[11px] leading-snug text-white/90">{step.description}</p>
              {step.rank < 3 && (
                <span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-medium text-gold-200">
                  <ArrowRight className="h-3 w-3" aria-hidden />
                  {step.rank === 1 ? 'falls back to' : 'otherwise'}
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>

      {/* Summary tiles */}
      {summary && (
        <div className="mb-5 grid grid-cols-3 gap-2.5 sm:gap-3">
          <StatTile icon={<CheckCircle2 className="h-5 w-5" />} label="Connected via dashboard" value={summary.configured} tone="emerald" />
          <StatTile icon={<Terminal className="h-5 w-5" />} label="Environment only" value={summary.environmentOnly} tone="navy" />
          <StatTile icon={<AlertTriangle className="h-5 w-5" />} label="Needs attention" value={summary.needingAttention} tone="amber" />
        </div>
      )}

      {!canManage && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>You can review every integration, but editing needs the <strong>Manage integrations</strong> permission.</span>
        </div>
      )}

      {/* Provider cards */}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.providers.map((p) => {
          const meta = CATEGORY_META[p.category];
          const state = providerState(p);
          const stateMeta = STATE_META[state];
          const open = !!expanded[p.key];
          const dirty = isDirty(p);
          const draft = draftFor(p.key);
          const markedClears = clearsFor(p.key);
          const test = testResults[p.key];
          const saving = savingKey === p.key;
          const testing = testingKey === p.key;

          return (
            <Card key={p.key} className="gap-0 overflow-hidden py-0">
              {/* Header — click to expand/collapse */}
              <button
                type="button"
                onClick={() => setExpanded((prev) => ({ ...prev, [p.key]: !prev[p.key] }))}
                aria-expanded={open}
                className="flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-muted/50"
              >
                <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${meta.tint}`} aria-hidden>
                  {meta.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{p.name}</span>
                    <span className="rounded-full border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">{meta.label}</span>
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${stateMeta.className}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${stateMeta.dot}`} aria-hidden />
                      {stateMeta.label}
                    </span>
                  </span>
                  <span className="mt-1 block text-xs leading-snug text-muted-foreground line-clamp-2">{p.purpose}</span>
                </span>
                <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
              </button>

              {open && (
                <div className="space-y-3 border-t px-4 pb-4 pt-3">
                  {p.overriddenCount > 0 && (
                    <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      {p.overriddenCount} dashboard value{p.overriddenCount === 1 ? '' : 's'} currently override{p.overriddenCount === 1 ? 's' : ''} environment variable{p.overriddenCount === 1 ? '' : 's'}.
                    </p>
                  )}
                  {p.requiredHint && (
                    <p className="text-xs text-muted-foreground">{p.requiredHint}</p>
                  )}

                  {/* Fields */}
                  <div className="space-y-2.5">
                    {p.fields.map((f) => {
                      const markedClear = markedClears.includes(f.key);
                      const willFallback = f.source === 'database' && f.overridden;
                      return (
                        <div key={f.key} className={`rounded-lg border p-2.5 transition-opacity ${markedClear ? 'border-dashed opacity-70' : 'bg-muted/30'}`}>
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                            <label className="text-xs font-semibold" htmlFor={`${p.key}-${f.key}`}>
                              {f.label}
                              {f.required && <span className="ml-0.5 text-rose-500" aria-hidden>*</span>}
                            </label>
                            <span className="flex flex-wrap items-center gap-1.5">
                              <SourceBadge source={f.source} required={f.required} />
                              {f.source === 'database' && f.overridden && (
                                <span className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" title="This dashboard value shadows a set environment variable">
                                  overrides env
                                </span>
                              )}
                              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">{f.envVar}</code>
                            </span>
                          </div>

                          {f.masked && !markedClear && (
                            <p className="mb-1.5 font-mono text-[11px] text-muted-foreground">
                              Current: <span className="text-foreground/80">{f.masked}</span>
                            </p>
                          )}

                          {markedClear ? (
                            <div className="flex items-center justify-between gap-2 rounded-md border border-dashed bg-background px-2.5 py-2">
                              <p className="text-xs text-muted-foreground">
                                Dashboard value will be removed — {willFallback ? 'the environment variable takes over' : f.required ? 'this integration goes unconfigured until you set it' : 'optional field becomes unset'}.
                              </p>
                              <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={() => toggleClearField(p.key, f.key)}>
                                <Undo2 className="h-3.5 w-3.5 mr-1" />Undo
                              </Button>
                            </div>
                          ) : f.multiline ? (
                            <Textarea
                              id={`${p.key}-${f.key}`}
                              value={draft[f.key] ?? ''}
                              onChange={(e) => setDraft(p.key, f.key, e.target.value)}
                              placeholder={f.placeholder ?? 'Paste the value…'}
                              disabled={!canManage}
                              rows={3}
                              className="bg-background font-mono text-xs"
                              aria-label={f.label}
                            />
                          ) : f.secret ? (
                            <PasswordInput
                              id={`${p.key}-${f.key}`}
                              value={draft[f.key] ?? ''}
                              onChange={(e) => setDraft(p.key, f.key, e.target.value)}
                              placeholder={f.source === 'database' ? 'Enter a new value — leave blank to keep the current one' : (f.placeholder ?? 'Paste the value…')}
                              disabled={!canManage}
                              autoComplete="off"
                              aria-label={f.label}
                            />
                          ) : (
                            <Input
                              id={`${p.key}-${f.key}`}
                              value={draft[f.key] ?? ''}
                              onChange={(e) => setDraft(p.key, f.key, e.target.value)}
                              placeholder={f.source === 'database' ? 'Enter a new value — leave blank to keep the current one' : (f.placeholder ?? 'Enter the value…')}
                              disabled={!canManage}
                              autoComplete="off"
                              aria-label={f.label}
                              className="h-9 bg-background"
                            />
                          )}

                          {f.source === 'database' && !markedClear && canManage && (
                            <button
                              type="button"
                              onClick={() => toggleClearField(p.key, f.key)}
                              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 hover:text-rose-700 hover:underline dark:text-rose-400"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden />Remove this dashboard value
                            </button>
                          )}
                          {f.help && <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{f.help}</p>}
                        </div>
                      );
                    })}
                  </div>

                  {/* Test result */}
                  {test && (
                    <div className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs leading-snug ${
                      test.ok
                        ? (test.kind === 'live'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-300')
                        : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300'
                    }`} role="status">
                      {test.ok
                        ? (test.kind === 'live'
                            ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                            : <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />)
                        : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                      <span>
                        <strong>{test.ok ? (test.kind === 'live' ? 'Verified live — ' : 'Format check passed — ') : 'Test failed — '}</strong>
                        {test.message}
                      </span>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700"
                      disabled={!canManage || !dirty || saving}
                      onClick={() => void saveProvider(p)}
                    >
                      {saving ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
                      Save credentials
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canManage || testing}
                      onClick={() => void testProvider(p)}
                      title={p.testNote ?? 'Verify the current credentials with the provider'}
                    >
                      {testing ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <FlaskConical className="h-4 w-4 mr-1.5" />}
                      Test connection
                    </Button>
                    {p.hasDashboardValues && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-700 hover:bg-rose-50 hover:text-rose-800 dark:text-rose-400 dark:hover:bg-rose-950/40"
                        disabled={!canManage}
                        onClick={() => setClearConfirm(p.key)}
                      >
                        <Trash2 className="h-4 w-4 mr-1.5" />Clear dashboard values
                      </Button>
                    )}
                    {p.docsUrl && (
                      <a
                        href={p.docsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-navy-600 hover:underline dark:text-navy-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />Provider docs
                      </a>
                    )}
                  </div>

                  <p className="border-t pt-2 text-[11px] leading-snug text-muted-foreground">
                    Environment fallback: <code className="font-mono">{p.fields.map((f) => f.envVar).join(', ')}</code>.
                    {p.testKind === 'format' && p.testNote ? ` ${p.testNote}` : ' Test runs a safe live verification against the provider — nothing is charged or sent.'}
                  </p>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Accounting export + Paystack webhook */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="gap-0 py-0">
          <div className="flex items-start gap-3 p-4">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" aria-hidden>
              <Calculator className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{data.accountingExport.name}</span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-transparent bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden />Available now
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{data.accountingExport.purpose}</p>
              <p className="mt-1 text-xs">{data.accountingExport.note}</p>
              <Button variant="outline" size="sm" className="mt-2.5" onClick={() => setView('reports')}>
                <ExternalLink className="h-3.5 w-3.5 mr-1.5" />Open Reports &amp; exports
              </Button>
            </div>
          </div>
        </Card>

        <Card className="gap-0 py-0">
          <div className="flex items-start gap-3 p-4">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-navy-100 text-navy-700 dark:bg-navy-900/70 dark:text-navy-200" aria-hidden>
              <Webhook className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">Paystack webhook</span>
                <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" aria-hidden />
                  {data.paystackWebhook.registered ? 'registered' : 'not yet confirmed'}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Point your Paystack dashboard&apos;s webhook URL at <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px]">{data.paystackWebhook.path}</code> of this deployment.
              </p>
              <p className="mt-1 flex items-start gap-1 text-[11px] leading-snug text-muted-foreground">
                <FileJson className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                {data.paystackWebhook.signature}
              </p>
            </div>
          </div>
        </Card>
      </div>

      <p className="mt-4 text-[11px] text-muted-foreground">
        {data.note}
        {lastChanged ? ` Last dashboard credential change: ${lastChanged}.` : ''}
        {' '}Secrets are AES-256-GCM encrypted at rest and never leave the server in readable form.
      </p>

      {/* Clear-all confirm */}
      <ConfirmDialog
        open={clearConfirm !== null}
        onOpenChange={(o) => { if (!o) setClearConfirm(null); }}
        title="Clear dashboard credentials?"
        description="Every value saved here for this provider is deleted. Environment variables (if set) take over again; nothing else changes. This cannot be undone — but you can always re-enter the credentials."
        confirmLabel="Clear dashboard values"
        destructive
        onConfirm={() => { if (clearConfirm) void clearProvider(clearConfirm); }}
      />
    </div>
  );
}
