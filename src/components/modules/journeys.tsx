'use client';
// Repent Enterprise — Mother & Baby customer journey (privacy-sensitive module).
// Enrollment is explicit-consent-only; sensitive fields are permission-gated;
// stages are retail service stages and carry no medical meaning.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, FormDialog, Field, Badge2, SearchInput, PaginationBar,
  EmptyState, Loading, formatDate, StatCard, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Baby, ShieldAlert, ShieldCheck, Lock, UserMinus, Activity, CheckCircle2, Circle } from 'lucide-react';
import { JOURNEY_STAGES, JOURNEY_STAGE_LABELS } from '@/lib/types';

type JourneyListItem = {
  id: string; customerId: string; code: string; name: string; phone: string | null; isActive: boolean;
  stage: string; optedOut: boolean; enrolledAt: string; lastPurchaseAt: string | null;
  expectedDeliveryDate: string | null; babyName: string | null; babyDob: string | null; babyGender: string | null;
};

type JourneyReport = {
  enrolled: number; optedOut: number; optOutRate: number; activeLast90Days: number;
  byStage: Record<string, number>;
};

type JourneyEvent = {
  id: string; eventType: string; stage: string | null; note: string | null;
  createdAt: string; createdBy: string | null;
};

type JourneyDetail = {
  customer: { id: string; name: string; code: string };
  journey: {
    id: string; stage: string; expectedDeliveryDate: string | null; babyName: string | null;
    babyDob: string | null; babyGender: string | null; interests: string[]; notes: string | null;
    optedOut: boolean; enrolledAt: string; hiddenFields: string[];
  } | null;
  events: JourneyEvent[];
  canViewSensitive: boolean;
};

type CustomerPickerRow = { id: string; code: string; name: string; phone: string | null; type: string };

const SHORT_STAGE: Record<string, string> = {
  ANTENATAL: 'Antenatal', POSTNATAL: 'Postnatal', INFANT_CARE: 'Infant care',
  TODDLER_FAMILY: 'Toddler & family', COMPLETED: 'Completed',
};

function toInputDate(iso: string | null): string {
  return iso ? new Date(iso).toISOString().slice(0, 10) : '';
}

export default function JourneysModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'customers.manage');
  const canJourney = can(user, 'journey.manage');
  const canSensitive = can(user, 'customer_sensitive_data.view');

  // ------------------------------ list + report ------------------------------
  const [items, setItems] = useState<JourneyListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalPages, setTotalPages] = useState(1);
  const [report, setReport] = useState<JourneyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [stageFilter, setStageFilter] = useState('all');

  useEffect(() => {
    const t = setTimeout(() => { setDebouncedQ(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<any>(`/api/journeys${qs({ page, pageSize, q: debouncedQ, stage: stageFilter === 'all' ? undefined : stageFilter })}`);
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
      setTotalPages(Math.max(1, Math.ceil((data.total ?? 0) / pageSize)));
      setReport(data.report ?? null);
    } catch (err) {
      toast({ title: 'Could not load journeys', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, debouncedQ, stageFilter]);

  useEffect(() => { load(); }, [load]);

  // ------------------------------ enrollment card ------------------------------
  const [pickerQ, setPickerQ] = useState('');
  const [pickerResults, setPickerResults] = useState<CustomerPickerRow[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [selected, setSelected] = useState<CustomerPickerRow | null>(null);
  const [selectedJourney, setSelectedJourney] = useState<JourneyDetail | null>(null);
  const [chkJourney, setChkJourney] = useState(true);
  const [chkMarketing, setChkMarketing] = useState(false);
  const [chkReminders, setChkReminders] = useState(false);
  const [enrollSource, setEnrollSource] = useState<'counter' | 'phone' | 'online'>('counter');
  const [enrolling, setEnrolling] = useState(false);
  const pickerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (pickerTimer.current) clearTimeout(pickerTimer.current);
    if (pickerQ.trim().length < 2) { setPickerResults([]); return; }
    pickerTimer.current = setTimeout(async () => {
      setPickerLoading(true);
      try {
        const data = await apiGet<{ items: CustomerPickerRow[] }>(`/api/customers${qs({ q: pickerQ.trim(), active: true, pageSize: 8 })}`);
        setPickerResults(data.items ?? []);
      } catch { setPickerResults([]); } finally { setPickerLoading(false); }
    }, 300);
  }, [pickerQ]);

  const pickCustomer = async (row: CustomerPickerRow) => {
    setSelected(row);
    setPickerResults([]);
    setPickerQ('');
    try {
      const d = await apiGet<JourneyDetail>(`/api/customers/${row.id}/journey`);
      setSelectedJourney(d);
    } catch {
      setSelectedJourney(null);
    }
  };

  const enroll = async () => {
    if (!selected || !chkJourney) return;
    setEnrolling(true);
    try {
      await apiPost(`/api/customers/${selected.id}/consents`, { type: 'JOURNEY', granted: true, source: enrollSource });
      if (chkMarketing) await apiPost(`/api/customers/${selected.id}/consents`, { type: 'MARKETING', granted: true, source: enrollSource });
      if (chkReminders) await apiPost(`/api/customers/${selected.id}/consents`, { type: 'REMINDERS', granted: true, source: enrollSource });
      toast({
        title: selectedJourney?.journey ? 'Consents updated' : 'Customer enrolled',
        description: `${selected.name} — ${selectedJourney?.journey ? 'Journey consent re-affirmed.' : 'enrolled in the Mother & Baby journey at the Antenatal stage.'}`,
      });
      setSelected(null);
      setSelectedJourney(null);
      setChkMarketing(false);
      setChkReminders(false);
      load();
    } catch (err) {
      toast({ title: 'Enrollment failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setEnrolling(false);
    }
  };

  // ------------------------------ journey detail ------------------------------
  const [detail, setDetail] = useState<JourneyDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState({ stage: '', edd: '', babyName: '', babyDob: '', babyGender: '', interests: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const [optOutOpen, setOptOutOpen] = useState(false);

  const openDetail = async (row: JourneyListItem) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      const d = await apiGet<JourneyDetail>(`/api/customers/${row.customerId}/journey`);
      setDetail(d);
      if (d.journey) {
        setForm({
          stage: d.journey.stage,
          edd: toInputDate(d.journey.expectedDeliveryDate),
          babyName: d.journey.babyName ?? '',
          babyDob: toInputDate(d.journey.babyDob),
          babyGender: d.journey.babyGender ?? '',
          interests: d.journey.interests.join(', '),
          notes: d.journey.notes ?? '',
        });
      }
    } catch (err) {
      toast({ title: 'Could not load journey', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setDetailLoading(false);
    }
  };

  const saveJourney = async () => {
    if (!detail?.journey) return;
    setSaving(true);
    const payload: Record<string, unknown> = {
      stage: form.stage,
      interests: form.interests.trim() ? form.interests.split(',').map((s) => s.trim()).filter(Boolean) : null,
      notes: form.notes.trim() || null,
    };
    if (canSensitive) {
      payload.expectedDeliveryDate = form.edd || null;
      payload.babyName = form.babyName.trim() || null;
      payload.babyDob = form.babyDob || null;
      payload.babyGender = form.babyGender || null;
    }
    try {
      await apiPatch(`/api/customers/${detail.customer.id}/journey`, payload);
      toast({ title: 'Journey updated', description: `${detail.customer.name} — changes recorded in the audit trail.` });
      await openDetail({ ...rowFromDetail(detail) });
      load();
    } catch (err) {
      toast({ title: 'Could not update journey', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const optOut = async () => {
    if (!detail) return;
    try {
      await apiPost(`/api/customers/${detail.customer.id}/journey`, { action: 'opt_out' });
      toast({ title: 'Opted out', description: `${detail.customer.name} has opted out and the JOURNEY consent was revoked.` });
      setOptOutOpen(false);
      await openDetail(rowFromDetail(detail));
      load();
    } catch (err) {
      toast({ title: 'Could not process opt-out', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const rowFromDetail = (d: JourneyDetail): JourneyListItem => ({
    id: d.journey?.id ?? '', customerId: d.customer.id, code: d.customer.code, name: d.customer.name,
    phone: null, isActive: true, stage: d.journey?.stage ?? 'ANTENATAL', optedOut: d.journey?.optedOut ?? false,
    enrolledAt: d.journey?.enrolledAt ?? '', lastPurchaseAt: null,
    expectedDeliveryDate: null, babyName: null, babyDob: null, babyGender: null,
  });

  const columns: Column<JourneyListItem>[] = [
    {
      key: 'customer', header: 'Customer',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium truncate">{r.name}</p>
          <p className="text-xs text-muted-foreground">{r.code}{r.phone ? ` · ${r.phone}` : ''}</p>
        </div>
      ),
    },
    { key: 'stage', header: 'Stage', render: (r) => <Badge2 tone={r.optedOut ? 'rose' : r.stage === 'COMPLETED' ? 'slate' : 'green'}>{SHORT_STAGE[r.stage] ?? r.stage}</Badge2> },
    { key: 'enrolled', header: 'Enrolled', className: 'hidden sm:table-cell', render: (r) => formatDate(r.enrolledAt, false) },
    { key: 'lastPurchase', header: 'Last purchase', className: 'hidden md:table-cell', render: (r) => formatDate(r.lastPurchaseAt, false) },
    ...(canSensitive ? [
      { key: 'edd', header: 'EDD', className: 'hidden lg:table-cell', render: (r: JourneyListItem) => formatDate(r.expectedDeliveryDate, false) } as Column<JourneyListItem>,
      { key: 'baby', header: 'Baby', className: 'hidden lg:table-cell', render: (r: JourneyListItem) => r.babyName ?? <span className="text-muted-foreground">—</span> } as Column<JourneyListItem>,
    ] : []),
    { key: 'status', header: 'Status', render: (r) => r.optedOut ? <Badge2 tone="rose">opted out</Badge2> : r.isActive ? <Badge2 tone="green">in journey</Badge2> : <Badge2 tone="amber">customer inactive</Badge2> },
  ];

  const stageIndex = (stage: string) => Math.max(0, JOURNEY_STAGES.indexOf(stage as (typeof JOURNEY_STAGES)[number]));

  return (
    <div>
      <PageHeader
        title="Mother & Baby Journey"
        description="Consent-based retail service journey for mother & baby customers."
      />

      {/* Privacy notice */}
      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex items-start gap-2">
        <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
        <span>
          Journey data is collected with customer consent for retail service purposes only. Not medical advice.
          Sensitive details (expected delivery date, baby information) are restricted to authorized staff and every access is logged.
        </span>
      </div>

      {/* Enrollment card */}
      {canManage && (
        <Card className="mb-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2"><Baby className="h-4 w-4" /> Enroll a customer</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Find customer</Label>
                <SearchInput value={pickerQ} onChange={setPickerQ} placeholder="Search by name, phone or code…" />
                {pickerLoading && <p className="text-xs text-muted-foreground">Searching…</p>}
                {pickerResults.length > 0 && (
                  <div className="border rounded-lg divide-y max-h-52 overflow-y-auto bg-card">
                    {pickerResults.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => pickCustomer(r)}
                        className="w-full text-left px-3 py-2 hover:bg-muted/50 text-sm flex justify-between items-center gap-2"
                      >
                        <span className="min-w-0"><span className="font-medium">{r.name}</span> <span className="text-xs text-muted-foreground">{r.code}</span></span>
                        <span className="text-xs text-muted-foreground tabular-nums">{r.phone ?? ''}</span>
                      </button>
                    ))}
                  </div>
                )}
                {selected && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-sm flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-emerald-900">{selected.name} <span className="text-xs text-emerald-800">({selected.code})</span></p>
                      <p className="text-xs text-emerald-800">
                        {selectedJourney?.journey
                          ? `Already enrolled — ${JOURNEY_STAGE_LABELS[selectedJourney.journey.stage] ?? selectedJourney.journey.stage}${selectedJourney.journey.optedOut ? ' · opted out (re-consent will re-enroll)' : ''}`
                          : 'Not enrolled yet.'}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => { setSelected(null); setSelectedJourney(null); }}>Change</Button>
                  </div>
                )}
              </div>
              <div className="space-y-2.5">
                <Label>Consents to record <span className="text-rose-600">*</span></Label>
                <label className="flex items-start gap-2 text-sm rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5 cursor-pointer">
                  <Checkbox checked={chkJourney} onCheckedChange={(v) => setChkJourney(!!v)} className="mt-0.5" />
                  <span>
                    <span className="font-medium">JOURNEY consent (required to enroll)</span>
                    <span className="block text-xs text-muted-foreground">Customer agreed to join the Mother & Baby retail journey.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm rounded-lg border p-2.5 cursor-pointer">
                  <Checkbox checked={chkMarketing} onCheckedChange={(v) => setChkMarketing(!!v)} className="mt-0.5" />
                  <span>
                    <span className="font-medium">MARKETING consent (optional)</span>
                    <span className="block text-xs text-muted-foreground">Promotional messages — required before any marketing SMS/calls.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm rounded-lg border p-2.5 cursor-pointer">
                  <Checkbox checked={chkReminders} onCheckedChange={(v) => setChkReminders(!!v)} className="mt-0.5" />
                  <span>
                    <span className="font-medium">REMINDERS consent (optional)</span>
                    <span className="block text-xs text-muted-foreground">Service reminders such as pickup and reorder nudges.</span>
                  </span>
                </label>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-sm">
                <Label className="text-muted-foreground">Consent source</Label>
                <Select value={enrollSource} onValueChange={(v) => setEnrollSource(v as 'counter' | 'phone' | 'online')}>
                  <SelectTrigger className="w-[150px] bg-background h-9" aria-label="Consent source"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="counter">At counter</SelectItem>
                    <SelectItem value="phone">By phone</SelectItem>
                    <SelectItem value="online">Online</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={enroll} disabled={!selected || !chkJourney || enrolling} className="bg-emerald-600 hover:bg-emerald-700">
                {enrolling ? 'Recording…' : selectedJourney?.journey ? 'Update consents' : 'Enroll with consent'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Report cards */}
      {report && (
        <div className="space-y-3 mb-4">
          <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard title="Enrolled" value={report.enrolled} sub="customers in the journey" icon={<Baby className="h-5 w-5" />} tone="navy" />
            <StatCard title="Active (90 days)" value={report.activeLast90Days} sub="purchased in the last 90 days" icon={<Activity className="h-5 w-5" />} tone="green" />
            <StatCard title="Opted out" value={report.optedOut} sub="consent revoked" icon={<UserMinus className="h-5 w-5" />} tone={report.optedOut > 0 ? 'gold' : 'slate'} />
            <StatCard title="Opt-out rate" value={`${report.optOutRate}%`} sub="opt-outs ÷ enrolled" tone={report.optOutRate > 20 ? 'rose' : 'sky'} />
          </div>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Customers by stage</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {JOURNEY_STAGES.map((s) => {
                const count = report.byStage[s] ?? 0;
                const pct = report.enrolled > 0 ? Math.round((count / report.enrolled) * 100) : 0;
                return (
                  <div key={s} className="rounded-lg border bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">{SHORT_STAGE[s]}</p>
                    <p className="text-xl font-semibold mt-0.5 tabular-nums">{count}</p>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden mt-2">
                      <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1">{JOURNEY_STAGE_LABELS[s]}</p>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Filters + table */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search enrolled customers…" />
        <Select value={stageFilter} onValueChange={(v) => { setStageFilter(v); setPage(1); }}>
          <SelectTrigger className="bg-background" aria-label="Filter by stage"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All stages</SelectItem>
            {JOURNEY_STAGES.map((s) => <SelectItem key={s} value={s}>{JOURNEY_STAGE_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={items} disablePagination
        loading={loading}
        onRowClick={openDetail}
        empty={<EmptyState title="No enrolled customers" description="Customers appear here after they explicitly consent to the Mother & Baby journey." />}
      />
      <PaginationBar page={page} totalPages={totalPages} onPage={setPage} total={total} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />

      {/* ------------------------------ detail dialog ------------------------------ */}
      <FormDialog
        open={!!detail || detailLoading}
        onOpenChange={(o) => { if (!o) setDetail(null); }}
        size="xl"
        icon={<Baby className="h-5 w-5" />}
        title={detail ? `${detail.customer.name} — Journey` : 'Loading journey…'}
        description={detail?.journey ? `Enrolled ${formatDate(detail.journey.enrolledAt, false)} · ${detail.customer.code}` : undefined}
      >
        {detailLoading && !detail && <Loading rows={4} />}
        {detail && !detail.journey && (
          <EmptyState title="Not enrolled" description="This customer has not consented to the journey. Enroll them from the enrollment card above." />
        )}
        {detail?.journey && (
          <div className="space-y-4">
            {detail.journey.optedOut && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 flex items-start gap-2">
                <UserMinus className="h-4 w-4 mt-0.5 shrink-0" />
                <span>This customer has opted out of the journey. JOURNEY consent is revoked — do not collect or use journey data until they re-consent.</span>
              </div>
            )}

            {/* Stage stepper */}
            <div className="flex items-center gap-1 overflow-x-auto pb-1">
              {JOURNEY_STAGES.map((s, i) => {
                const current = stageIndex(detail.journey!.stage);
                const done = i < current;
                const active = i === current;
                return (
                  <React.Fragment key={s}>
                    {i > 0 && <div className={`h-0.5 flex-1 min-w-3 ${done ? 'bg-emerald-500' : 'bg-muted'}`} />}
                    <div className="flex flex-col items-center gap-1 min-w-fit">
                      {done ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : active ? <Circle className="h-5 w-5 text-emerald-600 fill-emerald-600" /> : <Circle className="h-5 w-5 text-muted-foreground/40" />}
                      <span className={`text-[11px] whitespace-nowrap ${active ? 'font-semibold text-emerald-700' : done ? 'text-emerald-700' : 'text-muted-foreground'}`}>{SHORT_STAGE[s]}</span>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Edit form */}
            {canJourney ? (
              <div className="rounded-lg border p-3 space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Stage">
                    <Select value={form.stage} onValueChange={(v) => setForm({ ...form, stage: v })}>
                      <SelectTrigger className="bg-background" aria-label="Journey stage"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {JOURNEY_STAGES.map((s) => <SelectItem key={s} value={s}>{JOURNEY_STAGE_LABELS[s]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Interests" hint="Comma-separated, e.g. diapers, wipes, feeding">
                    <Input value={form.interests} onChange={(e) => setForm({ ...form, interests: e.target.value })} placeholder="diapers, wipes, feeding" />
                  </Field>
                </div>

                {canSensitive ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-3">
                    <p className="text-xs font-medium text-amber-900 flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" /> Sensitive details — access is logged</p>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <Field label="Expected delivery date">
                        <Input type="date" value={form.edd} onChange={(e) => setForm({ ...form, edd: e.target.value })} />
                      </Field>
                      <Field label="Baby's date of birth">
                        <Input type="date" value={form.babyDob} onChange={(e) => setForm({ ...form, babyDob: e.target.value })} />
                      </Field>
                      <Field label="Baby's name">
                        <Input value={form.babyName} onChange={(e) => setForm({ ...form, babyName: e.target.value })} placeholder="e.g. Baby Abena" />
                      </Field>
                      <Field label="Baby's gender">
                        <Select value={form.babyGender || 'undisclosed-select'} onValueChange={(v) => setForm({ ...form, babyGender: v === 'undisclosed-select' ? '' : v })}>
                          <SelectTrigger className="bg-background" aria-label="Baby gender"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="undisclosed-select">Not recorded</SelectItem>
                            <SelectItem value="girl">Girl</SelectItem>
                            <SelectItem value="boy">Boy</SelectItem>
                            <SelectItem value="undisclosed">Undisclosed</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border bg-muted/30 p-3 flex items-center gap-2 text-sm text-muted-foreground">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span className="flex flex-wrap items-center gap-1.5">
                      Expected delivery date, baby name, date of birth and gender are
                      <Badge2 tone="slate">restricted</Badge2> — you do not have permission to view or edit them.
                    </span>
                  </div>
                )}

                <Field label="Notes">
                  <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Service preferences, communication notes (non-medical)…" />
                </Field>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  {!detail.journey.optedOut ? (
                    <Button variant="outline" className="text-rose-700 border-rose-200 hover:bg-rose-50" onClick={() => setOptOutOpen(true)}>
                      <UserMinus className="h-4 w-4 mr-1" /> Opt out
                    </Button>
                  ) : <span />}
                  <Button onClick={saveJourney} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700">
                    {saving ? 'Saving…' : 'Save journey'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
                Stage: <strong>{JOURNEY_STAGE_LABELS[detail.journey.stage] ?? detail.journey.stage}</strong>.
                {detail.journey.interests.length > 0 && <> Interests: {detail.journey.interests.join(', ')}.</>}
                Only staff with journey management permission can edit this record.
              </div>
            )}

            {/* Timeline */}
            <div>
              <p className="text-sm font-medium mb-2">Timeline</p>
              {detail.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">No events recorded.</p>
              ) : (
                <ol className="border-l-2 border-muted ml-2 space-y-3 max-h-72 overflow-y-auto pl-4">
                  {detail.events.map((e) => (
                    <li key={e.id} className="relative">
                      <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge2 tone={
                          e.eventType === 'ENROLLED' ? 'green'
                            : e.eventType === 'OPT_OUT' ? 'rose'
                            : e.eventType === 'STAGE_CHANGE' ? 'sky'
                            : e.eventType === 'CONSENT_CHANGE' ? 'amber'
                            : 'slate'
                        }>{e.eventType.replaceAll('_', ' ').toLowerCase()}</Badge2>
                        <span className="text-xs text-muted-foreground">{formatDate(e.createdAt)}{e.createdBy ? ` · ${e.createdBy}` : ''}</span>
                      </div>
                      {e.note && <p className="text-sm mt-0.5">{e.note}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {!detail.canViewSensitive && (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                Sensitive fields were hidden from this response ({(detail.journey.hiddenFields ?? []).length} field{detail.journey.hiddenFields?.length === 1 ? '' : 's'}).
              </p>
            )}
          </div>
        )}
      </FormDialog>

      <ConfirmOptOut open={optOutOpen} onOpenChange={setOptOutOpen} onConfirm={optOut} name={detail?.customer.name ?? ''} />
    </div>
  );
}

function ConfirmOptOut({ open, onOpenChange, onConfirm, name }: {
  open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void | Promise<void>; name: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!busy) onOpenChange(o); }}
      title="Opt out of the journey?"
      description={`${name} will be marked as opted out and the JOURNEY consent will be revoked with a timestamp. Marketing and reminder consents are unchanged.`}
    >
      <div className="flex justify-end gap-2 mt-2">
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); onOpenChange(false); } finally { setBusy(false); } }}
        >
          {busy ? 'Processing…' : 'Confirm opt-out'}
        </Button>
      </div>
    </FormDialog>
  );
}
