'use client';
// Repent Enterprise — Official Sheets dialog (Task 80 + follow-ups).
// TWO official documents, one flow: the filled Products & Inventory Sheet
// (live catalogue figures) and the BLANK Stock-Take Sheet (numbered lines
// for listing products by hand — the onboarding form when the system is
// handed to the proprietor and the shelves must be captured first).
// Since the owner's review, every generated PDF is PREVIEWED HERE before
// anything downloads — nothing saves automatically any more.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useRef, useState } from 'react';
import { apiGet, qs, errorMessage } from '@/lib/api-client';
import { useApp, can } from '@/components/app/store';
import { FormDialog } from '@/components/app/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import {
  buildInventorySheetPdf,
  buildBlankInventorySheetPdf,
  fetchSheetLogos,
  sheetFilename,
  blankSheetFilename,
  BLANK_LINES,
  type InventorySheetData,
  type BlankSheetData,
} from './inventory-sheet-pdf';
import { ArrowLeft, ClipboardList, Download, FileText, Loader2, ScrollText } from 'lucide-react';

type SheetMode = 'catalogue' | 'blank';
type SheetPreview = { url: string; filename: string; bytes: number; reference: string; mode: SheetMode };

export function InventorySheetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, branches } = useApp();
  const { toast } = useToast();
  const multiBranch = !user?.branchId && branches.length > 1;
  const [mode, setMode] = useState<SheetMode>('catalogue');
  const [branchId, setBranchId] = useState('all');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const previewRef = useRef<SheetPreview | null>(null);

  const adopt = (next: SheetPreview) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.url);
    previewRef.current = next;
    setPreview(next);
  };
  const dropPreview = () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.url);
    previewRef.current = null;
    setPreview(null);
  };

  // Closing the dialog must never leak the blob URL — and reopening starts
  // fresh at the options step.
  useEffect(() => {
    if (open) return;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.url);
    previewRef.current = null;
    setPreview(null);
    setBusy(false);
  }, [open]);
  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.url);
  }, []);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const logos = await fetchSheetLogos();
      if (mode === 'blank') {
        const data = await apiGet<BlankSheetData>('/api/inventory/sheet?empty=true');
        const doc = await buildBlankInventorySheetPdf(data, logos);
        const blob = doc.output('blob') as Blob;
        adopt({
          url: URL.createObjectURL(blob),
          filename: blankSheetFilename(data.org.legalName || data.org.name, data.generatedAt),
          bytes: blob.size,
          reference: data.reference,
          mode,
        });
        toast({
          title: 'Blank stock-take sheet ready',
          description: `${BLANK_LINES} numbered blank lines — review the preview below, then download it.`,
        });
      } else {
        const data = await apiGet<InventorySheetData>(
          `/api/inventory/sheet${qs({ branchId: branchId === 'all' ? '' : branchId, inStockOnly })}`,
        );
        if (!data.groups?.length) {
          toast({
            title: 'Nothing to list',
            description: 'No active products match this scope — the catalogue may be empty.',
            variant: 'destructive',
          });
          return;
        }
        const doc = await buildInventorySheetPdf(data, logos);
        const blob = doc.output('blob') as Blob;
        adopt({
          url: URL.createObjectURL(blob),
          filename: sheetFilename(data.org.legalName || data.org.name, data.generatedAt),
          bytes: blob.size,
          reference: data.reference,
          mode,
        });
        toast({
          title: 'Official sheet ready',
          description: `${data.summary.products} products · ${data.org.currencySymbol ?? 'GH₵'} ${(data.summary.value / 100).toLocaleString('en-GH')} in stock — review the preview below, then download it (Ref ${data.reference}).`,
        });
      }
    } catch (err) {
      toast({ title: 'Could not generate the sheet', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    const p = previewRef.current;
    if (!p) return;
    const a = document.createElement('a');
    a.href = p.url;
    a.download = p.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const typeCard = (
    value: SheetMode,
    icon: React.ReactNode,
    title: string,
    desc: string,
  ) => (
    <button
      type="button"
      onClick={() => setMode(value)}
      disabled={busy}
      aria-pressed={mode === value}
      className={`rounded-xl border p-4 text-left transition ${
        mode === value
          ? 'border-gold-500 bg-gold-50 ring-2 ring-gold-500/40 dark:bg-gold-950/40'
          : 'hover:bg-muted/60'
      }`}
    >
      <div className="flex items-center gap-2">
        {icon}
        <span className="font-semibold">{title}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{desc}</p>
    </button>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!busy) onOpenChange(o); }}
      size={preview ? 'full' : undefined}
      title={preview
        ? (mode === 'blank' ? 'Blank Stock-Take Sheet — preview' : 'Official Products & Inventory Sheet — preview')
        : 'Official Sheets (PDF)'}
      description={preview
        ? 'Review the document below — it downloads only when you press the Download button.'
        : 'Two branded A4 documents: the official catalogue sheet with live figures, or a blank stock-take sheet for listing products by hand. Every document is previewed here first — nothing downloads until you ask.'}
      icon={<ScrollText className="h-5 w-5" />}
      tone="gold"
      footer={preview ? (
        <>
          <Button variant="outline" onClick={dropPreview} disabled={busy}>
            <ArrowLeft className="h-4 w-4 mr-1.5" />
            Back
          </Button>
          <Button onClick={download} className="bg-navy-800 hover:bg-navy-900 text-white">
            <Download className="h-4 w-4 mr-1.5" />
            Download PDF
          </Button>
        </>
      ) : (
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button
            onClick={() => { void generate(); }}
            disabled={busy}
            className="bg-navy-800 hover:bg-navy-900 text-white"
          >
            {busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <ScrollText className="h-4 w-4 mr-1.5" />}
            {busy ? 'Generating…' : mode === 'blank' ? 'Generate blank sheet' : 'Generate PDF'}
          </Button>
        </>
      )}
    >
      {preview ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground break-all">{preview.filename}</span>
            <span className="shrink-0">{(preview.bytes / 1024 / 1024).toFixed(2)} MB · Ref {preview.reference}</span>
          </div>
          <iframe
            title="Sheet PDF preview"
            src={`${preview.url}#toolbar=0`}
            className="h-[62vh] w-full rounded-lg border bg-white"
          />
          <p className="text-xs text-muted-foreground">
            If your browser shows an empty frame, press the Download button — the file itself is fine.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {typeCard(
              'catalogue',
              <FileText className="h-4 w-4 text-gold-700" />,
              'Catalogue sheet',
              'Every active product with live prices and stock on hand, grouped by category — with summary figures and sign-off lines.',
            )}
            {typeCard(
              'blank',
              <ClipboardList className="h-4 w-4 text-gold-700" />,
              'Blank stock-take sheet',
              `${BLANK_LINES} numbered lines to list products by hand — for capturing everything on the shelves before it is entered into the system.`,
            )}
          </div>

          {mode === 'catalogue' ? (
            <>
              {multiBranch && (
                <div className="space-y-1.5">
                  <Label htmlFor="sheet-branch">Stock scope</Label>
                  <Select value={branchId} onValueChange={setBranchId} disabled={busy}>
                    <SelectTrigger id="sheet-branch" className="bg-background" aria-label="Stock scope">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All branches & warehouses</SelectItem>
                      {branches.map((b) => (
                        <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    All locations incl. the central warehouse, or one branch only — the sheet states its scope.
                  </p>
                </div>
              )}

              <div className="flex items-start justify-between gap-4 rounded-lg border bg-card p-3.5">
                <div>
                  <Label htmlFor="sheet-instock" className="cursor-pointer">Only items currently in stock</Label>
                  <p className="text-xs text-muted-foreground mt-1">
                    Leave off to list the complete catalogue — out-of-stock lines are marked in the status column.
                  </p>
                </div>
                <Switch id="sheet-instock" checked={inStockOnly} onCheckedChange={setInStockOnly} disabled={busy} />
              </div>
            </>
          ) : (
            <div className="rounded-lg border bg-card p-3.5 text-xs text-muted-foreground">
              No stock data is needed — the sheet prints {BLANK_LINES} empty numbered lines under the same official
              branding. The proprietor or a staff member walks the shelves, writes one product per line, and the
              completed sheet becomes the checklist for setting up the products in the system.
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            Both documents carry the REPENT ENTERPRISE emblem, a document reference, the generation timestamp
            (Ghana time) and sign-off lines — ready to print or share as official documents.
          </p>
        </div>
      )}
    </FormDialog>
  );
}

/** The header button for the Products module — visible to staff who can see stock. */
export function InventorySheetButton() {
  const { user } = useApp();
  const [open, setOpen] = useState(false);
  const allowed = can(user, 'inventory.view');
  if (!allowed) return null;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="border-gold-500/70 text-gold-800 hover:bg-gold-50 hover:text-gold-900"
        title="Generate the official branded sheet PDFs — the catalogue sheet or a blank stock-take sheet"
      >
        <ScrollText className="h-4 w-4" />
        <span className="hidden sm:inline">Official sheets (PDF)</span>
        <span className="sm:hidden">Sheets PDF</span>
      </Button>
      <InventorySheetDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
