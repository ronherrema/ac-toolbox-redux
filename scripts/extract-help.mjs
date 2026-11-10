// Builds src/ui/help/help-data.json from the function reference: one entry per
// function or topic, with its signatures, paragraphs and examples.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const src = readFileSync(new URL('../reference/function-reference.txt', import.meta.url), 'utf8');
const raw = src.split('\n').map((l) => l.replace(/\s+$/, ''));

// Signatures that run over several lines, e.g. "(produce-pulse produce-indispensability produce-level"
// followed by "&key ...)", are joined into one line when they are followed by a blank line.
const depth = (l) => [...l].reduce((d, c) => d + (c === '(' ? 1 : c === ')' ? -1 : 0), 0);
const lines = [];
for (let i = 0; i < raw.length; i++) {
  const l = raw[i];
  if ((i === 0 || raw[i - 1].trim() === '') && /^\([a-z0-9][^\s()'#"]*\s/i.test(l) && depth(l) > 0) {
    let joined = l, k = i + 1;
    while (k < raw.length && k <= i + 4 && raw[k].trim() !== '' && depth(joined) > 0) joined += ' ' + raw[k++].trim();
    if (k > i + 1 && depth(joined) <= 0 && (raw[k] ?? '').trim() === '' && /^\([^()]*(\((?:[^()]|\([^()]*\))*\)[^()]*)*\)\)?$/.test(joined)) {
      lines.push(depth(joined) < 0 ? joined.replace(/\)\)$/, ')') : joined);
      i = k - 1;
      continue;
    }
  }
  lines.push(l);
}

// A parameter list: words, &optional/&key/&rest, (key default) groups and "...".
const SIG = /^\(([^\s()'#"]+)((?:\s+(?:&?[a-z][\w*\-/>.]*|\d+[a-z]+|-?\d[\d.]*|\([a-z][\w\-]*\s+(?:[^\s()]+|\([^()]*\))\)|\(&key [a-z][\w\-\s]*\)|\.\.\.))*)\s*\)?$/i;
const TOPIC = /^[a-z#][a-z0-9 :&>/'\-]+$/;

/** Read one balanced form starting at text[i] (skipping strings). Returns end index. */
function formEnd(text, i) {
  let depth = 0, inStr = false, started = false;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (inStr) { if (c === '\\') j++; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '(') { depth++; started = true; }
    else if (c === ')') { depth--; if (started && depth === 0) return j + 1; }
    else if (!started && !/\s|'/.test(c)) { let k = j; while (k < text.length && !/\s/.test(text[k])) k++; return k; }
  }
  return -1;
}

// A signature with numbers for parameters, like (clock->mm 50), is only taken as one for
// a function that has no proper signature elsewhere; otherwise it is an expression.
const proper = new Set(lines.map((l) => SIG.exec(l)).filter((m) => m && !/\s-?\d/.test(m[2])).map((m) => m[1].toLowerCase()));

const entries = [];
let cur = null;
const start = (name, kind) => { cur = { name, kind, signatures: [], text: [], examples: [] }; entries.push(cur); };

for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  const prevBlank = i === 0 || lines[i - 1].trim() === '';
  const nextBlank = (lines[i + 1] ?? '').trim() === '';
  let sig = SIG.exec(l);
  if (sig && /\s-?\d/.test(sig[2]) && proper.has(sig[1].toLowerCase())) sig = null;
  // A run of signature lines starts an entry only if a description (capitalised) follows;
  // otherwise it is a list of expressions inside the current entry's text.
  let k2 = i;
  while (k2 < lines.length && (SIG.test(lines[k2]) || lines[k2].trim() === '' || lines[k2].trim() === 'or')) k2++;
  const describes = /^[A-Z]/.test(lines[k2] ?? '');
  // The reference is alphabetical, so a signature that sorts before the current entry
  // is an expression quoted inside it.
  const inOrder = !cur || cur.examples.length > 0 || sig?.[1].toLowerCase() >= cur.name || (cur.signatures.length && cur.text.length === 0);
  const afterOr = i > 1 && lines[i - 1].trim() === 'or' && cur && cur.text.length === 0;
  const standalone = !prevBlank && nextBlank && sig && /&|\s\S+\s/.test(sig[2] ?? '') && /^(Returns|Makes|Goes|A |This )/.test(lines[k2] ?? '');
  if (sig && describes && inOrder && (prevBlank || standalone || afterOr || (cur && cur.signatures.length && cur.text.length === 0))) {
    const name = sig[1].toLowerCase();
    // Consecutive signature lines belong to one entry.
    if (!(cur && cur.text.length === 0 && cur.examples.length === 0 && cur.signatures.length)) start(name, 'function');
    cur.signatures.push(l);
    continue;
  }
  if (l.trim() === 'or' && cur && cur.signatures.length && cur.text.length === 0) continue;
  if (prevBlank && nextBlank && l.length < 60 && TOPIC.test(l) && !/^EXAMPLE/i.test(l)) { start(l.trim(), 'topic'); continue; }
  if (!cur) continue;
  // "EXAMPLE 3: (...)" gives an example; "Example 3 shows ..." is description.
  const m = /^EXAMPLE\s*(\d+):/i.exec(l) ?? (/^EXAMPLE\s*(\d+)\s*\(/.exec(l) && /^EXAMPLE\s*(\d+)/.exec(l));
  if (m) {
    let text = l.slice(m[0].length);
    let k = i + 1;
    for (; k < lines.length && !/^EXAMPLE\s*\d+/.test(lines[k]) && lines[k].trim() !== ''; k++) text += '\n' + lines[k];
    const s0 = text.search(/\S/);
    if (s0 >= 0) {
      const end = formEnd(text, s0);
      const expr = end > 0 ? text.slice(s0, end) : text.slice(s0);
      // Strip the common indentation so multi-line examples read well.
      const ls = expr.split('\n');
      const ind = Math.min(...ls.slice(1).filter((x) => x.trim()).map((x) => x.match(/^ */)[0].length), 99);
      const tidy = [ls[0], ...ls.slice(1).map((x) => x.slice(Math.min(ind, x.match(/^ */)[0].length)))].join('\n').trim();
      // Lines like "EXAMPLE 3 creates ..." describe an example rather than give one.
      if (/^[('#]/.test(tidy)) cur.examples.push({ n: Number(m[1]), expr: tidy });
    }
    i = k - 1;
    continue;
  }
  cur.text.push(l);
}

// Paragraphs: blank-line separated; keep short lines (tables, formulas) on their own lines.
const out = entries.map((e) => {
  const paras = [];
  let p = [];
  for (const l of e.text) {
    if (l.trim() === '') { if (p.length) paras.push(p.join('\n')); p = []; } else p.push(l);
  }
  if (p.length) paras.push(p.join('\n'));
  return { name: e.name, kind: e.kind, signatures: e.signatures, paragraphs: paras, examples: e.examples };
}).filter((e) => e.paragraphs.length || e.examples.length || e.signatures.length);

// Merge repeated names (an entry continued after an interruption).
const byName = new Map();
for (const e of out) {
  const prev = byName.get(e.name);
  if (prev && prev.kind === e.kind) {
    prev.signatures.push(...e.signatures.filter((s) => !prev.signatures.includes(s)));
    prev.paragraphs.push(...e.paragraphs);
    prev.examples.push(...e.examples);
  } else if (!prev) byName.set(e.name, e);
}
const final = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
mkdirSync(new URL('../src/ui/help/', import.meta.url), { recursive: true });
writeFileSync(new URL('../src/ui/help/help-data.json', import.meta.url), JSON.stringify(final));
console.log(`${final.length} help entries (${final.filter((e) => e.kind === 'function').length} functions, ${final.filter((e) => e.kind === 'topic').length} topics), ${final.reduce((s, e) => s + e.examples.length, 0)} examples`);
