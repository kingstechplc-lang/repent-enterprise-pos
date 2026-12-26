// ============================================================================
// Repent Enterprise — AI markdown normalizer (Task 77).
// Developed and Powered by KINGSTECH PLC.
//
// WHY: small open-weight chat models (GPT-OSS etc.) frequently emit
// HTML-flavoured "markdown" — `<br>` line breaks, `<b>bold</b>`, `&nbsp;`
// entities and `•` bullets. react-markdown speaks pure CommonMark+GFM and our
// renderer deliberately does NOT enable rehype-raw (rendering raw model HTML
// would add an XSS surface for zero benefit), so those habits fall through
// as literal text — the owner saw exactly that: "**Label:**<br>• item".
//
// WHAT: converts the habits into the markdown dialect the renderer speaks,
// BEFORE parsing. Running at render time (not persistence time) means every
// message ALREADY in the conversation history is fixed too — no migration.
// Fenced code blocks and inline code spans are split out first and kept
// verbatim, so code samples that legitimately contain tags survive.
// ============================================================================

/** Named entities worth decoding — the plausible chat-model vocabulary. */
const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  bull: '•', middot: '·', hellip: '…', mdash: '—', ndash: '–',
  copy: '©', reg: '®', trade: '™', deg: '°', check: '✓',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', times: '×', plusmn: '±',
};

/** `&#123;` / `&#x1F600;` / `&nbsp;` → the actual character (unknown pass through). */
function decodeEntities(seg: string): string {
  return seg.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Converts HTML habits to markdown inside a NON-code segment. */
function deHtml(seg: string): string {
  let s = seg;
  s = s.replace(/<!--[\s\S]*?-->/g, '');                                        // comments
  s = s.replace(/<a\s+(?:[^>]*?\s+)?href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, '[$2]($1)'); // <a> → [text](url)
  s = s.replace(/<br\s*\/?>/gi, '\n');                                         // THE reported offender: <br> → newline
  s = s.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');                                 // <hr> → a rule
  s = s.replace(/<(?:b|strong)(?:\s[^>]*)?>/gi, '**').replace(/<\/(?:b|strong)\s*>/gi, '**');
  s = s.replace(/<(?:i|em)(?:\s[^>]*)?>/gi, '*').replace(/<\/(?:i|em)\s*>/gi, '*');
  s = s.replace(/<(?:s|strike|del)(?:\s[^>]*)?>/gi, '~~').replace(/<\/(?:s|strike|del)\s*>/gi, '~~');
  s = s.replace(/<\/?code(?:\s[^>]*)?>/gi, '`');                                // inline code chips
  s = s.replace(/<li(?:\s[^>]*)?>/gi, '\n- ').replace(/<\/li\s*>/gi, '\n');     // list items
  // Any remaining tag-looking sequence → newline. The pattern demands a letter
  // right after `<`, so real prose ("x < 5", "a <= b") is never touched; a lone
  // mid-sentence newline is a soft wrap in markdown, so stripping is invisible.
  s = s.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\/?>/g, '\n');
  s = decodeEntities(s);                                                        // entities LAST, so &lt; escapes stay escaped
  s = s.replace(/^[ \t]*[•▪◦‣·][ \t]*/gm, '- ');                                // bullet chars at line start → true lists
  s = s.replace(/^([ \t]*-)[ \t]+(?:[•▪◦‣·])[ \t]*/gm, '$1 ');                   // merged markers "- • x" → "- x"
  s = s.replace(/\n{3,}/g, '\n\n');                                             // tidy the churn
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
