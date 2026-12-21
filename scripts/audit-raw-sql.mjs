// Temporary audit: scan all $queryRaw/$executeRaw template literals for
// unquoted camelCase identifiers (the Postgres 42703 class that bit twice).
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = 'src';
const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e)) files.push(p);
  }
})(ROOT);

// camelCase token: starts lowercase, has an uppercase inside; not quoted,
// and NOT a JS interpolation parameter (preceded by "${").
const re = /[$](?:queryRaw|executeRaw)(?:Unsafe)?`([\s\S]*?)`/g;
const ident = /(?<![$][{])(?<![\w".])([a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*)(?![\w"])/g;
let hits = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  let m;
  while ((m = re.exec(src)) !== null) {
    const sql = m[1];
    const line = src.slice(0, m.index).split('\n').length;
    // strip single-quoted string literals to avoid false positives inside them
    const cleaned = sql.replace(/'(?:[^'\\]|\\.)*'/g, "''");
    let id;
    const seen = new Set();
    while ((id = ident.exec(cleaned)) !== null) seen.add(id[1]);
    if (seen.size) {
      for (const s of seen) {
        console.log(`${f}:${line}  UNQUOTED-CAMELCASE  ${s}`);
        hits++;
      }
    }
  }
}
console.log(hits === 0 ? 'CLEAN — no unquoted camelCase identifiers in raw SQL' : `\nTOTAL: ${hits} finding(s)`);
