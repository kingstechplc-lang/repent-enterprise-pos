'use client';
// Repent Enterprise — hosted-checkout return handler: when the cashier comes
// back from Paystack's secure page (?payref=REFERENCE), the result is verified
// SERVER-SIDE (the status endpoint re-checks with Paystack before anything is
// shown) and the completed sale's receipt is offered for printing.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { apiGet, errorMessage } from '@/lib/api-client';
import { formatMoney } from '@/lib/money';
import { printReceipt } from '@/lib/print-receipt';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import { kickCashDrawer, printReceiptRaw, usePrinterConfig } from '@/lib/peripherals/printer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { GradientHeader } from './shared';
import { Banknote, CheckCircle2, Printer, ShieldCheck, XCircle } from 'lucide-react';

type ReturnState =
  | { phase: 'checking' }
  | { phase: 'error'; message: string }
  | {
      phase: 'done';
      status: string;
      failureReason: string | null;
      amount: number;
      reference: string;
      saleCode: string | null;
      sale: any | null; // full receipt payload when successful
      queuedForCentralPrinting: boolean;
    };

export function GatewayReturn() {
  const [pcfg] = usePrinterConfig();
  const { toast } = useToast();
  const [state, setState] = useState<ReturnState | null>(null);
  const [printing, setPrinting] = useState(false);
  // Captured ONCE per mount: the URL is scrubbed while processing, so reading it
  // again on later renders would drop the reference and vanish the dialog.
  const [reference] = useState<string | null>(() =>
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('payref') : null
  );

  useEffect(() => {
    if (!reference) return;
    let cancelled = false;
    setState({ phase: 'checking' });
    apiGet<any>(`/api/payments/paystack/status/${encodeURIComponent(reference)}?source=redirect`)
      .then((st) => {
        if (cancelled) return;
        setState({
          phase: 'done',
          status: st.status,
          failureReason: st.failureReason ?? null,
          amount: st.amount,
          reference: st.reference ?? reference,
          saleCode: st.saleCode ?? null,
          sale: st.sale ?? null,
          queuedForCentralPrinting: !!st.queuedForCentralPrinting,
        });
      })
      .catch((err) => { if (!cancelled) setState({ phase: 'error', message: errorMessage(err) }); });
    // Clean the URL so a refresh doesn't re-trigger the dialog.
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('payref');
      window.history.replaceState({}, '', url.toString());
    } catch { /* ignore */ }
    return () => { cancelled = true; };
  }, [reference]);

  if (!reference || !state) return null;
  const sale = state.phase === 'done' ? state.sale : null;
  const onPrint = async () => {
    if (!sale) return;
    if (pcfg.method === 'browser') { printReceipt(); return; }
    setPrinting(true);
    try {
      const out = await printReceiptRaw(sale, pcfg, sale.org?.currencySymbol);
      if (!out.ok) toast({ title: 'Receipt printer', description: out.message, variant: 'destructive' });
    } finally { setPrinting(false); }
  };

  const close = () => {
    setState(null);
    try { sessionStorage.removeItem('psk_pending_return'); } catch { /* ignore */ }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-sm flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
        <GradientHeader
          title="Online payment result"
          icon={<ShieldCheck className="h-5 w-5" />}
          tone="green"
          description={state.phase === 'checking' ? <>Verifying with Paystack…</> : <>{state.phase === 'done' && state.reference ? <>Ref <span className="font-semibold text-white">{state.reference}</span></> : null}</>}
        />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 pt-4 pb-6" style={{ scrollbarWidth: 'thin' }}>
          {state.phase === 'checking' && (
            <p className="py-6 text-center text-sm text-muted-foreground">Checking the payment with Paystack — sales only complete after server-side verification.</p>
          )}
          {state.phase === 'error' && (
            <p className="py-6 text-center text-sm text-rose-700">{state.message}</p>
          )}
          {state.phase === 'done' && state.status === 'successful' && sale && (
            <>
              <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                <span>Payment of <strong>{formatMoney(state.amount)}</strong> verified by Paystack. Sale <strong>{sale.code}</strong> completed.</span>
              </div>
              <div id="receipt-print" className="receipt-print text-xs font-mono bg-white text-slate-900 border rounded-lg p-4 mx-auto" style={{ maxWidth: `${pcfg.paper}mm` }}>
                <div className="text-center">
                  <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="mx-auto mb-1.5 h-12 w-auto" />
                  <p className="font-bold text-sm">{sale.org.name}</p>
                  <p>{sale.storefront ? `${sale.storefront.name} — ` : ''}{sale.branch.name}</p>
                  <p>Receipt: {sale.code}</p>
                  <p>{new Date(sale.createdAt).toLocaleString('en-GB')}</p>
                  <p>Cashier: {sale.user.name}</p>
                  <p>Customer: {sale.customer?.name ?? 'Walk-in'}</p>
                </div>
                <div className="border-t border-dashed my-2" />
                <table className="w-full">
                  <tbody>
                    {sale.lines.map((l: any) => (
                      <tr key={l.id}>
                        <td className="py-0.5">{l.productName}
                          <span className="block text-[10px] text-slate-500">{l.qty} × {formatMoney(l.unitPrice)}</span>
                        </td>
                        <td className="py-0.5 text-right align-top whitespace-nowrap">{formatMoney(l.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="border-t border-dashed my-2" />
                <div className="space-y-0.5">
                  <div className="flex justify-between font-bold text-sm"><span>TOTAL</span><span>{formatMoney(sale.total)}</span></div>
                  {sale.payments.map((p: any) => (
                    <div key={p.id} className="flex justify-between">
                      <span>{p.method === 'MOMO' ? 'Mobile Money' : p.method === 'CARD' ? 'Card' : p.method}{p.gatewayPaymentId ? ' — Paystack ✓' : ''}</span>
                      <span>{formatMoney(p.amount)}</span>
                    </div>
                  ))}
                  {sale.pointsEarned > 0 && <div className="flex justify-between"><span>Loyalty earned</span><span>{sale.pointsEarned} pts</span></div>}
                </div>
                <div className="border-t border-dashed my-2" />
                <p className="text-center italic text-[10px]">Thank you for shopping with us!</p>
                {customFooterLines(sale.org.receiptFooter).map((l: string) => (
                  <div key={l} className="text-center text-[10px]">{l}</div>
                ))}
                <div className="pt-0.5 text-center text-[10px] font-medium">{BRAND_CREDIT}</div>
              </div>
            </>
          )}
          {state.phase === 'done' && state.status !== 'successful' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
                <XCircle className="h-4 w-4 shrink-0" aria-hidden />
                <span>Payment <strong>{state.status}</strong>{state.saleCode ? <> for sale <strong>{state.saleCode}</strong></> : null} — nothing was completed.</span>
              </div>
              {state.failureReason && <p className="text-xs text-muted-foreground">Reason: {state.failureReason}</p>}
              <p className="text-xs text-muted-foreground">
                The sale stays unpaid. From the POS, open &ldquo;Online payments pending&rdquo; to retry the payment or void the sale.
              </p>
            </div>
          )}
        </div>
        <div className="shrink-0 border-t bg-muted/60 px-5 sm:px-6 py-4">
          <DialogFooter>
            {pcfg.method !== 'browser' && sale && (
              <Button variant="outline" disabled={printing} title="Open the cash drawer through the printer"
                onClick={() => { void kickCashDrawer(pcfg).then((out) => { if (!out.ok) toast({ title: 'Cash drawer', description: out.message, variant: 'destructive' }); }); }}
              >
                <Banknote className="h-4 w-4 mr-2" />Drawer
              </Button>
            )}
            {sale && (
              <Button variant="outline" disabled={printing} onClick={() => { void onPrint(); }}>
                <Printer className="h-4 w-4 mr-2" />{printing ? 'Sending…' : pcfg.method === 'browser' ? 'Print receipt' : 'Print thermal copy'}
              </Button>
            )}
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={close}>Done</Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
