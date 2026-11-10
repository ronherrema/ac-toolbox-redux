// Rule stockpiles (context-free grammars) and REWRITE, communities, sound files
// written from numbers, and the default note structure WILHELMUS.

import { Ctx, DEFAULT_OBJECTS, type Environment } from '../context.js';
import { define, lookupFn } from '../define.js';
import { AcError } from '../errors.js';
import { evaluate, isSpecial } from '../eval.js';
import { readAll, readOne } from '../reader.js';
import { closure, toNum, toSource } from '../source.js';
import { builtinNumber } from '../symbols.js';
import { type ObjV, type Value, int, list, print } from '../values.js';
import { given } from './util.js';
import { convertObject } from './masks.js';
import { nsValue, toNS } from '../sections/structure.js';

export interface Rules { rules: [string, string][] }

/** "lhs -> rhs" pairs from the text of a rule stockpile. */
export function parseRules(text: string): Rules {
  const forms = readAll(text);
  const rules: [string, string][] = [];
  for (let i = 0; i < forms.length; i += 3) {
    const [l, arrow, r] = [forms[i], forms[i + 1], forms[i + 2]];
    if (l?.t !== 'sym' || arrow?.t !== 'sym' || arrow.name !== '->' || r === undefined) {
      throw new AcError(`rules are written  name -> replacement ; rule ${i / 3 + 1} is not (${[l, arrow, r].filter(Boolean).map((x) => print(x!)).join(' ')})`);
    }
    if (rules.some(([n]) => n === l.name)) throw new AcError(`${l.name} has two rules`);
    rules.push([l.name, print(r)]);
  }
  if (!rules.length) throw new AcError('write at least one rule: name -> replacement');
  return { rules };
}

export const rulesObj = (name: string, r: Rules): ObjV => ({ t: 'obj', name, kind: 'rules', data: r });

const isCall = (f: Value, ctx: Ctx) => f.t === 'list' && f.items[0]?.t === 'sym'
  && (!!lookupFn(f.items[0].name) || isSpecial(f.items[0].name) || ctx.env.userFns.has(f.items[0].name));

define({
  name: 'rewrite', kind: 'tool', family: 'lists', params: ['symbol', 'rule-system'], keys: { reality: { t: 'true' }, sequence: undefined },
  summary: 'Rewrites SYMBOL with the rules of a rule stockpile until only symbols without rules (or values) are left.',
  impl: (a, ctx) => {
    const sys = a['rule-system']!;
    const rs = sys.t === 'obj' && sys.kind === 'rules' ? (sys.data as Rules) : undefined;
    if (!rs) throw new AcError(`rewrite needs a rule stockpile, got ${print(sys)}`);
    const table = new Map(rs.rules.map(([l, r]) => [l, readOne(r)]));
    const reality = a.reality!.t !== 'nil';
    const out: Value[] = [];
    let steps = 0;
    const terminal = (v: Value) => {
      if (v.t === 'sym' && reality) {
        const o = ctx.env.getObject(v.name);
        if (o) return out.push(o);
        const n = builtinNumber(v.name, ctx.env.prefs);
        if (n !== undefined) return out.push(int(n));
        throw new AcError(`${v.name} has no rule and is not an object or a known symbol (use :reality nil for words)`);
      }
      out.push(v);
    };
    const expand = (v: Value, depth: number): void => {
      if (++steps > 100000) throw new AcError('the rules rewrite more than 100000 times: does a rule lead back to itself?');
      if (depth > 200) throw new AcError('the rules nest more than 200 deep: does a rule lead back to itself?');
      if (v.t === 'sym' && table.has(v.name)) {
        const rhs = table.get(v.name)!;
        // A call (produce, random-choice, a-note ...) is evaluated afresh each time; a plain list is a list of symbols.
        const r = isCall(rhs, ctx) || (rhs.t === 'list' && rhs.items[0]?.t === 'sym' && rhs.items[0].name === 'quote') ? evaluate(rhs, ctx) : rhs;
        return expand(r, depth + 1);
      }
      if (v.t === 'closure') return expand(v.src.next(ctx), depth + 1);
      if (v.t === 'list') { for (const x of v.items) expand(x, depth + 1); return; }
      terminal(v);
    };
    const start = a.symbol!;
    if (start.t !== 'sym') throw new AcError("rewrite starts with a quoted name, e.g. (rewrite 'sentence grammar1)");
    expand(start, 0);
    if (given(a.sequence)) return nsValue({ k: 'seq', items: out.map((v, i) => toNS(v, ctx, `element ${i + 1}`)) });
    return list(out);
  },
});

// ---------- sound files ----------

export interface SoundOutput { sound: { rate: number; samples: number[] } }

/** NUMBER values of EXPRESSION as 16-bit samples; with MIN and MAX the values are scaled to full range. */
export function makeSound(input: Record<string, string>, env: Environment, ctx: Ctx): SoundOutput {
  const field = (f: string) => {
    const t = input[f]?.trim();
    if (!t) return undefined;
    try { return evaluate(readOne(t), ctx); } catch (e) { if (e instanceof AcError && !e.field) e.field = f; throw e; }
  };
  const expr = field('expression');
  if (!expr) throw Object.assign(new AcError('expression is empty'), { field: 'expression' });
  const nv = field('number');
  const n = nv ? Math.round(toNum(nv.t === 'closure' ? nv.src.next(ctx) : nv, ctx, 'number').v) : env.sampleRate;
  if (!(n > 0 && n <= env.sampleRate * 600)) throw Object.assign(new AcError(`number should be 1 to ${env.sampleRate * 600} samples (10 minutes)`), { field: 'number' });
  const mn = field('minimum'), mx = field('maximum');
  // Shapes and masks are converted to NUMBER values between MINIMUM and MAXIMUM (default the full range);
  // stockpiles, lists and generators are written as they are.
  if (expr.t === 'obj' && (expr.kind === 'shape' || expr.kind === 'mask')) {
    const lo = mn ? toNum(mn, ctx, 'minimum') : { v: -32767, isInt: true }, hi = mx ? toNum(mx, ctx, 'maximum') : { v: 32767, isInt: true };
    const vals = convertObject(expr, n, lo, hi, {}, ctx);
    return { sound: { rate: env.sampleRate, samples: vals.map((v) => Math.max(-32768, Math.min(32767, Math.round(toNum(v, ctx, 'sample').v)))) } };
  }
  const src = toSource(expr);
  const samples = new Array<number>(n);
  for (let i = 0; i < n; i++) samples[i] = Math.max(-32768, Math.min(32767, Math.round(toNum(src.next(ctx), ctx, 'sample').v)));
  return { sound: { rate: env.sampleRate, samples } };
}

/** A 16-bit mono WAVE file. */
export function wavBytes(s: SoundOutput['sound']): Uint8Array {
  const n = s.samples.length, buf = new ArrayBuffer(44 + n * 2), dv = new DataView(buf);
  const w = (o: number, t: string) => { for (let i = 0; i < 4; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, s.rate, true); dv.setUint32(28, s.rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, s.samples[i], true);
  return new Uint8Array(buf);
}

// ---------- the default note structure WILHELMUS ----------

// The toolbox's own transcription, from the rule system in the help for REWRITE (62 notes).
const WILHELMUS_RULES = `
wilhelmus -> (a a b a1)
a -> (first-half-a second-half-a)
b -> (first-half-b second-half-b)
a1 -> (first-half-a1 second-half-a1)
first-half-a -> (n1 n6 n6 n8 n12 n14 n8 n13)
second-half-a -> (n8 n12 n15 n13 n8 n5 n9 n7)
first-half-b -> (n12 n14 n16 n17 n16 n15 n13)
second-half-b -> (n8 n12 n15 n13 n9 n6 n11)
first-half-a1 -> (n1 n5 n3 n5 n8 n13 n10 n6 n4 n1)
second-half-a1 -> (n2 n3 n6 n6 n4 n7)
n1 -> (a-note 2 62 64 1)
n2 -> (a-note 1 64 64 1)
n3 -> (a-note 1 66 64 1)
n4 -> (a-note 2 66 64 1)
n5 -> (a-note 1 67 74 1)
n6 -> (a-note 2 67 64 1)
n7 -> (a-note 6 67 64 1)
n8 -> (a-note 1 69 64 1)
n9 -> (a-note 2 69 64 1)
n10 -> (a-note 4 69 64 1)
n11 -> (a-note 6 69 64 1)
n12 -> (a-note 1 71 64 1)
n13 -> (a-note 2 71 64 1)
n14 -> (a-note 1 72 64 1)
n15 -> (a-note 2 72 64 1)
n16 -> (a-note 6 74 64 1)
n17 -> (a-note 2 76 64 1)`;

let wilhelmus: ObjV | undefined;
export function wilhelmusValue(env: Environment): ObjV {
  if (!wilhelmus) {
    const ctx = new Ctx(env, 1);
    const r = lookupFn('rewrite')!.impl({ symbol: { t: 'sym', name: 'wilhelmus' }, 'rule-system': rulesObj('wilhelmus-rules', parseRules(WILHELMUS_RULES)), reality: { t: 'true' }, sequence: { t: 'true' } }, ctx) as ObjV;
    wilhelmus = { ...r, data: r.data };
  }
  return wilhelmus;
}
DEFAULT_OBJECTS.push((env) => ({ ...wilhelmusValue(env), name: 'wilhelmus' }));

void closure;
