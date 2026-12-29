'use client';
// Repent Enterprise — Official Products & Inventory Sheet dialog (Task 80).
// Generates the branded, print-ready A4 PDF of the full catalogue with
// quantities on hand — for the proprietor to print, file or share.
// Developed and Powered by KINGSTECH PLC.
import React, { useState } from 'react';
import { apiGet, qs, errorMessage } from '@/lib/api-client';
import { useApp, can } from '@/components/app/store';
import { FormDialog } from '@/components/app/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { downloadInventorySheetPdf, type InventorySheetData } from './inventory-sheet-pdf';
import { Loader2, ScrollText } from 'lucide-react';

export function InventorySheetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, branches } = useApp();
  const { toast } = useToast();
  const multiBranch = !user?.branchId && branches.length > 1;
  const [branchId, setBranchId] = useState('all');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    try {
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
      await downloadInventorySheetPdf(data);
      toast({
        title: 'Official sheet ready',
        description: `${data.summary.products} products · ${data.org.currencySymbol ?? 'GH₵'} ${(data.summary.value / 100).toLocaleString('en-GH')} in stock — downloaded as a print-ready PDF (Ref ${data.reference}).`,
      });
      onOpenChange(false);
    } catch (err) {
      toast({ title: 'Could not generate the sheet', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!busy) onOpenChange(o); }}
      title="Official Products & Inventory Sheet"
      description="A branded A4 PDF of the full catalogue with quantities on hand — grouped by category, with summary figures and a certification block. Generated live, so every figure is accurate at the moment of issue."
      icon={<ScrollText className="h-5 w-5" />}
      tone="gold"
      footer={(
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button
            onClick={() => { void generate(); }}
            disabled={busy}
            className="bg-navy-800 hover:bg-navy-900 text-white"
          >
            {busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <ScrollText className="h-4 w-4 mr-1.5" />}
            {busy ? 'Generating…' : 'Generate PDF'}
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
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

        <p className="text-xs text-muted-foreground">
          The document carries the REPENT ENTERPRISE emblem, a document reference, the generation
          timestamp (Ghana time), live stock figures and sign-off lines — ready to print or share as
          the official list of available products.
        </p>
      </div>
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
        title="Generate the official branded Products & Inventory Sheet (PDF)"
      >
        <ScrollText className="h-4 w-4" />
        <span className="hidden sm:inline">Official sheet (PDF)</span>
        <span className="sm:hidden">Sheet PDF</span>
      </Button>
      <InventorySheetDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
