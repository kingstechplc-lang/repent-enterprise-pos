'use client';
// Repent Enterprise — integrations: HONEST status of external provider
// integrations. No credentials exist in this deployment, so each provider shows
// NOT_CONFIGURED with the environment variables it needs. Nothing pretends to
// be connected; no live calls are made until credentials are provided and
// verified. Accounting export needs no credentials — CSV exports ship with the
// Reports module.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import { apiGet, errorMessage } from '@/lib/api-client';
import { useApp } from '../app/store';
import { PageHeader, Loading, EmptyState, Badge2 } from '../app/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Plug, CreditCard, MessageSquare, Mail, Calculator, ShieldQuestion, ExternalLink } from 'lucide-react';

type Provider = {
  key: string; name: string; purpose: string;
  status: 'NOT_CONFIGURED' | 'CONFIGURED';
  configured: boolean;
  requiredVars: string[]; missingVars: string[];
};

type IntegrationsData = {
  providers: Provider[];
  accountingExport: Provider & { note: string };
  channels: { smsProvider: string | null; whatsappProvider: string | null; emailProvider: string | null; digitalReceiptsEnabled: boolean };
  note: string;
};

const ICONS: Record<string, React.ReactNode> = {
  payment_gateway: <CreditCard className="h-5 w-5" />,
  sms: <MessageSquare className="h-5 w-5" />,
  whatsapp: <MessageSquare className="h-5 w-5" />,
  email: <Mail className="h-5 w-5" />,
  accounting_export: <Calculator className="h-5 w-5" />,
};

export default function IntegrationsModule() {
  const { setView } = useApp();
  const { toast } = useToast();
  const [data, setData] = useState<IntegrationsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancel = false;
    apiGet<IntegrationsData>('/api/integrations')
      .then((d) => { if (!cancel) setData(d); })
      .catch(() => {
        if (!cancel) {
          setData(null);
          toast({ title: 'Could not load integrations', description: 'Please refresh.', variant: 'destructive' });
        }
      })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
     
  }, []);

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
        description="External provider connections. Status is reported honestly — nothing is marked connected until credentials are verified."
      />

      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-4 text-sm text-muted-foreground flex gap-2">
        <ShieldQuestion className="h-4 w-4 mt-0.5 shrink-0" />
        <span>{data.note}</span>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {data.providers.map((p) => (
          <Card key={p.key}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-muted-foreground">{ICONS[p.key] ?? <Plug className="h-5 w-5" />}</span>
                  <span className="truncate">{p.name}</span>
                </span>
                <Badge2 tone={p.configured ? 'green' : 'slate'}>{p.configured ? 'configured' : 'not configured'}</Badge2>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">{p.purpose}</p>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">Required environment variables</p>
                <ul className="space-y-1">
                  {p.requiredVars.map((v) => (
                    <li key={v} className="flex items-center gap-2 text-sm">
                      <code className="font-mono text-xs bg-muted px-1.5 py-0.5 rounded">{v}</code>
                      {p.missingVars.includes(v)
                        ? <span className="text-xs text-rose-600">missing</span>
                        : <span className="text-xs text-emerald-600">set</span>}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-xs text-muted-foreground">
                Configure provider credentials via environment variables to enable. The adapter boundary is implemented; no live calls are made until credentials are verified.
              </p>
            </CardContent>
          </Card>
        ))}

        <Card className="md:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">{ICONS.accounting_export}</span>
                {data.accountingExport.name}
              </span>
              <Badge2 tone="green">available</Badge2>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{data.accountingExport.purpose}</p>
            <p className="text-sm">{data.accountingExport.note}</p>
            <div>
              <Button variant="outline" onClick={() => setView('reports')}>
                <ExternalLink className="h-4 w-4 mr-1" /> Open Reports &amp; exports
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
