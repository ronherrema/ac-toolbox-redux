// Selection generators: choosing among values, patterns, stockpiles and generators.

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { apply } from '../eval.js';
import { numericResult } from '../numeric.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Source } from '../source.js';
import { type ObjV, type Value, NIL, equal, float, int, list, print, truthy, typeName } from '../values.js';
import { convertObject, resolveObject } from './masks.js';
import { given, once, pull } from './util.js';

/** A list, stockpile or a symbol naming a stockpile. */
function patternOf(v: Value, ctx: Ctx, what: string): Value[] {
  return needSequence(resolveObject(v, ctx), what);
}

export const sameValue = (x: Value, y: Value) =>
  equal(x, y) || ((x.t === 'int' || x.t === 'float') && (y.t === 'int' || y.t === 'float') && x.v === y.v);

define({
  name: 'choice-generator', kind: 'generator', family: 'series', params: ['stockpile', 'generator'],
  summary: 'Reads a stockpile with a generator of percentages (0 = first element, 100 = last).',
  impl: (a) => {
    const items = needSequence(a.stockpile!, 'choice-generator stockpile');
    const g = toSource(a.generator!);
    return closure('choice-generator', (c) => {
      const p = pull(g, c, 'generator').v;
      return items[Math.max(0, Math.min(items.length - 1, Math.floor((p / 100) * items.length)))];
    });
  },
});

define({
  name: 'do-the-next-thing', kind: 'generator', family: 'series', params: ['object'],
  summary: 'The next element of anything: a generator is applied, a list is looped through, a constant repeats.',
  impl: (a) => (a.object!.t === 'closure' ? a.object! : closure('do-the-next-thing', ((s: Source) => (c: Ctx) => s.next(c))(toSource(a.object!)))),
});

define({
  name: 'take-one', kind: 'tool', family: 'series', params: ['thing'],
  summary: 'One value from a generator, stockpile or controller.',
  impl: (a, ctx) => toSource(a.thing!).next(ctx),
});

define({
  name: 'group', kind: 'generator', family: 'series', params: ['for-value', 'for-repetitions'],
  summary: 'Each value is repeated a number of times; both may change over time.',
  impl: (a) => {
    const v = toSource(a['for-value']!), r = toSource(a['for-repetitions']!);
    let cur: Value = NIL, left = 0;
    return closure('group', (c) => {
      let guard = 0;
      while (left <= 0) {
        cur = v.next(c);
        left = Math.round(pull(r, c, 'for-repetitions').v);
        if (++guard > 1000) throw new AcError('group: for-repetitions keeps producing 0');
      }
      left--;
      return cur;
    });
  },
});

define({
  name: 'stutter', kind: 'generator', family: 'series', params: ['number', 'thing', 'stutter'],
  summary: 'NUMBER values from THING, then its last value repeated STUTTER times, and so on.',
  impl: (a) => {
    const nS = toSource(a.number!), thing = toSource(a.thing!), sS = toSource(a.stutter!);
    let phase: 'run' | 'stutter' = 'stutter', left = 0, last: Value = NIL;
    return closure('stutter', (c) => {
      let guard = 0;
      while (left <= 0) {
        phase = phase === 'run' ? 'stutter' : 'run';
        left = Math.round(pull(phase === 'run' ? nS : sS, c, phase === 'run' ? 'number' : 'stutter').v);
        if (++guard > 1000) throw new AcError('stutter: the counts keep producing 0');
      }
      left--;
      if (phase === 'run') last = thing.next(c);
      return last;
    });
  },
});

define({
  name: 'sample', kind: 'generator', family: 'series', params: ['generator', 'n'],
  summary: 'The first value of GENERATOR, then every Nth value after it; N may change over time.',
  impl: (a) => {
    const g = toSource(a.generator!), nS = toSource(a.n!);
    let started = false;
    return closure('sample', (c) => {
      if (!started) { started = true; return g.next(c); }
      const n = Math.max(1, Math.round(pull(nS, c, 'n').v));
      let v: Value = NIL;
      for (let i = 0; i < n; i++) v = g.next(c);
      return v;
    });
  },
});

define({
  name: 'select-generator', kind: 'generator', family: 'series', params: ['generator'], optional: ['repetitions'],
  summary: 'Chooses one of several generators each time (or every REPETITIONS values) and applies it.',
  impl: (a) => {
    const chooser = toSource(a.generator!);
    const reps = given(a.repetitions) ? toSource(a.repetitions) : undefined;
    let cur: Source | undefined, left = 0;
    return closure('select-generator', (c) => {
      if (!cur || left <= 0) {
        cur = toSource(chooser.next(c));
        left = reps ? Math.max(1, Math.round(pull(reps, c, 'repetitions').v)) : 1;
      }
      left--;
      return cur.next(c);
    });
  },
});

define({
  name: 'select-patterns', kind: 'generator', family: 'series', params: ['selector'], optional: ['choice'],
  summary: 'Plays through a chosen pattern (list or stockpile), then chooses the next pattern.',
  impl: (a, ctx) => {
    const sel = a.selector!;
    // A list of patterns is read in order; anything else chooses one each time.
    const isListOfPatterns = sel.t === 'list' && sel.items.every((p) => p.t === 'list' || p.t === 'sym' || p.t === 'obj');
    const chooser = toSource(isListOfPatterns ? sel : sel);
    const choice = given(a.choice) ? a.choice : undefined;
    let left = 0, src: Source | undefined;
    void ctx;
    return closure('select-patterns', (c) => {
      if (!src || left <= 0) {
        const pat = patternOf(chooser.next(c), c, 'pattern');
        left = pat.length;
        src = choice ? toSource(apply(choice, [list(pat)], c)) : toSource(list(pat));
      }
      left--;
      return src.next(c);
    });
  },
});

define({
  name: 'select-stockpiles', kind: 'generator', family: 'series', params: ['counter', 'function', 'choice'], rest: 'args',
  summary: 'Applies a choice function to a stockpile that changes every COUNTER values.',
  impl: (a) => {
    const counter = toSource(a.counter!), fn = a.function!, choice = toSource(a.choice!), args = a.rest ?? [];
    let left = 0, src: Source | undefined;
    return closure('select-stockpiles', (c) => {
      if (!src || left <= 0) {
        left = Math.max(1, Math.round(pull(counter, c, 'counter').v));
        const stock = list(patternOf(choice.next(c), c, 'stockpile'));
        src = toSource(apply(fn, [stock, ...args], c));
      }
      left--;
      return src.next(c);
    });
  },
});

// ---------- select-generator-by-condition ----------

interface Clause { test?: Value; arg?: Value; thing: Value; src?: Source }

define({
  name: 'current', kind: 'tool', family: 'series', params: ['a'], optional: ['b', 'c'],
  summary: 'A clause for select-generator-by-condition: (current fn arg thing), (current fn thing) or (current thing).',
  impl: (a) => {
    const parts = [a.a!, a.b, a.c].filter((x): x is Value => x !== undefined);
    const clause: Clause = parts.length === 3 ? { test: parts[0], arg: parts[1], thing: parts[2] }
      : parts.length === 2 ? { test: parts[0], thing: parts[1] } : { thing: parts[0] };
    return { t: 'obj', name: 'current', kind: 'current', data: clause } as ObjV;
  },
});

define({
  name: 'select-generator-by-condition', kind: 'generator', family: 'series', params: ['value'], rest: 'condition-clauses',
  summary: 'Tests each value against CURRENT clauses and applies the generator of the first that holds.',
  impl: (a) => {
    const v = toSource(a.value!);
    const clauses = (a.rest ?? []).map((cl, i) => {
      if (cl.t !== 'obj' || cl.kind !== 'current') throw new AcError(`clause ${i + 1} should be a (current ...) expression, got ${print(cl)}`);
      return cl.data as Clause;
    });
    if (!clauses.length) throw new AcError('select-generator-by-condition needs at least one (current ...) clause');
    return closure('select-generator-by-condition', (c) => {
      const x = v.next(c);
      for (const cl of clauses) {
        const ok = !cl.test || truthy(apply(cl.test, cl.arg !== undefined ? [x, cl.arg] : [x], c));
        if (!ok) continue;
        if (cl.thing.t === 'sym' && cl.thing.name === 'this-element') return x;
        cl.src ??= toSource(cl.thing);
        return cl.src.next(c);
      }
      return NIL;
    });
  },
});

// ---------- shuffling and rearranging ----------

define({
  name: 'shuffle', kind: 'generator', family: 'series', params: ['stockpile'], optional: ['size'],
  summary: 'The stockpile in a shuffled order, optionally shuffled within groups of SIZE; reshuffled when used up.',
  impl: (a) => {
    const items = needSequence(a.stockpile!, 'shuffle stockpile');
    const size = given(a.size) ? toSource(a.size) : undefined;
    let out: Value[] = [];
    const refill = (c: Ctx) => {
      const sizes: number[] = [];
      if (!size) sizes.push(items.length);
      else {
        let total = 0;
        while (total < items.length) {
          let s = Math.max(1, Math.round(pull(size, c, 'size').v));
          if (total + s > items.length) s = items.length - total;
          sizes.push(s); total += s;
        }
      }
      let k = 0;
      for (const s of sizes) {
        const g = items.slice(k, k + s);
        for (let i = g.length - 1; i > 0; i--) { const j = c.rng.index(i + 1); [g[i], g[j]] = [g[j], g[i]]; }
        out.push(...g); k += s;
      }
    };
    return closure('shuffle', (c) => {
      if (!out.length) refill(c);
      return out.shift()!;
    });
  },
});

define({
  name: 'rearrange', kind: 'generator', family: 'series', params: ['stockpile', 'index-rule'],
  summary: 'Reads the stockpile by INDEX-RULE; each completed pass becomes the stockpile for the next pass.',
  impl: (a) => {
    let cur = [...needSequence(a.stockpile!, 'rearrange stockpile')];
    const rule = toSource(a['index-rule']!);
    let next: Value[] = [];
    return closure('rearrange', (c) => {
      const k = Math.round(pull(rule, c, 'index-rule').v);
      if (k < 1 || k > cur.length) throw new AcError(`index ${k} is outside 1-${cur.length}`);
      const v = cur[k - 1];
      next.push(v);
      if (next.length === cur.length) { cur = next; next = []; }
      return v;
    });
  },
});

// ---------- permutations ----------

function permutations(items: Value[], k: number, limit: number): Value[][] {
  const out: Value[][] = [];
  const used = new Array(items.length).fill(false);
  const cur: Value[] = [];
  const rec = () => {
    if (out.length >= limit) return;
    if (cur.length === k) { out.push([...cur]); return; }
    for (let i = 0; i < items.length && out.length < limit; i++) {
      if (used[i]) continue;
      used[i] = true; cur.push(items[i]);
      rec();
      cur.pop(); used[i] = false;
    }
  };
  rec();
  return out;
}

define({
  name: 'make-permutation', kind: 'tool', family: 'series', params: ['elements'], keys: { number: undefined, length: undefined },
  summary: 'All permutations of the elements (or the first NUMBER of them), each a list; LENGTH permutes in smaller groups.',
  impl: (a, ctx) => {
    const items = needSequence(a.elements!, 'make-permutation elements');
    const k = given(a.length) ? Math.round(once(a.length, ctx, 'length').v) : items.length;
    if (k < 1 || k > items.length) throw new AcError(`length should be 1-${items.length}`);
    const limit = given(a.number) ? Math.round(once(a.number, ctx, 'number').v) : Infinity;
    let total = 1;
    for (let i = 0; i < k; i++) total *= items.length - i;
    if (Math.min(total, limit) > 100000) throw new AcError(`that would make ${total} permutations; use :number to ask for fewer`);
    return list(permutations(items, k, limit).map(list));
  },
});

define({
  name: 'read-permutation', kind: 'generator', family: 'series', params: ['permutation'], keys: { random: undefined },
  summary: 'One element at a time from each permutation in turn (in a random order of permutations with :random t).',
  impl: (a) => {
    const perms = needSequence(a.permutation!, 'read-permutation permutation').map((p) => needSequence(p, 'permutation'));
    const random = given(a.random);
    let order: number[] = [], pi = 0, ei = 0;
    return closure('read-permutation', (c) => {
      if (!order.length || (pi >= order.length)) {
        order = perms.map((_, i) => i);
        if (random) for (let i = order.length - 1; i > 0; i--) { const j = c.rng.index(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
        pi = 0; ei = 0;
      }
      const p = perms[order[pi]];
      const v = p[ei++];
      if (ei >= p.length) { ei = 0; pi++; }
      return v;
    });
  },
});

// ---------- transition tables (Markov chains) ----------

export interface Table { order: number; rows: { key: Value[]; next: { v: Value; p: number }[] }[] }

export const tableObj = (t: Table): ObjV => ({ t: 'obj', name: `order-${t.order}`, kind: 'transition-table', data: t });

function weighted(pairs: Value[], ctx: Ctx, what: string): { v: Value; p: number }[] {
  if (pairs.length % 2) throw new AcError(`${what}: elements and probabilities should come in pairs`);
  const out: { v: Value; p: number }[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const p = toNum(pairs[i + 1], ctx, 'probability').v;
    if (p < 0) throw new AcError(`${what}: probabilities cannot be negative`);
    out.push({ v: pairs[i], p });
  }
  return out;
}

define({
  name: 'make-unconditional-table', kind: 'tool', family: 'series', rest: 'element-probability-pairs',
  summary: 'A zero-order transition table: element probability element probability ...',
  impl: (a, ctx) => tableObj({ order: 0, rows: [{ key: [], next: weighted(a.rest ?? [], ctx, 'make-unconditional-table') }] }),
});

define({
  name: 'make-conditional-table', kind: 'tool', family: 'series', rest: 'entries',
  summary: "A higher-order transition table: '(previous ...) '(next probability next probability ...) ...",
  impl: (a, ctx) => {
    const r = a.rest ?? [];
    if (!r.length || r.length % 2) throw new AcError('make-conditional-table needs pairs of a list of previous values and a list of next values with probabilities');
    const rows: Table['rows'] = [];
    for (let i = 0; i < r.length; i += 2) rows.push({ key: needSequence(r[i], 'previous values'), next: weighted(needSequence(r[i + 1], 'next values'), ctx, 'make-conditional-table') });
    const order = rows[0].key.length;
    if (rows.some((x) => x.key.length !== order)) throw new AcError('every entry of a conditional table should look at the same number of previous values');
    return tableObj({ order, rows });
  },
});

function pick(next: { v: Value; p: number }[], c: Ctx): Value {
  const total = next.reduce((s, x) => s + x.p, 0);
  if (total <= 0) throw new AcError('all probabilities in this table entry are 0');
  let r = c.rng.uniform(0, total);
  for (const x of next) { r -= x.p; if (r < 0) return x.v; }
  return next[next.length - 1].v;
}

define({
  name: 'transition', kind: 'generator', family: 'series', params: ['table'], optional: ['previous', 'use-previous'],
  summary: 'Values from a transition table (a Markov chain of any order).',
  impl: (a, ctx) => {
    const tv = a.table!;
    if (tv.t !== 'obj' || tv.kind !== 'transition-table') throw new AcError(`transition needs a table made with make-unconditional-table or make-conditional-table, got ${typeName(tv)} ${print(tv)}`);
    const t = tv.data as Table;
    let state: Value[] | undefined = given(a.previous) ? [...needSequence(a.previous, 'previous')] : undefined;
    if (state && state.length !== t.order) throw new AcError(`previous should have ${t.order} value${t.order === 1 ? '' : 's'}, the order of the table`);
    const pending: Value[] = given(a['use-previous']) && state ? [...state] : [];
    void ctx;
    return closure('transition', (c) => {
      if (pending.length) return pending.shift()!;
      if (t.order === 0) return pick(t.rows[0].next, c);
      let row = state && t.rows.find((r) => r.key.every((k, i) => sameValue(k, state![i])));
      if (!row) row = t.rows[c.rng.index(t.rows.length)];
      const v = pick(row.next, c);
      state = [...row.key.slice(1), v];
      return v;
    });
  },
});

// ---------- lookup tables ----------

define({
  name: 'make-lookup-table', kind: 'tool', family: 'series', rest: 'key-value-pairs',
  summary: 'A list of keys and values for LOOKUP: key value key value ...',
  impl: (a) => {
    const r = a.rest ?? [];
    if (r.length % 2) throw new AcError('make-lookup-table needs keys and values in pairs');
    return list([...r]);
  },
});

define({
  name: 'convert-to-lookup-table', kind: 'tool', family: 'series',
  params: ['object', 'low-key', 'high-key', 'low-value', 'high-value'], keys: { round: undefined },
  summary: 'A lookup table whose keys run LOW-KEY to HIGH-KEY and whose values are the object converted between LOW-VALUE and HIGH-VALUE.',
  impl: (a, ctx) => {
    const lk = Math.round(once(a['low-key']!, ctx, 'low-key').v), hk = Math.round(once(a['high-key']!, ctx, 'high-key').v);
    const n = Math.abs(hk - lk) + 1;
    const vals = convertObject(a.object!, n, once(a['low-value']!, ctx, 'low-value'), once(a['high-value']!, ctx, 'high-value'), { round: a.round }, ctx);
    const step = hk >= lk ? 1 : -1;
    return list(vals.flatMap((v, i) => [int(lk + i * step), v]));
  },
});

define({
  name: 'lookup', kind: 'generator', family: 'series', params: ['to-produce-value', 'some-table'], keys: { interpolate: undefined, round: undefined },
  summary: 'Looks up keys in a table; a missing number gives the value of the nearest key (or an interpolated value).',
  impl: (a) => {
    const keys = toSource(a['to-produce-value']!);
    const tableV = a['some-table']!;
    const interpolate = given(a.interpolate);
    // A value in the table may itself be a generator: it is applied.
    const value = (v: Value, c: Ctx): Value => (v.t === 'closure' ? v.src.next(c) : v);
    return closure('lookup', (c) => value(lookupOnce(c), c));
    function lookupOnce(c: Ctx): Value {
      const flat = needSequence(resolveObject(tableV, c), 'lookup table');
      const pairs: [Value, Value][] = [];
      for (let i = 0; i + 1 < flat.length; i += 2) pairs.push([flat[i], flat[i + 1]]);
      const k = keys.next(c);
      const hit = pairs.find(([key]) => sameValue(key, k) || (key.t === 'str' && k.t === 'str' && key.v === k.v));
      if (hit) return given(a.round) ? numericResult(toNum(hit[1], c).v, hit[1].t === 'int', a.round, c) : hit[1];
      if (k.t !== 'int' && k.t !== 'float') throw new AcError(`key ${print(k)} is not in the lookup table`);
      const nums = pairs.filter(([key]) => key.t === 'int' || key.t === 'float').map(([key, v]) => ({ k: toNum(key, c).v, v }))
        .sort((x, y) => x.k - y.k);
      if (!nums.length) throw new AcError('the lookup table has no numeric keys');
      const x = k.v;
      if (interpolate && x > nums[0].k && x < nums[nums.length - 1].k) {
        const j = nums.findIndex((e) => e.k > x);
        const lo = nums[j - 1], hi = nums[j];
        const lv = toNum(lo.v, c), hv = toNum(hi.v, c);
        return numericResult(lv.v + ((hv.v - lv.v) * (x - lo.k)) / (hi.k - lo.k), lv.isInt && hv.isInt, a.round, c);
      }
      let best = nums[0];
      for (const e of nums) if (Math.abs(e.k - x) < Math.abs(best.k - x)) best = e;
      return given(a.round) ? numericResult(toNum(best.v, c).v, best.v.t === 'int', a.round, c) : best.v;
    }
  },
});

void float; void sequenceOf;
