// Constraints and filters (with, without, filter-stockpile and the predicate tools),
// interval control, note names, and a few inspection tools.

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { apply, defineSpecial, evaluate } from '../eval.js';
import { numericResult } from '../numeric.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Num, type Source } from '../source.js';
import { noteName } from '../symbols.js';
import { type FnV, type Value, NIL, T, bool, equal, float, int, list, print, sym, truthy, typeName } from '../values.js';
import { convertObject, resolveObject } from './masks.js';
import { filterValues } from '../transform.js';
import { given, once, pull } from './util.js';

const fn = (name: string, call: (x: Value, c: Ctx) => boolean): FnV => ({ t: 'fn', name, call: (args, c) => bool(call(args[0] ?? NIL, c)) });

const isNum = (v: Value): v is Extract<Value, { t: 'int' | 'float' }> => v.t === 'int' || v.t === 'float';
const same = (x: Value, y: Value) => equal(x, y) || (isNum(x) && isNum(y) && x.v === y.v);
const pc = (x: number) => ((Math.round(x) % 12) + 12) % 12;

/** Does X match CONSTRAINT (a function, a list or stockpile of values, or one value)? */
function matches(constraint: Value, x: Value, c: Ctx): boolean {
  if (constraint.t === 'fn' || constraint.t === 'sym') return truthy(apply(constraint, [x], c));
  const s = sequenceOf(constraint);
  if (s) return s.some((v) => same(v, x));
  return same(constraint, x);
}

function filtered(name: string, constraint: Value, gen: Value, stopV: Value | undefined, keep: boolean, ctx: Ctx) {
  const src = toSource(gen);
  const stop = given(stopV) ? Math.round(once(stopV, ctx, 'stop').v) : 100;
  const cons = resolveObject(constraint, ctx);
  return closure(name, (c) => {
    for (let t = 0; t < stop; t++) {
      const v = src.next(c);
      // A chord passes WITH if any note passes, and fails WITHOUT if any note is excluded.
      const ok = v.t === 'list'
        ? (keep ? v.items.some((x) => matches(cons, x, c)) : !v.items.some((x) => matches(cons, x, c)))
        : matches(cons, v, c) === keep;
      if (ok) return v;
    }
    throw new AcError(`${name}: no allowed value was produced in ${stop} attempts — try :stop with a larger number, or a looser constraint`);
  });
}

define({
  name: 'with', kind: 'generator', family: 'filters', params: ['constraint', 'generator-or-stockpile'], keys: { stop: undefined },
  summary: 'Only values that pass CONSTRAINT (a list of values, a value, or a function such as (anything < 60)).',
  impl: (a, ctx) => filtered('with', a.constraint!, a['generator-or-stockpile']!, a.stop, true, ctx),
});

define({
  name: 'without', kind: 'generator', family: 'filters', params: ['value', 'generator-or-stockpile'], keys: { stop: undefined },
  summary: 'Values from the generator except those matching VALUE (a value, a list of values, or a function).',
  impl: (a, ctx) => filtered('without', a.value!, a['generator-or-stockpile']!, a.stop, false, ctx),
});

define({
  name: 'predicate', aliases: ['anything'], kind: 'tool', family: 'filters', params: ['function'], rest: 'values',
  summary: 'A test for with, without and filter-stockpile: (anything < 60) tests (< x 60); (anything inside 60 70) tests (inside 60 x 70).',
  impl: (a) => {
    const f = a.function!, r = a.rest ?? [];
    if (r.length > 2) throw new AcError('predicate takes a function and at most two values');
    return fn('predicate', (x, c) => truthy(apply(f, r.length === 2 ? [r[0], x, r[1]] : [x, ...r], c)));
  },
});

define({ name: 'inside', kind: 'lisp', family: 'filters', params: ['low', 'x', 'high'], impl: (a, c) => { const [l, x, h] = [a.low!, a.x!, a.high!].map((v) => toNum(v, c).v); return bool(x >= l && x <= h); } });
define({ name: 'outside', kind: 'lisp', family: 'filters', params: ['low', 'x', 'high'], impl: (a, c) => { const [l, x, h] = [a.low!, a.x!, a.high!].map((v) => toNum(v, c).v); return bool(x < l || x > h); } });

const numTest = (name: string, params: string[], test: (x: number, p: number[]) => boolean, summary: string) =>
  define({
    name, kind: 'tool', family: 'filters', params, summary,
    impl: (a) => {
      const srcs = params.map((p) => toSource(a[p]!));
      return fn(name, (x, c) => test(toNum(x, c).v, srcs.map((s) => pull(s, c, name).v)));
    },
  });
numTest('low-pass', ['threshold'], (x, [t]) => x <= t, 'Passes values <= THRESHOLD.');
numTest('high-pass', ['threshold'], (x, [t]) => x >= t, 'Passes values >= THRESHOLD.');
numTest('band-pass', ['low', 'high'], (x, [l, h]) => x >= l && x <= h, 'Passes values from LOW to HIGH.');
numTest('band-reject', ['low', 'high'], (x, [l, h]) => x < l || x > h, 'Passes values outside LOW-HIGH.');

define({
  name: 'bank', kind: 'tool', family: 'filters', rest: 'limits',
  summary: 'Passes values inside any of the bands low1-high1, low2-high2, ...',
  impl: (a, ctx) => {
    const r = (a.rest ?? []).map((v) => toNum(v, ctx, 'limit').v);
    if (r.length % 2) throw new AcError('bank needs pairs of low and high limits');
    return fn('bank', (x, c) => { const v = toNum(x, c).v; for (let i = 0; i < r.length; i += 2) if (v >= r[i] && v <= r[i + 1]) return true; return false; });
  },
});

define({
  name: 'probability-filter', kind: 'tool', family: 'filters', rest: 'limits-and-probabilities',
  summary: 'Passes values from LOW to HIGH with PROBABILITY (0-1), for any number of LOW HIGH PROBABILITY groups.',
  impl: (a, ctx) => {
    const r = (a.rest ?? []).map((v) => toNum(v, ctx, 'limit').v);
    if (!r.length || r.length % 3) throw new AcError('probability-filter needs groups of low high probability');
    return fn('probability-filter', (x, c) => {
      const v = toNum(x, c).v;
      for (let i = 0; i < r.length; i += 3) if (v >= r[i] && v <= r[i + 1]) return c.rng.uniform(0, 1) < r[i + 2];
      return false;
    });
  },
});

define({
  name: 'pitch-class', kind: 'tool', family: 'filters', rest: 'values',
  summary: 'A test that is true for the given pitch classes (0 = C ... 11 = B).',
  impl: (a, ctx) => {
    const set = new Set((a.rest ?? []).map((v) => pc(toNum(v, ctx, 'pitch class').v)));
    return fn('pitch-class', (x, c) => set.has(pc(toNum(x, c).v)));
  },
});

const pcFilter = (name: string, keep: boolean) =>
  define({
    name, kind: 'tool', family: 'filters', params: ['stockpile'],
    summary: keep ? 'Passes values whose pitch class is in the stockpile.' : 'Rejects values whose pitch class is in the stockpile.',
    impl: (a, ctx) => {
      const set = new Set(needSequence(a.stockpile!, name).map((v) => pc(toNum(v, ctx).v)));
      return fn(name, (x, c) => set.has(pc(toNum(x, c).v)) === keep);
    },
  });
pcFilter('pitch-class-filter', true);
pcFilter('reject-pitch-class-filter', false);

define({
  name: 'pass-stockpile-filter', kind: 'tool', family: 'filters', params: ['stockpile'],
  summary: 'Passes values contained in the list or stockpile.',
  impl: (a) => { const s = needSequence(a.stockpile!, 'pass-stockpile-filter'); return fn('pass-stockpile-filter', (x) => s.some((v) => same(v, x))); },
});

define({
  name: 'repetition-filter', kind: 'tool', family: 'filters',
  summary: 'Removes immediate repetitions.',
  impl: () => { let prev: Value | undefined; return fn('repetition-filter', (x) => { const ok = !prev || !same(prev, x); prev = x; return ok; }); },
});

define({
  name: 'duplicates', kind: 'tool', family: 'filters', keys: { diversity: undefined, 'pitch-class': undefined },
  summary: 'A test for WITHOUT that rejects values already used (until DIVERSITY new values have been chosen).',
  impl: (a) => {
    const div = given(a.diversity) ? toSource(a.diversity) : undefined;
    const byPc = given(a['pitch-class']);
    let used: Value[] = [], limit = Infinity;
    const key = (x: Value, c: Ctx): Value => (byPc ? int(pc(toNum(x, c).v)) : x);
    return fn('duplicates', (x, c) => {
      if (div && limit === Infinity) limit = Math.max(1, Math.round(pull(div, c, 'diversity').v));
      const k = key(x, c);
      if (used.some((u) => same(u, k))) return true;      // a duplicate: WITHOUT rejects it
      used.push(k);
      if (used.length >= limit) { used = []; limit = div ? Math.max(1, Math.round(pull(div, c, 'diversity').v)) : Infinity; }
      return false;
    });
  },
});

define({
  name: 'more-than', kind: 'tool', family: 'filters', rest: 'constraints',
  summary: 'A test for WITHOUT allowing each listed value at most N times: (more-than 2 60 2 67), optionally ending :pitch-class t.',
  impl: (a, ctx) => {
    const r = [...(a.rest ?? [])];
    let byPc = false;
    const kwAt = r.findIndex((v) => v.t === 'kw' && v.name === 'pitch-class');
    if (kwAt >= 0) { byPc = truthy(r[kwAt + 1] ?? NIL); r.splice(kwAt, 2); }
    if (r.length % 2) throw new AcError('more-than needs pairs of a count and a value');
    const lim: { n: number; v: Value; used: number }[] = [];
    for (let i = 0; i < r.length; i += 2) lim.push({ n: Math.round(toNum(r[i], ctx, 'count').v), v: r[i + 1], used: 0 });
    const hit = (l: { v: Value }, x: Value, c: Ctx) => (byPc ? pc(toNum(l.v, c).v) === pc(toNum(x, c).v) : same(l.v, x) || (isNum(x) && toNum(l.v, c).v === x.v));
    return fn('more-than', (x, c) => {
      const l = lim.find((e) => hit(e, x, c));
      if (!l) return false;
      if (l.used >= l.n) return true;
      l.used++;
      return false;
    });
  },
});

const logic = (name: string, combine: (rs: boolean[]) => boolean, summary: string) =>
  define({
    name, kind: 'tool', family: 'filters', rest: 'functions', summary,
    impl: (a) => { const fs = a.rest ?? []; return fn(name, (x, c) => combine(fs.map((f) => matches(f, x, c)))); },
  });
logic('constraint-and', (rs) => rs.every(Boolean), 'True when every constraint is true.');
logic('constraint-or', (rs) => rs.some(Boolean), 'True when any constraint is true.');
logic('constraint-not', (rs) => !rs[0], 'The opposite of a constraint.');

define({
  name: 'filter-stockpile', kind: 'tool', family: 'filters', params: ['stockpile', 'filter'],
  summary: 'The values of a list or stockpile that pass the filter.',
  impl: (a, ctx) => {
    const vals = needSequence(resolveObject(a.stockpile!, ctx), 'filter-stockpile');
    const f = a.filter!;
    if (f.t === 'obj' && f.kind === 'section-filter') return list(filterValues(vals, f, ctx));
    return list(vals.filter((v) => matches(f, v, ctx)));
  },
});

// ---------- intervals ----------

function intervalGen(name: string, allow: boolean) {
  define({
    name, kind: 'generator', family: 'filters', params: ['generator', 'interval-or-list'],
    keys: allow ? { 'pitch-class': undefined, stop: undefined } : { 'pitch-class': undefined, stop: undefined, previous: undefined },
    summary: allow ? 'Only intervals in the list between successive values.' : 'No interval in the list between successive values.',
    impl: (a, ctx) => {
      const src = toSource(a.generator!);
      const iv = a['interval-or-list']!;
      const ivs = (sequenceOf(iv) ?? [iv]).map((v) => toNum(v, ctx, 'interval').v);
      const byPc = given(a['pitch-class']);
      const stop = given(a.stop) ? Math.round(once(a.stop, ctx, 'stop').v) : 100;
      let prev: number | undefined = given(a.previous) ? once(a.previous, ctx, 'previous').v : undefined;
      const dist = (x: number, y: number) => {
        if (!byPc) return Math.abs(x - y);
        const d = Math.abs(pc(x) - pc(y));
        return Math.min(d, 12 - d);
      };
      return closure(name, (c) => {
        for (let t = 0; t < stop; t++) {
          const v = src.next(c);
          const x = toNum(v, c).v;
          const ok = prev === undefined || ivs.some((i) => Math.abs(dist(x, prev!) - (byPc ? Math.min(Math.abs(i) % 12, 12 - (Math.abs(i) % 12)) : Math.abs(i))) < 1e-9) === allow;
          if (ok) { prev = x; return v; }
        }
        throw new AcError(`${name}: no suitable interval was found in ${stop} attempts — try :stop with a larger number`);
      });
    },
  });
}
intervalGen('allow-interval', true);
intervalGen('block-interval', false);

define({
  name: 'round-off', aliases: ['ro'], kind: 'generator', family: 'arithmetic', params: ['value', 'unit'],
  summary: 'Values (or each note of a chord) rounded to UNIT; both may change over time.',
  impl: (a) => {
    const vS = toSource(a.value!), uS = toSource(a.unit!);
    return closure('round-off', (c) => {
      const v = vS.next(c), u = pull(uS, c, 'unit');
      const one = (x: Value): Value => {
        if (x.t === 'list') return list(x.items.map(one));
        const n = toNum(x, c);
        return numericResult(n.v, n.isInt && u.isInt, u.isInt ? int(u.v) : float(u.v), c);
      };
      return one(v);
    });
  },
});

// ---------- note names ----------

function nameOf(v: Value, c: Ctx, withFloat: boolean): Value {
  if (v.t === 'list') return list(v.items.map((x) => nameOf(x, c, withFloat)));
  const n = toNum(v, c, 'pitch').v;
  const base = noteName(n, c.env.prefs);
  if (!withFloat) return sym(base);
  const frac = Math.round((n - Math.round(n)) * 100) / 100;
  return sym(frac ? `${base}(${frac > 0 ? '+' : ''}${frac})` : base);
}

define({
  name: 'midi->notename', kind: 'generator', family: 'pitch', params: ['input'], keys: { float: undefined },
  summary: 'MIDI numbers (or chords) as note names, e.g. 60 -> c4.',
  impl: (a) => { const s = toSource(a.input!); const f = given(a.float); return closure('midi->notename', (c) => nameOf(s.next(c), c, f)); },
});

define({
  name: 'stockpile->notename', kind: 'tool', family: 'pitch', params: ['stockpile'], keys: { float: undefined },
  summary: 'The values of a list or stockpile as note names.',
  impl: (a, ctx) => list(needSequence(a.stockpile!, 'stockpile->notename').map((v) => nameOf(v, ctx, given(a.float)))),
});

// ---------- inspection ----------

type SecNote = { start: number; dur: number; pitch: number | number[]; vel: number };
const notesOf = (t: Value): SecNote[] => ((t as { data: { section?: { notes: SecNote[] } } }).data.section?.notes ?? []);

function valuesOf(thing: Value, n: number, ctx: Ctx): Value[] {
  const t = resolveObject(thing, ctx);
  if (t.t === 'closure') return Array.from({ length: n }, () => t.src.next(ctx));
  if (t.t === 'obj' && (t.kind === 'shape' || t.kind === 'mask')) {
    const d = t.data as { points?: number[]; top?: number[]; bottom?: number[] };
    return (d.points ?? [...(d.top ?? []), ...(d.bottom ?? [])]).map(float);
  }
  if (t.t === 'obj' && t.kind === 'section') {
    return notesOf(t).map((x) => (Array.isArray(x.pitch) ? list(x.pitch.map((p) => numericResult(p, Number.isInteger(p)))) : numericResult(x.pitch, Number.isInteger(x.pitch))));
  }
  const s = sequenceOf(t);
  if (!s) throw new AcError(`expected a list, stockpile, shape or generator, got ${typeName(t)} ${print(t)}`);
  return s;
}

define({
  name: 'make-histogram', kind: 'tool', family: 'inspection', params: ['sequence-or-function'],
  keys: { title: undefined, print: undefined, number: undefined, replace: undefined, round: undefined, min: undefined, max: undefined },
  summary: 'How often each value occurs, as (value count) pairs from low to high (a generator is applied NUMBER times, default 100).',
  impl: (a, ctx) => {
    const n = given(a.number) ? Math.round(once(a.number, ctx, 'number').v) : 100;
    const counts = new Map<number, { v: Value; n: number }>();
    for (const v of valuesOf(a['sequence-or-function']!, n, ctx).flatMap((x) => (x.t === 'list' ? x.items : [x]))) {
      const x = toNum(v, ctx);
      const r = given(a.round) ? numericResult(x.v, x.isInt, a.round, ctx) : numericResult(x.v, x.isInt);
      const k = toNum(r, ctx).v;
      const e = counts.get(k);
      if (e) e.n++; else counts.set(k, { v: r, n: 1 });
    }
    return list([...counts.entries()].sort((p, q) => p[0] - q[0]).map(([, e]) => list([e.v, int(e.n)])));
  },
});

define({
  name: 'find-range', kind: 'tool', family: 'inspection', params: ['thing'], keys: { n: undefined, chord: T, parameter: undefined },
  summary: 'The minimum and maximum of a list, stockpile, shape, section or generator (applied N times, default 1000).',
  impl: (a, ctx) => {
    const n = given(a.n) ? Math.round(once(a.n, ctx, 'n').v) : 1000;
    let t = resolveObject(a.thing!, ctx);
    if (t.t === 'obj' && t.kind === 'section' && given(a.parameter)) {
      const p = (a.parameter as { name?: string }).name ?? '';
      if (p === 'duration') t = list(notesOf(t).map((x) => float(x.dur)));
      else if (p === 'velocity') t = list(notesOf(t).map((x) => int(x.vel)));
    }
    const vals = valuesOf(t, n, ctx);
    const range = (xs: number[]) => list([float(Math.min(...xs)), float(Math.max(...xs))]);
    if (!given(a.chord) && vals.some((v) => v.t === 'list')) {
      const dims = (vals[0] as { items: Value[] }).items.length;
      return list(Array.from({ length: dims }, (_, i) => range(vals.map((v) => toNum((v as { items: Value[] }).items[i], ctx).v))));
    }
    const xs = vals.flatMap((v) => (v.t === 'list' ? v.items : [v])).map((v) => toNum(v, ctx).v);
    if (!xs.length) throw new AcError('nothing to find the range of');
    return range(xs);
  },
});

define({
  name: 'get-length', kind: 'tool', family: 'inspection', params: ['object'],
  summary: 'The number of values in a stockpile or list, points in a shape, or start times in a section.',
  impl: (a, ctx) => {
    const t = resolveObject(a.object!, ctx);
    if (t.t === 'obj' && t.kind === 'shape') return int((t.data as { points: number[] }).points.length);
    if (t.t === 'obj' && t.kind === 'mask') return int((t.data as { top: number[] }).top.length);
    if (t.t === 'obj' && t.kind === 'section') return int(new Set(notesOf(t).map((x) => x.start)).size);
    const s = sequenceOf(t);
    if (!s) throw new AcError(`get-length needs a stockpile, list, shape or section, got ${typeName(t)} ${print(t)}`);
    return int(s.length);
  },
});

define({
  name: 'rearrange-stockpile', aliases: ['rs'], kind: 'tool', family: 'lists', params: ['stockpile', 'type'], optional: ['a', 'b'],
  summary: 'A rearranged copy: shuffle, swap A B, rotate-left A, rotate-right A, adjacent A, or order A.',
  impl: (a, ctx) => {
    const s = [...needSequence(a.stockpile!, 'rearrange-stockpile')];
    const type = a.type!.t === 'sym' ? a.type!.name : '';
    const A = given(a.a) ? toSource(a.a) : undefined, B = given(a.b) ? toSource(a.b) : undefined;
    const num = (src: Source | undefined, d: number) => (src ? Math.round(pull(src, ctx, 'position').v) : d);
    const at = (k: number) => { if (k < 1 || k > s.length) throw new AcError(`position ${k} is outside 1-${s.length}`); return k - 1; };
    switch (type) {
      case 'shuffle':
        for (let i = s.length - 1; i > 0; i--) { const j = ctx.rng.index(i + 1); [s[i], s[j]] = [s[j], s[i]]; }
        return list(s);
      case 'swap': { const i = at(num(A, 1)), j = at(num(B, 2)); [s[i], s[j]] = [s[j], s[i]]; return list(s); }
      case 'rotate-left': { const k = ((num(A, 1) % s.length) + s.length) % s.length; return list([...s.slice(k), ...s.slice(0, k)]); }
      case 'rotate-right': { const k = ((num(A, 1) % s.length) + s.length) % s.length; return list([...s.slice(s.length - k), ...s.slice(0, s.length - k)]); }
      case 'adjacent': { const i = at(num(A, 1)); const j = (i + 1) % s.length; [s[i], s[j]] = [s[j], s[i]]; return list(s); }
      case 'order': {
        if (!a.a) throw new AcError('order needs A: the positions to read');
        const seq = sequenceOf(a.a);
        const len = seq ? seq.length : s.length;
        return list(Array.from({ length: len }, () => s[at(num(A, 1))]));
      }
      default: throw new AcError(`unknown type ${print(a.type!)}: use shuffle, swap, rotate-left, rotate-right, adjacent or order`);
    }
  },
});

define({
  name: 'gather-until', kind: 'tool', family: 'rhythm', params: ['input', 'total'], optional: ['clock-unit', 'always-less', 'min', 'stop'],
  summary: 'A list of values from INPUT whose absolute values add up to TOTAL (or seconds of CLOCK-UNIT ms).',
  impl: (a, ctx) => {
    const src = toSource(a.input!);
    const clock = given(a['clock-unit']) ? once(a['clock-unit'], ctx, 'clock-unit').v : undefined;
    const total = once(a.total!, ctx, 'total').v * (clock ? 1000 / clock : 1);
    const less = given(a['always-less']);
    const min = given(a.min) ? once(a.min, ctx, 'min').v : 0;
    const stop = given(a.stop) ? Math.round(once(a.stop, ctx, 'stop').v) : 500;
    const out: Value[] = [];
    let sum = 0;
    while (sum < total - 1e-9) {
      if (out.length > 100000) throw new AcError('gather-until: the input never adds up to the total');
      let v: Value | undefined;
      if (!less) v = src.next(ctx);
      else {
        if (total - sum < min) break;
        for (let t = 0; t < stop && !v; t++) { const x = src.next(ctx); if (sum + Math.abs(toNum(x, ctx).v) <= total + 1e-9) v = x; }
        if (!v) break;
      }
      const x = Math.abs(toNum(v, ctx).v);
      if (x === 0 && !less) throw new AcError('gather-until: the input produces 0, so the total is never reached');
      out.push(v); sum += x;
    }
    return list(out);
  },
});

define({
  name: 'sum', kind: 'tool', family: 'arithmetic', params: ['thing'], optional: ['number'],
  summary: 'The sum of a list or stockpile, or of NUMBER values (default 100) of a generator.',
  impl: (a, ctx) => {
    const n = given(a.number) ? Math.round(once(a.number, ctx, 'number').v) : 100;
    const vs = valuesOf(a.thing!, n, ctx).map((v) => toNum(v, ctx));
    return numericResult(vs.reduce((s, x) => s + x.v, 0), vs.every((x) => x.isInt));
  },
});

// ---------- act-if: (act-if source  test [arg] result  else test [arg] result ... else default) ----------

defineSpecial('act-if', (form, ctx, scope) => {
  const parts = form.items.slice(1);
  if (!parts.length) throw new AcError('act-if needs a source');
  const source = toSource(evaluate(parts[0], ctx, scope));
  // Split the rest at ELSE.
  const groups: Value[][] = [[]];
  for (const p of parts.slice(1)) {
    if (p.t === 'sym' && p.name === 'else') groups.push([]); else groups[groups.length - 1].push(p);
  }
  if (groups.length < 2) throw new AcError('act-if needs at least one ELSE clause');
  const ev = (v: Value) => evaluate(v, ctx, scope);
  const clauses = groups.map((g, i) => {
    const last = i === groups.length - 1;
    if (last && g.length === 1) return { result: g[0] };
    if (g.length !== 2 && g.length !== 3) throw new AcError(`act-if clause ${i + 1} should be: test [value] result`);
    return { test: ev(g[0]), arg: g.length === 3 ? ev(g[1]) : undefined, result: g[g.length - 1] };
  });
  const results = clauses.map((cl) => (cl.result.t === 'sym' && cl.result.name === 'current' ? undefined : toSource(ev(cl.result))));
  return closure('act-if', (c) => {
    const x = source.next(c);
    for (let i = 0; i < clauses.length; i++) {
      const cl = clauses[i];
      const ok = !('test' in cl) || !cl.test || truthy(apply(cl.test, cl.arg !== undefined ? [x, cl.arg] : [x], c));
      if (ok) return results[i] ? results[i]!.next(c) : x;
    }
    return NIL;
  });
});

void convertObject; void (null as unknown as Num);
