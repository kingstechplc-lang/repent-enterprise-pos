/**
 * Receipt & sheet printing through a body-level host (see printSheet).
 *
 * printReceipt clones the on-screen receipt (id="receipt-print") into a clean
 * host in normal flow — never an absolutely-positioned overlay, which Chromium
 * clips instead of paginating. It additionally:
 *   1. waits for every image (the logo!) to load and decode, and
 *   2. prints at the terminal's CONFIGURED thermal paper width (Settings →
 *      Devices, 58 or 80 mm) by measuring the receipt and emitting a valid
 *      `@page { size: <paper>mm <height>mm; margin: 0 }` rule.
 *
 * Why the explicit @page? `size: 80mm auto` is INVALID CSS (the grammar is
 * `auto | [ <page-size> || portrait|landscape ] | <length>{1,2}`), so browsers
 * silently drop it and receipts come out A4/Letter. Two concrete lengths are
 * valid and give a true thermal page: width = paper, height = content.
 *
 * Used by POS checkout, the sale-complete dialog, Sales History reprints,
 * refund and returns receipts. printSheet handles A4 sheets (outreach
 * packing manifest). Developed and Powered by KINGSTECH PLC.
 */
import { loadPrinterConfig } from '@/lib/peripherals/printer';

const HOST_ID = 'receipt-print-host';
const STYLE_ID = 'receipt-print-host-style';
const PAGE_STYLE_ID = 'receipt-print-page-style';

const PX_TO_MM = 25.4 / 96;
/** Chromium caps custom paper sizes around 200 in (~5080 mm) — stay safely below. */
const MAX_THERMAL_PAGE_MM = 4800;

/**
 * Force-load and decode every image under `root` before a print fires.
 * Off-screen receipts (the manifest sheet is parked at left:-10000px) never
 * fetch lazy images, and a cloned <img> that has not decoded prints as a
 * blank box — this is why logos disappeared from printed output.
 */
function waitForPrintImages(root: HTMLElement, timeoutMs = 4000): Promise<void> {
  const imgs = Array.from(root.querySelectorAll('img'));
  return Promise.all(
    imgs.map((img) => {
      // A lazy image inside a hidden/off-screen container never loads; flip it
      // to eager — setting the attribute triggers the update-the-image-data
      // algorithm even after insertion.
      if (img.getAttribute('loading') === 'lazy') img.setAttribute('loading', 'eager');
      if (img.complete && img.naturalWidth > 0) {
        return typeof img.decode === 'function'
          ? img.decode().catch(() => undefined)
          : Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(done, timeoutMs);
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    }),
  ).then(() => undefined);
}

export async function printReceipt(): Promise<void> {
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

  // Lay the host out off-screen at the exact thermal paper width so the
  // measured height matches the print layout 1:1 (screen px and print CSS
  // px are both 1/96 in). Inline styles lose to the !important print rules
  // below, which re-static the host for printing.
  const paper = loadPrinterConfig().paper;
  host.style.cssText =
    'position:fixed;left:-9999px;top:0;display:block;' +
    `width:${paper}mm;box-sizing:border-box;padding:2mm 3mm 3mm;background:#fff;`;

  // Logos first — printing before decode loses images.
  await waitForPrintImages(host);

  const heightMm = Math.max(
    paper,
    Math.min(MAX_THERMAL_PAGE_MM, Math.ceil(host.scrollHeight * PX_TO_MM) + 1),
  );

  // The thermal page rule for THIS print only. Appended to <body> (not head)
  // so it also wins the cascade over module-level fallback styles such as
  // `@page { margin: 8mm }` inside Sales/Returns receipts, which sit later in
  // document order than anything in <head>.
  const pageStyle = document.createElement('style');
  pageStyle.id = PAGE_STYLE_ID;
  pageStyle.textContent = `
    @page { size: ${paper}mm ${heightMm}mm; margin: 0; }
    #${HOST_ID} { position: static !important; left: auto !important; top: auto !important; }
  `;
  document.body.appendChild(pageStyle);
  document.body.classList.add('receipt-printing');

  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    document.body.classList.remove('receipt-printing');
    pageStyle.remove();
    host!.style.cssText = '';
    host!.replaceChildren();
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
 * it paginates correctly; the on-screen UI is untouched. Waits for images
 * (manifest logo) before opening the print dialog.
 */
export async function printSheet(srcId: string): Promise<void> {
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
        #${HOST_ID} img { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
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

  // The manifest masthead logo is lazy-loaded next to an element parked at
  // left:-10000px — never fetched, hence invisible in print. Force and wait.
  await waitForPrintImages(host);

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
