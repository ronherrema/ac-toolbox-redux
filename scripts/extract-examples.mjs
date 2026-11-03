// Extracts every "EXAMPLE n:" expression from the function reference into
// fixtures/reference-examples.json, tagged with the entry it belongs to.
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync(new URL('../reference/function-reference.txt', import.meta.url), 'utf8');
const lines = src.split('\n');

/** Read one balanced form starting at text[i] (skipping strings). Returns end index. */
function formEnd(text, i) {
  let depth = 0, inStr = false, started = false;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (inStr) { if (c === '\\') j++; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '(') { depth++; started = true; }
    else if (c === ')') { depth--; if (started && depth === 0) return j + 1; }
    else if (!started && !/\s|'/.test(c)) {
      // an atom on its own
      let k = j; while (k < text.length && !/\s/.test(text[k])) k++; return k;
    }
  }
  return -1;
}

let entry = null;
const out = [];
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  const prevBlank = i === 0 || lines[i - 1].trim() === '';
  const sig = /^\(([^\s()]+)/.exec(l);
  if (prevBlank && sig && !l.startsWith('EXAMPLE')) entry = sig[1].toLowerCase();
  else if (prevBlank && /^[a-z][a-z0-9 :&>/'-]+$/.test(l) && lines[i + 1]?.trim() === '' && l.length < 60) entry = '#' + l.trim();
  const m = /^EXAMPLE (\d+):/.exec(l);
  if (!m || !entry) continue;
  // Gather text from here to the next EXAMPLE line or blank line.
  let text = l.slice(m[0].length);
  for (let k = i + 1; k < lines.length && !/^EXAMPLE \d+:/.test(lines[k]) && lines[k].trim() !== ''; k++) text += '\n' + lines[k];
  const start = text.search(/\S/);
  if (start < 0) continue;
  const end = formEnd(text, start);
  if (end < 0) continue;
  out.push({ entry, n: Number(m[1]), expr: text.slice(start, end).trim() });
}
writeFileSync(new URL('../fixtures/reference-examples.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(`extracted ${out.length} examples from ${new Set(out.map((e) => e.entry)).size} entries`);
