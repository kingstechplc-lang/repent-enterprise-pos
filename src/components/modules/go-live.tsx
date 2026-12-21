'use client';
// Repent Enterprise — STAGE 9 Go-Live Readiness (admin-only): the owner's live
// launch checklist. Reads /api/readiness (which reports env + DB state
// honestly — set/unset, never values) and renders each check with what it
// arms, its honest current state, and the exact owner steps to get ready.
// This is the self-serve face of the roadmap's "owner actions carried" list
// that accumulated across tasks — one screen replaces a dozen notes.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, errorMessage } from '@/lib/api-client';
import { useApp } from '../app/store';
import { PageHeader, Loading, EmptyState, Badge2 } from '../app/shared';
import { findNavItem } from '../app/nav';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  Rocket, RefreshCw, CircleCheck, Wrench, Info, BookOpen, ExternalLink,
  CreditCard, MessageSquare, Globe, ShoppingBag, Building2, ShieldCheck,
} from 'lucide-react';

type ReadinessStatus = 'READY' | 'ACTION' | 'INFO';

type ReadinessCheck = {
  id: string;
  title: string;
  arms: string;
  status: ReadinessStatus;
  detail: string;
  how: string[];
  openView?: string;
};

type ReadinessGroup = {
  id: string;
  title: string;
  blurb: string;
  checks: ReadinessCheck[];
};

type ReadinessData = {
  generatedAt: string;
  summary: { ready: number; action: number; info: number; total: number; actionTitles: string[] };
  groups: ReadinessGroup[];
};

const GROUP_ICONS: Record<string, React.ReactNode> = {
  money: <CreditCard className="h-5 w-5" />,
  messaging: <MessageSquare className="h-5 w-5" />,
  domain: <Globe className="h-5 w-5" />,
  shop: <ShoppingBag className="h-5 w-5" />,
  org: <Building2 className="h-5 w-5" />,
  staff: <ShieldCheck className="h-5 w-5" />,
};

const STATUS_BADGE: Record<ReadinessStatus, { tone: 'green' | 'amber' | 'sky'; label: string; icon: React.ReactNode }> = {
  READY: { tone: 'green', label: 'ready', icon: <CircleCheck className="h-3 w-3" /> },
  ACTION: { tone: 'amber', label: 'your action', icon: <Wrench className="h-3 w-3" /> },
  INFO: { tone: 'sky', label: 'information', icon: <Info className="h-3 w-3" /> },
};

function viewLabel(key: string): string {
  return findNavItem(key)?.label ?? key;
}

export default function GoLiveModule() {
  const { setView } = useApp();
  const { toast } = useToast();
  const [data, setData] = useState<ReadinessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // mount-once load — setState only from async callbacks (no cascading renders)
  useEffect(() => {
    let cancel = false;
    apiGet<ReadinessData>('/api/readiness')
      .then((d) => { if (!cancel) setData(d); })
      .catch((err) => {
        if (!cancel) toast({ title: 'Could not load readiness', description: errorMessage(err), variant: 'destructive' });
      })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    apiGet<ReadinessData>('/api/readiness')
      .then((d) => setData(d))
      .catch((err) => toast({ title: 'Could not refresh readiness', description: errorMessage(err), variant: 'destructive' }))
      .finally(() => setRefreshing(false));
  }, [toast]);

  if (loading) return <Loading rows={6} />;
  if (!data) {
    return (
      <div>
        <PageHeader title="Go-Live Readiness" />
        <EmptyState title="Readiness unavailable" description="Could not load the launch checklist. Please refresh." />
      </div>
    );
  }

  const { summary } = data;

  return (
    <div>
      <PageHeader
        title="Go-Live Readiness"
        description="Your live launch checklist — every capability the system can arm for you, with its honest current state."
        actions={
          <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing} className="flex items-center gap-1.5">
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      {/* honest framing — the system runs today; this is about arming the rest */}
      <div className="mb-4 rounded-lg border bg-card p-4 text-sm text-muted-foreground flex gap-2 items-start">
        <Rocket className="h-4 w-4 mt-0.5 shrink-0" />
        <span>
          The POS and the online shop are live and selling today. This screen shows what is fully armed and what still
          needs your keys, your domain, or your real details — statuses are read live from the deployment; secrets are
          never shown, only whether they are set. {summary.action > 0
            ? `${summary.action} item${summary.action === 1 ? ' needs' : 's need'} your action (below).`
            : 'Nothing needs your action right now.'}
        </span>
      </div>

      {/* summary strip */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryTile label="Ready" value={summary.ready} sub={`of ${summary.total} checks`} tone="green" />
        <SummaryTile label="Needs your action" value={summary.action} sub={summary.actionTitles.slice(0, 2).join(' · ') || 'all clear'} tone="amber" />
        <SummaryTile label="Information" value={summary.info} sub="read-only status" tone="sky" />
      </div>

      {/* groups */}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.groups.map((g) => (
          <Card key={g.id} className="flex flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <span className="text-muted-foreground">{GROUP_ICONS[g.id] ?? <Rocket className="h-5 w-5" />}</span>
                <span className="flex-1">{g.title}</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground">{g.blurb}</p>
            </CardHeader>
            <CardContent className="divide-y divide-border flex-1">
              {g.checks.map((c) => (
                <div key={c.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm min-w-0 flex-1">{c.title}</span>
                    <Badge2 tone={STATUS_BADGE[c.status].tone}>
                      <span className="inline-flex items-center gap-1">{STATUS_BADGE[c.status].icon}{STATUS_BADGE[c.status].label}</span>
                    </Badge2>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{c.arms}</p>
                  <p className="text-sm mt-1.5">{c.detail}</p>
                  {c.how.length > 0 && (
                    <details className="mt-2 group">
                      <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground select-none">
                        How to get ready
                      </summary>
                      <ol className="mt-2 space-y-1.5 list-decimal list-inside text-xs text-muted-foreground bg-muted/40 rounded-md p-3">
                        {c.how.map((h, i) => <li key={i}>{h}</li>)}
                      </ol>
                    </details>
                  )}
                  {c.openView && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2 h-7 text-xs"
                      onClick={() => setView(c.openView!)}
                    >
                      <ExternalLink className="h-3 w-3 mr-1" /> Open {viewLabel(c.openView)}
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        ))}

        {/* the handover pack pointer */}
        <Card className="lg:col-span-2 border-dashed">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-muted-foreground" /> The Owner&rsquo;s Handbook (Stage 10 handover pack)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              Everything on this screen — plus the daily/weekly/monthly routines, the purchase-credit rules that
              protect your money, your customers&rsquo; privacy rights, backups &amp; restore, and troubleshooting — is
              written down in <span className="font-medium">docs/OWNER-HANDBOOK.md</span> in the GitHub repository
              (kingstechplc-lang/repent-enterprise-pos), alongside the staff guide and the deployment guide.
            </p>
            <p className="text-xs text-muted-foreground">
              Start there if you are ever unsure what a lever does — it documents every module in the sidebar with the
              owner&rsquo;s view of each.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SummaryTile({ label, value, sub, tone }: {
  label: string; value: number; sub: string; tone: 'green' | 'amber' | 'sky';
}) {
  const cls =
    tone === 'green'
      ? 'border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
      : tone === 'amber'
        ? 'border-amber-200 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-900 text-amber-700 dark:text-amber-300'
        : 'border-sky-200 bg-sky-50 dark:bg-sky-950/40 dark:border-sky-900 text-sky-700 dark:text-sky-300';
  return (
    <div className={`rounded-xl border p-4 min-w-0 ${cls}`}>
      <p className="text-xs font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-2xl font-semibold mt-1 tabular-nums">{value}</p>
      <p className="text-xs mt-1 opacity-80 truncate">{sub}</p>
    </div>
  );
}
