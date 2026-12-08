// help->file: the help gathered into one HTML or text file.

import { lookupFn } from '../engine/index.js';
import type { HelpEntry } from './components/HelpPanel.js';

export interface HelpFileOptions { types: string[]; prose: boolean; brief: boolean; html: boolean }

const KINDS: Record<string, string> = { generators: 'generator', tools: 'tool', transformers: 'transformer' };
/** The original's subcategories, matched to this app's families as closely as they go. */
const SUBCATEGORIES: Record<string, string[]> = {
  basic: ['random', 'series', 'lines', 'arithmetic'], chaos: ['chaos'], chord: ['chords'], filters: ['filters'],
  mapping: ['masks'], 'masks&shapes': ['masks', 'lines'], noise: ['random'], numbers: ['arithmetic'], pitch: ['pitch'],
  rhythm: ['rhythm'], select: ['random', 'series'], stockpiles: ['lists'], transformation: ['transformers'],
  utility: ['inspection', 'lisp'], programming: ['lisp'], others: ['inspection'],
};

function keep(e: HelpEntry, types: string[]): boolean {
  if (types.includes('everything')) return true;
  const def = lookupFn(e.name);
  return types.some((t) => {
    if (t === 'general' || t === 'glossary') return e.kind === 'topic';
    if (KINDS[t]) return def ? (KINDS[t] === 'tool' ? def.kind === 'tool' || def.kind === 'lisp' : def.kind === KINDS[t]) : false;
    if (SUBCATEGORIES[t]) return !!def && SUBCATEGORIES[t].includes(def.family);
    return false;
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function helpFile(entries: HelpEntry[], o: HelpFileOptions): { name: string; text: string; mime: string } {
  const chosen = entries.filter((e) => keep(e, o.types));
  if (!chosen.length) throw new Error(`No help entries for ${o.types.join(', ')}`);
  const title = `AC Toolbox Redux help (${o.types.join(', ')})`;
  const prose = 'The help of AC Toolbox Redux (an independent browser rebuild of Paul Berg\'s AC Toolbox): functions and topics in alphabetical order. Examples can be copied into the expressions box.';
  const brief = (e: HelpEntry) => lookupFn(e.name)?.summary ?? e.paragraphs[0]?.split(/(?<=\.)\s/)[0] ?? '';
  if (!o.html) {
    const body = chosen.map((e) => o.brief
      ? `${e.name}: ${brief(e)}`
      : [e.name.toUpperCase(), ...e.signatures, '', ...e.paragraphs.flatMap((p) => [p, '']), ...e.examples.map((x) => `Example ${x.n}: ${x.expr}`)].join('\n'));
    return { name: 'help.txt', mime: 'text/plain', text: [title, ...(o.prose ? ['', prose] : []), '', body.join(o.brief ? '\n' : '\n\n----\n\n')].join('\n') + '\n' };
  }
  const body = chosen.map((e) => o.brief
    ? `<tr><td><code>${esc(e.name)}</code></td><td>${esc(brief(e))}</td></tr>`
    : `<section id="${esc(e.name)}"><h2>${esc(e.name)}</h2>${e.signatures.map((s) => `<pre>${esc(s)}</pre>`).join('')}${e.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}${e.examples.map((x) => `<p class="ex">Example ${x.n}</p><pre>${esc(x.expr)}</pre>`).join('')}</section>`);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#222}pre{background:#f4f4f4;padding:6px 8px;overflow:auto}h2{border-top:1px solid #ddd;padding-top:1rem}.ex{color:#777;margin:0}td{vertical-align:top;padding:2px 8px}</style></head>
<body><h1>${esc(title)}</h1>${o.prose ? `<p>${esc(prose)}</p>` : ''}${o.brief ? `<table>${body.join('')}</table>` : body.join('')}</body></html>`;
  return { name: 'help.html', mime: 'text/html', text: html };
}
