// Runs every example from the function reference whose functions exist so far.
// Each must evaluate without error; examples that need unbuilt functions or
// objects defined elsewhere are counted, not failed.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AcError, Ctx, Environment, evaluate, formatError, lookupFn, NeedFile, readOne } from '../../src/engine/index.js';
import type { Value } from '../../src/engine/values.js';
import { TEMPLATE_TYPES } from '../../src/engine/lib/templates.js';
import { isSpecial } from '../../src/engine/eval.js';

interface Example { entry: string; n: number; expr: string }
const examples: Example[] = JSON.parse(
  readFileSync(new URL('../../fixtures/reference-examples.json', import.meta.url), 'utf8'),
);

const SPECIAL = new Set(['quote', 'function', 'lambda', 'if', 'when', 'unless', 'cond', 'and', 'or', 'progn', 'let', 'let*', 'setf', 'setq', 'defun']);

/** Every function name called in a form (head symbols), skipping quoted data. */
function calledNames(form: Value, out = new Set<string>()): Set<string> {
  if (form.t !== 'list' || form.items.length === 0) return out;
  const [head, ...rest] = form.items;
  if (head.t === 'sym') {
    if (head.name === 'quote') return out;
    if (head.name === 'function') {
      const f = rest[0];
      if (f?.t === 'sym') out.add(f.name); else if (f) calledNames(f, out);
      return out;
    }
    if (head.name === 'lambda' || head.name === 'defun') {
      for (const b of rest.slice(head.name === 'defun' ? 2 : 1)) calledNames(b, out);
      return out;
    }
    if (head.name === 'let' || head.name === 'let*') {
      const binds = rest[0];
      if (binds?.t === 'list') for (const b of binds.items) if (b.t === 'list' && b.items[1]) calledNames(b.items[1], out);
      for (const b of rest.slice(1)) calledNames(b, out);
      return out;
    }
    if (!SPECIAL.has(head.name)) out.add(head.name);
  } else calledNames(head, out);
  for (const r of rest) calledNames(r, out);
  return out;
}

interface Result { entry: string; n: number; expr: string; status: 'ok' | 'pending' | 'needs-objects' | 'error'; detail?: string }

/** Examples the reference itself says end in an error message. */
// 2-masks: the reference says examples 1-5 end in the "no value found" message, and 10-11
// show an inconsistency in the boundaries that STOP cannot fix; the outer mask there lies
// wholly inside the inner one at its start, so 8 and 9 (both numbered 8) fail the same way.
/** Examples whose random values may legitimately go out of range (e.g. pitches above 127). */
const EITHER = new Set(['transform-material#8']);

const EXPECTED_ERRORS = new Set(['generate-range#5', 'make-chord#8', 'make-chord#9', '2-masks#5', '2-masks#8', '2-masks#10', '2-masks#11',
  // Examples written to show the "no allowed value" error of with, without and block-interval.
  'block-interval#3', 'duplicates#2', 'with#11', 'with#12', 'without#14', 'without#18', 'without#19',
  // Examples that show a generator giving up, an error message of your own, and sc (already a shortcut here).
  'remove-repetitions#3', 'remove-repetitions#4', 'scale-intervals#4', 'scale-intervals#5', 'basic-error-message#1', 'shortcut#1',
  // A web page cannot run shell commands.
  'unix#1', 'unix#2', 'unix#3']);

// Examples of one entry share an environment, in order, so objects defined by
// earlier examples (usually with fill-template) are there for later ones.
let currentEntry = '';
let env = new Environment();

const results: Result[] = examples.map((ex) => {
  if (ex.entry !== currentEntry) { currentEntry = ex.entry; env = new Environment(); }
  let form: Value;
  try { form = readOne(ex.expr); } catch (e) {
    return { ...ex, status: 'error', detail: 'read: ' + formatError(e, ex.expr) };
  }
  if (form.t === 'list' && form.items[0]?.t === 'sym' && form.items[0].name === 'fill-template') {
    const type = form.items[1];
    if (type?.t !== 'sym' || !TEMPLATE_TYPES.includes(type.name)) {
      return { ...ex, status: 'pending', detail: `fill-template:${type?.t === 'sym' ? type.name : '?'}` };
    }
  }
  const missing = [...calledNames(form)].filter((n) => !lookupFn(n) && !isSpecial(n));
  if (missing.length) return { ...ex, status: 'pending', detail: missing.join(' ') };
  try {
    evaluate(form, new Ctx(env, 12345));
    if (EITHER.has(`${ex.entry}#${ex.n}`)) return { ...ex, status: 'ok' };
    if (EXPECTED_ERRORS.has(`${ex.entry}#${ex.n}`)) return { ...ex, status: 'error', detail: 'expected an error but it ran' };
    return { ...ex, status: 'ok' };
  } catch (e) {
    const msg = formatError(e, ex.expr);
    if (EITHER.has(`${ex.entry}#${ex.n}`) && e instanceof AcError) return { ...ex, status: 'ok' };
    if (EXPECTED_ERRORS.has(`${ex.entry}#${ex.n}`) && e instanceof AcError) return { ...ex, status: 'ok' };
    if (e instanceof AcError && /Unknown name|is not an object/.test(msg)) return { ...ex, status: 'needs-objects', detail: msg };
    // Examples that read a file you choose (a SPEAR analysis, a sound file ...) cannot run here.
    if (e instanceof NeedFile) return { ...ex, status: 'needs-objects', detail: 'needs a file: ' + msg };
    if (e instanceof AcError && /Hetro files come from Csound|cannot choose a folder/.test(msg)) return { ...ex, status: 'pending', detail: msg };
    if (e instanceof AcError && /phase \d|left out of this app|not part of this app/.test(msg)) return { ...ex, status: "pending", detail: msg };
    return { ...ex, status: 'error', detail: msg };
  }
});

// Coverage summary for tracking progress between phases.
const count = (s: Result['status']) => results.filter((r) => r.status === s).length;
const missingFns = new Map<string, number>();
for (const r of results) {
  if (r.status !== 'pending' || !r.detail || (r.detail.includes(':') && !r.detail.startsWith('fill-template:'))) continue;
  for (const n of r.detail.split(' ')) missingFns.set(n, (missingFns.get(n) ?? 0) + 1);
}
writeFileSync(
  new URL('../../fixtures/reference-coverage.json', import.meta.url),
  JSON.stringify({
    total: results.length, ok: count('ok'), pending: count('pending'),
    needsObjects: count('needs-objects'), errors: count('error'),
    mostWanted: [...missingFns.entries()].sort((x, y) => y[1] - x[1]),
    errorsDetail: results.filter((r) => r.status === "error"),
    needsDetail: results.filter((r) => r.status === "needs-objects").map((r) => `${r.entry}#${r.n}: ${r.detail?.slice(0, 120)}`),
  }, null, 1),
);

describe('reference examples', () => {
  it(`run without error where their functions exist (${count('ok')} ok, ${count('pending')} pending, ${count('needs-objects')} need objects)`, () => {
    const errs = results.filter((r) => r.status === 'error').map((r) => `${r.entry} #${r.n}: ${r.detail}\n    ${r.expr}`);
    expect(errs).toEqual([]);
  });
});
