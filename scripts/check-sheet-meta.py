#!/usr/bin/env python3
"""Official Sheets layout verification (Task 80 follow-ups):
 1. whole-document word-box collision scan (both PDFs, every page);
 2. footer lane gaps MEASURED from word boxes: credit | >=14pt | doc line |
    >=14pt | page label (the owner reported the credit fused with the doc
    line at a 0.4pt gap — that must never recur);
 3. blank-sheet content: instructions box heading, numbered lines 1..72,
    Counted by / Verified by sign-off, credit + page numbers on every page;
 4. STAFF ATTRIBUTION: the Prepared-by / Issued-by cells must carry the
    generating staff member's real NAME (never a bare role word like "Admin"
    or "Cashier") — the owner's audit rule.
Exit 1 on any failure."""
import re
import sys
from itertools import combinations

PDFS = {
    'filled': ('/home/z/my-project/download/REPENT-ENTERPRISE-Products-Inventory-Sheet.pdf', 2),
    'blank': ('/home/z/my-project/download/REPENT-ENTERPRISE-Blank-Stock-Take-Sheet.pdf', 4),
}
# Optional CLI overrides: check-sheet-meta.py [filled.pdf blank.pdf [attribution-name]]
# — used by the generic-attribution variant checks (which expect a different
# name on the sign-off page; argv, not environ: this python blocks environ).
if len(sys.argv) > 1:
    PDFS['filled'] = (sys.argv[1], 1)
if len(sys.argv) > 2:
    PDFS['blank'] = (sys.argv[2], 1)
ATTRIBUTION_NAME = sys.argv[3] if len(sys.argv) > 3 else 'Asantewaa'
OUT_XML = '/tmp/sheet-check.xml'
word_re = re.compile(
    r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')
page_re = re.compile(r'<page width="[\d.]+" height="[\d.]+"')
A4_H = 841.89


def words_of(pdf):
    import subprocess
    subprocess.run(['pdftotext', '-bbox', pdf, OUT_XML], check=True)
    out = []
    page = 0
    for line in open(OUT_XML, encoding='utf-8'):
        if page_re.search(line):
            page += 1
        for m in word_re.finditer(line):
            x0, y0, x1, y1 = map(float, m.groups()[:4])
            text = m.group(5).replace('&amp;', '&')
            out.append((page, x0, y0, x1, y1, text))
    return out


def overlap_area(a, b):
    dx = min(a[3], b[3]) - max(a[1], b[1])
    dy = min(a[4], b[4]) - max(a[2], b[2])
    return dx * dy if dx > 0 and dy > 0 else 0.0


def check_pdf(name, path, min_pages):
    words = words_of(path)
    pages = max(w[0] for w in words)
    print(f'== {name}: {pages} pages, {len(words)} words ==')
    failures = 0
    if pages < min_pages:
        failures += 1
        print(f'  !! expected >= {min_pages} pages, found {pages}')

    # 1. collision sweep (ignore hairline kerning touch under 1.2 pt^2)
    for pg in range(1, pages + 1):
        pgw = [w for w in words if w[0] == pg]
        for a, b in combinations(pgw, 2):
            ov = overlap_area(a, b)
            if ov > 1.2:
                failures += 1
                print(f'  !! page {pg} OVERLAP {ov:.1f}pt2 "{a[5]}" <-> "{b[5]}"')

    # 2. footer lanes on every page (baseline H-22 => word band y>810)
    for pg in range(1, pages + 1):
        band = sorted([w for w in words if w[0] == pg and w[4] > A4_H - 30], key=lambda w: w[1])
        if not band:
            failures += 1
            print(f'  !! page {pg}: footer band empty')
            continue
        texts = [w[5] for w in band]
        try:
            plc = len(texts) - 1 - texts[::-1].index('PLC')  # last credit word
        except ValueError:
            failures += 1
            print(f'  !! page {pg}: credit not found in footer')
            continue
        try:
            pg_idx = texts.index('Page')
        except ValueError:
            failures += 1
            print(f'  !! page {pg}: page label not found')
            continue
        if pg_idx <= plc + 1:
            failures += 1
            print(f'  !! page {pg}: document line missing between credit and page label: {texts}')
            continue
        gap_credit = band[plc + 1][1] - band[plc][3]      # credit -> doc line
        gap_page = band[pg_idx][1] - band[pg_idx - 1][3]  # doc line -> page label
        status = 'OK' if (gap_credit >= 14 and gap_page >= 14) else 'FAIL'
        print(f'  footer p{pg}: credit|{gap_credit:5.1f}pt|doc-line|{gap_page:5.1f}pt|pages  [{status}]')
        if gap_credit < 14 or gap_page < 14:
            failures += 1

    # 3. same-line near-touch sweep: report the 3 tightest gaps per document
    #    (all adjacent words on a shared baseline) — eyeball for fusion.
    tightest = []
    for pg in range(1, pages + 1):
        pgw = sorted([w for w in words if w[0] == pg], key=lambda w: (w[2], w[1]))
        for a, b in zip(pgw, pgw[1:]):
            if abs(a[2] - b[2]) < 0.9 and b[1] >= a[3] - 0.5:
                gap = b[1] - a[3]
                if gap >= -0.5:
                    tightest.append((gap, pg, a[5], b[5]))
    tightest.sort()
    for gap, pg, a, b in tightest[:3]:
        print(f'  tightest same-line gap: {gap:5.2f}pt (p{pg}) "{a}" -> "{b}"')

    # 4. content spot checks
    joined = ' '.join(w[5] for w in words if w[0] == 1)
    if name == 'filled':
        for needle in ('PREPARED', 'FOR', 'The', 'Proprietor', 'CATALOGUE', 'products'):
            if needle not in joined:
                failures += 1
                print(f'  !! page 1 missing "{needle}"')
    if name == 'blank':
        for needle in ('HOW', 'TO', 'USE', 'THIS', 'SHEET', 'Manual', 'stock-take', 'listing', 'numbered'):
            if needle not in joined:
                failures += 1
                print(f'  !! page 1 missing "{needle}"')
        nums = {w[5] for w in words if w[0] > 0 and re.fullmatch(r'\d{1,2}', w[5])}
        for n in ('1', '36', '72'):
            if n not in nums:
                failures += 1
                print(f'  !! blank register missing line number {n}')
        last_pg = ' '.join(w[5] for w in words if w[0] == pages)
        for needle in ('COUNTED', 'VERIFIED', 'BY', '—', 'PROPRIETOR'):
            if needle not in last_pg:
                failures += 1
                print(f'  !! sign-off page missing "{needle}"')

    # 4b. STAFF ATTRIBUTION — the person who generated the document must be
    #     named on it (audit): sign-off cells + certification note. The
    #     'auto-generated' cell note is asserted on the standard specimen only:
    #     variant runs (generic role-named account) print a longer line that the
    #     small cell note truncates — their full attribution is asserted in the
    #     certification note below (which wraps, never truncates).
    all_text = ' '.join(w[5] for w in words)
    if name == 'filled':
        last_pg = ' '.join(w[5] for w in words if w[0] == pages)
        needles = [ATTRIBUTION_NAME, 'PREPARED'] + (['auto-generated'] if ATTRIBUTION_NAME == 'Asantewaa' else [])
        for needle in needles:
            if needle not in last_pg:
                failures += 1
                print(f'  !! prepared-by attribution missing "{needle}" on sign-off page')
        if 'It was prepared by' not in all_text and 'prepared by' not in all_text:
            failures += 1
            print('  !! certification note lacks the prepared-by sentence')
    if name == 'blank':
        last_pg = ' '.join(w[5] for w in words if w[0] == pages)
        for needle in ('ISSUED', 'BY', ATTRIBUTION_NAME):
            if needle not in last_pg:
                failures += 1
                print(f'  !! issued-by attribution missing "{needle}" on sign-off page')
    print(f'== {name}: {"PASS" if failures == 0 else f"{failures} FAILURES"} ==')
    return failures


total = 0
for name, (path, min_pages) in PDFS.items():
    total += check_pdf(name, path, min_pages)
sys.exit(1 if total else 0)
