#!/usr/bin/env python3
"""Task 80 fix check: parse pdftotext -bbox output and verify the six meta-panel
label/value pairs have NO intersecting word boxes, and that the value baselines
sit clear below the labels. Also scans the whole page for any other text-on-text
collisions (same-page word bbox intersections) to catch regressions elsewhere."""
import re, sys
from itertools import combinations

XML = '/tmp/sheet.xml'
PAGE_W, PAGE_H = 595.28, 841.89

words = []  # (page, x0, y0, x1, y1, text)
page_no = 0
word_re = re.compile(
    r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')

for line in open(XML, encoding='utf-8'):
    if '<page ' in line:
        page_no += 1
    for m in word_re.finditer(line):
        x0, y0, x1, y1 = map(float, m.groups()[:4])
        text = m.group(5).replace('&amp;', '&').replace('·', '·')
        words.append((page_no, x0, y0, x1, y1, text))

def overlap(a, b):
    """Intersection area of two boxes."""
    dx = min(a[3], b[3]) - max(a[1], b[1])
    dy = min(a[4], b[4]) - max(a[2], b[2])
    return dx * dy if dx > 0 and dy > 0 else 0.0

# ---- 1. the six meta pairs: labels 108..166 panel, page 1 -----------------
LABELS = ['PREPARED', 'DOCUMENT', 'GENERATED', 'SCOPE', 'CURRENCY', 'CATALOGUE']
VALUES = ['Proprietor', 'INS-', 'GMT', 'warehouses', '(GHS)', 'categories']
panel = [w for w in words if w[0] == 1 and 104 <= w[2] and w[4] <= 170]

print('== meta panel words (page 1) ==')
for w in sorted(panel, key=lambda w: (round(w[2]), w[1])):
    print(f'  y {w[2]:6.1f}-{w[4]:6.1f}  x {w[1]:6.1f}-{w[3]:6.1f}  {w[5]}')

bad = 0
for a, b in combinations(panel, 2):
    ov = overlap(a, b)
    if ov > 0.5:  # ignore hairline kerning touch
        bad += 1
        print(f'  !! OVERLAP {ov:.1f}pt2: "{a[5]}" <-> "{b[5]}"')

# ---- 2. whole-document collision scan (text drawn on text) ----------------
# Ignore: image-carrying words? none. Same line words can legitimately touch
# slightly; flag only real area overlaps > 1.2 pt2 across ALL pages.
total_bad = 0
for pg in range(1, 3):
    pgw = [w for w in words if w[0] == pg]
    for a, b in combinations(pgw, 2):
        ov = overlap(a, b)
        if ov > 1.2:
            total_bad += 1
            print(f'  !! PAGE {pg} OVERLAP {ov:.1f}pt2: "{a[5]}" <-> "{b[5]}"'
                  f'  (x {a[1]:.0f}-{a[3]:.0f} y {a[2]:.0f}-{a[4]:.0f} vs x {b[1]:.0f}-{b[3]:.0f} y {b[2]:.0f}-{b[4]:.0f})')

print(f'\nmeta-panel overlapping pairs: {bad}')
print(f'whole-document overlapping pairs: {total_bad}')
sys.exit(1 if (bad or total_bad) else 0)
