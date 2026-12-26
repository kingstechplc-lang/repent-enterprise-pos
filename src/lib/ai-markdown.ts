// ============================================================================
// Repent Enterprise — AI markdown normalizer (Tasks 77 + 78).
// Developed and Powered by KINGSTECH PLC.
//
// WHY: small open-weight chat models (GPT-OSS etc.) frequently emit
// HTML-flavoured "markdown" — `<br>` line breaks, `<b>bold</b>`, `&nbsp;`
// entities, `•` bullets, whole HTML `<table>` blocks. react-markdown speaks
// pure CommonMark+GFM and our renderer deliberately does NOT enable
// rehype-raw (rendering raw model HTML would add an XSS surface), so those
// habits fall through as literal text — the owner saw exactly that in
// Task 77: "**Label:**<br>• item".
//
// TASK 78 REGRESSION (fixed): Task 77's blanket `<br>` → `\n` also fired
// INSIDE markdown table cells, splitting rows. GFM terminates a table at the
// first line that no longer parses as a row and the detached remainder merges
// into ONE paragraph via lazy continuation — multi-row tables collapsed to a
// single point of text, which the owner reported on already-generated history.
//
// RULES SINCE THE FIX — never break a table row:
//   1. A line containing `|` is treated as a table row. Within it:
//      `<br>` becomes a newline ONLY when what follows starts a new row
//      (optional spaces then `|` — the "whole table on one line" habit);
//      otherwise it is an in-cell break and becomes a SPACE, keeping the
//      row intact. All other tags in the row become spaces, never newlines.
//   2. HTML `<table>…</table>` blocks are converted into REAL GFM tables
//      (header + synthesized delimiter row), so legacy HTML tables render as
//      branded tables instead of merged text blobs.
//   3. Line-start bullet conversion skips table rows (they may begin with `•`
//      when the model omits the leading pipe).
//   4. `&#10;`/`&#13;` entities decode to a space, never a newline.
//
// Running at render time (not persistence time) means every message already
// in the conversation history is fixed too — no migration. Fenced code
// blocks and inline code spans are split out first and kept verbatim, so code
// samples that legitimately contain tags survive.
// ============================================================================

/** Named entities worth decoding — the plausible chat-model vocabulary. */
const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  bull: '•', middot: '·', hellip: '…', mdash: '—', ndash: '–',
  copy: '©', reg: '®', trade: '™', deg: '°', check: '✓',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', times: '×', plusmn: '±',
};

/** `&#123;` / `&#x1F600;` / `&nbsp;` → the actual character (unknown pass through).
 *  LF/CR decode to a space — a decoded newline would split a table row. */
function decodeEntities(seg: string): string {
  return seg.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (!Number.isInteger(code) || code <= 0 || code > 0x10_ff_ff) return whole;
      if (code === 10 || code === 13) return ' ';
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Any tag-looking sequence. The letter right after `<` means business prose
 *  like "x < 5" or "a <= b" is never touched. */
const ANY_TAG = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\/?>/g;

/**
 * HTML `<table>` blocks → REAL GFM tables (Task 78). Rows become pipe rows,
 * a delimiter row is synthesized after the first row (GFM requires one),
 * cell text is entity-decoded and pipes escaped. Incomplete tables (no
 * closing tag / no parseable rows) are returned untouched for the ordinary
 * tag-stripping path — content is never deleted.
 */
function htmlTablesToMarkdown(s: string): string {
  return s.replace(/<table[^>]*>([\s\S]*?)<\/table\s*>/gi, (whole, inner: string) => {
    const rows = inner.match(/<tr[^>]*>[\s\S]*?<\/tr\s*>/gi);
    if (!rows || rows.length === 0) return whole;
    const cells = (row: string) =>
      (row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]\s*>/gi) ?? [])
        .map((cell) => cell
          .replace(/<\/?t[dh][^>]*>/gi, '')
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(ANY_TAG, ' ')
          .replace(/\s+/g, ' ')
          .trim())
        .map((cell) => decodeEntities(cell).replace(/\|/g, '\\|'));
    const grid = rows.map(cells).filter((r) => r.length > 0);
    if (grid.length === 0) return whole;
    const cols = Math.max(...grid.map((r) => r.length));
    const pad = (r: string[]) => { const c = [...r]; while (c.length < cols) c.push(''); return c; };
    const line = (r: string[]) => `| ${pad(r).join(' | ')} |`;
    const delim = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`;
    const caption = inner.match(/<caption[^>]*>([\s\S]*?)<\/caption\s*>/i)?.[1]
      ?.replace(ANY_TAG, ' ').replace(/\s+/g, ' ').trim();
    return [
      '\n\n', caption ? `**${caption}**\n` : '',
      line(grid[0]), delim, ...grid.slice(1).map(line), '\n\n',
    ].join('\n');
  });
}

/**
 * Converts HTML habits to markdown inside a NON-code segment, never breaking
 * a markdown table row (see the Task 78 rules in the header).
 */
function deHtml(seg: string): string {
  let s = seg;

  // ---- Phase 1: conversions safe everywhere (no newlines inserted) ----
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = htmlTablesToMarkdown(s);
  s = s.replace(/<a\s+(?:[^>]*?\s+)?href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, '[$2]($1)');
  s = s.replace(/<(?:b|strong)(?:\s[^>]*)?>/gi, '**').replace(/<\/(?:b|strong)\s*>/gi, '**');
  s = s.replace(/<(?:i|em)(?:\s[^>]*)?>/gi, '*').replace(/<\/(?:i|em)\s*>/gi, '*');
  s = s.replace(/<(?:s|strike|del)(?:\s[^>]*)?>/gi, '~~').replace(/<\/(?:s|strike|del)\s*>/gi, '~~');
  s = s.replace(/<\/?code(?:\s[^>]*)?>/gi, '`');

  // ---- Phase 2: line-aware handling — the Task 78 fix. A line containing
  // `|` is a table row: tags/brs inside it may only become SPACES (or a
  // newline when they provably start the NEXT row), never a bare newline. ----
  s = s.split('\n').map((line) => {
    if (/\|/.test(line)) {
      return line
        .replace(/<br\s*\/?>/gi, (br: string, offset: number) => {
          // Row separator (the "whole table on one line" habit) vs in-cell break.
          const rest = line.slice(offset + br.length);
          return /^\s*\|/.test(rest) ? '\n' : ' ';
        })
        .replace(/<li(?:\s[^>]*)?>/gi, ' ')
        .replace(/<\/li\s*>/gi, '')
        .replace(/<hr\s*\/?>/gi, ' ')
        .replace(ANY_TAG, ' ');
    }
    return line
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li(?:\s[^>]*)?>/gi, '\n- ')
      .replace(/<\/li\s*>/gi, '\n')
      .replace(/<hr\s*\/?>/gi, '\n\n---\n\n')
      .replace(ANY_TAG, '\n');
  }).join('\n');

  // ---- Phase 3: entities (after tag work, so &lt; escapes stay escaped) ----
  s = decodeEntities(s);

  // ---- Phase 4: bullet chars → true lists, skipping table rows ----
  s = s.split('\n').map((line) => {
    if (/\|/.test(line)) return line;
    return line
      .replace(/^[ \t]*[•▪◦‣·][ \t]*/, '- ')
      .replace(/^([ \t]*-)[ \t]+(?:[•▪◦‣·])[ \t]*/, '$1 ');
  }).join('\n');

  s = s.replace(/\n{3,}/g, '\n\n');
  return s;
}

/**
 * Normalizes AI output for markdown rendering. Fenced blocks and inline code
 * spans are captured by the split and passed through untouched (odd indices);
 * everything else gets the de-HTML treatment.
 */
export function normalizeAiMarkdown(src: string): string {
  if (!/[<&•·‣▪◦]/.test(src)) return src; // fast path: nothing to fix
  return src
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((chunk, i) => (i % 2 ? chunk : deHtml(chunk)))
    .join('');
}
