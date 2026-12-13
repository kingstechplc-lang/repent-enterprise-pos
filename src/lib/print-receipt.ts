/**
 * Print only the on-screen receipt (element with id="receipt-print").
 *
 * Why not pure CSS? The legacy approach (hide everything with
 * `visibility: hidden`, then absolutely/fixed-position the receipt at the
 * page origin) cannot fragment: Chromium clips and repeats
 * absolutely-positioned content that is taller than one printed page, so
 * long receipts print truncated with the tail missing. This helper instead
 * clones the receipt into a clean body-level host laid out in normal flow,
 * which paginates correctly across pages. The on-screen UI is untouched,
 * and Ctrl+P keeps falling back to the legacy CSS rules.
 *
 * Used by the back-office reprint flows (sale detail, refund receipt,
 * returns). The POS checkout keeps the global 80 mm thermal rules.
 */
const HOST_ID = 'receipt-print-host';
const STYLE_ID = 'receipt-print-host-style';

export function printReceipt(): void {
  if (typeof window === 'undefined') return;
  const src = document.getElementById('receipt-print');
  if (!src) {
    window.print();
    return;
  }

  // Inject the host stylesheet once. Specificity (id + id) and !important
  // let it override every legacy #receipt-print print rule, including the
  // global thermal ones in globals.css.
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${HOST_ID} { display: none; }
      @media print {
        html, body { overflow: visible !important; position: static !important; height: auto !important; }
        body.receipt-printing > *:not(#${HOST_ID}) { display: none !important; }
        #${HOST_ID} { display: block !important; }
        /* Same blank-sheet guard as printSheet: globals.css hides body * in
           print; keep the host tree visible regardless of legacy rules. */
        #${HOST_ID}, #${HOST_ID} * { visibility: visible !important; }
        #${HOST_ID} > #receipt-print {
          position: static !important;
          left: auto !important;
          top: auto !important;
          width: 100% !important;
          max-width: none !important;
          max-height: none !important;
          overflow: visible !important;
          margin: 0 !important;
          padding: 0 !important;
          border: none !important;
          box-shadow: none !important;
          border-radius: 0 !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  // Clone the receipt into the body-level host so it prints in normal flow.
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
  }
  host.replaceChildren(src.cloneNode(true));
  document.body.classList.add('receipt-printing');

  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    document.body.classList.remove('receipt-printing');
    host.replaceChildren();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Last-resort fallback for embedded webviews that never fire afterprint.
  // A lingering class/host is invisible on screen (all rules are print-only)
  // and self-heals on the next print, so a generous delay is safe.
  window.setTimeout(cleanup, 30_000);
}

/**
 * Generic A4 sheet printing — same body-level host technique as printReceipt,
 * but for any element carrying the class `print-sheet` (e.g. the outreach
 * packing manifest). The sheet is cloned into a clean host in normal flow so
 * it paginates correctly; the on-screen UI is untouched.
 */
export function printSheet(srcId: string): void {
  if (typeof window === 'undefined') return;
  const src = document.getElementById(srcId);
  if (!src) {
    window.print();
    return;
  }

  const HOST_ID = 'sheet-print-host';
  const STYLE_ID = 'sheet-print-host-style';
  // @page cannot be scoped by selector, so a persistent A4 rule would leak
  // into the 80 mm thermal receipt prints. Injected here and removed in the
  // cleanup below — it only exists while this A4 sheet is printing.
  const PAGE_STYLE_ID = 'sheet-print-page-style';
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${HOST_ID} { display: none; }
      @media print {
        html, body { overflow: visible !important; position: static !important; height: auto !important; }
        body.sheet-printing > *:not(#${HOST_ID}) { display: none !important; }
        #${HOST_ID} { display: block !important; }
        /* globals.css hides EVERYTHING for printing (body * { visibility:
           hidden }) and only re-shows #receipt-print / #report-print — without
           this override the cloned sheet stays invisible and prints blank. */
        #${HOST_ID}, #${HOST_ID} * { visibility: visible !important; }
        #${HOST_ID} > .print-sheet {
          position: static !important; left: auto !important; top: auto !important;
          width: 100% !important; max-width: none !important; max-height: none !important;
          overflow: visible !important; margin: 0 !important; border: none !important;
          box-shadow: none !important; border-radius: 0 !important;
          print-color-adjust: exact; -webkit-print-color-adjust: exact;
        }
        #${HOST_ID} table { page-break-inside: auto; }
        #${HOST_ID} tr { page-break-inside: avoid; }
      }
    `;
    document.head.appendChild(style);
  }

  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
  }
  host.replaceChildren(src.cloneNode(true));
  document.body.classList.add('sheet-printing');
  if (!document.getElementById(PAGE_STYLE_ID)) {
    const pageStyle = document.createElement('style');
    pageStyle.id = PAGE_STYLE_ID;
    pageStyle.textContent = '@page { size: A4 portrait; margin: 10mm; }';
    document.head.appendChild(pageStyle);
  }

  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    document.body.classList.remove('sheet-printing');
    document.getElementById(PAGE_STYLE_ID)?.remove();
    host!.replaceChildren();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  window.setTimeout(cleanup, 30_000);
}
