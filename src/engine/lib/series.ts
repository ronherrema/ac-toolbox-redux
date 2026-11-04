import { convertObject } from './masks.js';
import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { numericResult, roundTo } from '../numeric.js';
import { closure, needSequence, toSource, toNum, type Source } from '../source.js';
import { type Value, equal, list, print } from '../values.js';
import { given, once, pull } from './util.js';

/** A shuffle bag: every element once in random order, then refill. */
function bag(items: Value[], checkRepeat: boolean) {
  let pool: Value[] = [];
  let last: Value | undefined;
  return (c: Ctx): Value => {
    if (pool.length === 0) pool = [...items];
    let i = c.rng.index(pool.length);
    // At the start of a new round, avoid repeating the previous round's last value.
    if (checkRepeat && last !== undefined && pool.length === items.length && pool.length > 1) {
      let tries = 0;
      while (equal(pool[i], last)) {
        i = c.rng.index(pool.length);
        if (++tries > 1000) throw new AcError('series: cannot avoid a repetition — are all values the same?');
      }
    }
    const v = pool[i];
    pool.splice(i, 1);
    last = v;
    return v;
  };
}

define({
  name: 'series-value', aliases: ['pick', 'srv'], kind: 'generator', family: 'series',
  params: ['low', 'high'], keys: { step: undefined },
  summary: 'Random values from LOW to HIGH (by STEP) with no repeat until all have been used.',
  impl: (a) => {
    // LOW, HIGH and STEP may vary over time; new values take effect when a set is used up.
    const loS = toSource(a.low!), hiS = toSource(a.high!);
    const stS = given(a.step) ? toSource(a.step) : undefined;
    let pool: Value[] = [];
    let last: Value | undefined;
    const refill = (c: Ctx) => {
      const lo = pull(loS, c, 'low'), hi = pull(hiS, c, 'high');
      const st = stS ? pull(stS, c, 'step') : { v: 1, isInt: true };
      if (st.v <= 0) throw new AcError('step must be positive');
      const isInt = lo.isInt && hi.isInt && st.isInt;
      const [l, h] = lo.v <= hi.v ? [lo.v, hi.v] : [hi.v, lo.v];
      const items: Value[] = [];
      for (let k = 0; ; k++) {
        const x = roundTo(l + k * st.v, 1e-9);
        if (x > h + 1e-9) break;
        items.push(numericResult(x, isInt));
        if (items.length > 100000) throw new AcError('series-value: too many values in the range');
      }
      return items;
    };
    return closure('series-value', (c) => {
      let fresh = false;
      if (pool.length === 0) { pool = refill(c); fresh = true; }
      let i = c.rng.index(pool.length);
      // No repetition between the end of one set and the start of the next.
      if (fresh && last !== undefined && pool.length > 1 && pool.some((x) => !equal(x, last!))) {
        while (equal(pool[i], last)) i = c.rng.index(pool.length);
      }
      const v = pool[i];
      pool.splice(i, 1);
      last = v;
      return v;
    });
  },
});

define({
  name: 'series-choice', aliases: ['sc'], kind: 'generator', family: 'series',
  params: ['stockpile'], keys: { check: undefined },
  summary: 'Random choice from a list with no repeat until every element has been used.',
  impl: (a) => {
    const items = needSequence(a.stockpile!, 'series-choice stockpile');
    return closure('series-choice', bag(items, given(a.check)));
  },
});

define({
  name: 'read-from', aliases: ['rf'], kind: 'generator', family: 'series',
  params: ['stockpile', 'index-values'], optional: ['number', 'generator'],
  summary: 'Reads a list or stockpile in the order given by 1-based indices (a list, generator, shape or mask).',
  impl: (a, ctx) => {
    const items = needSequence(a.stockpile!, 'read-from stockpile');
    const iv = a['index-values']!;
    let idx: Source;
    if (iv.t === 'obj' && (iv.kind === 'shape' || iv.kind === 'mask')) {
      // The shape or mask is converted to indices 1..length, NUMBER values per cycle
      // (default 100); NUMBER may change from one cycle to the next.
      const nSrc = given(a.number) ? toSource(a.number) : undefined;
      const chooser = given(a.generator) && a.generator.t !== 'true' ? toSource(a.generator) : undefined;
      let buf: Value[] = [];
      idx = {
        next: (c: Ctx) => {
          if (buf.length === 0) {
            const n = nSrc ? Math.max(1, Math.round(pull(nSrc, c, 'number').v)) : 100;
            buf = convertObject(iv, n, { v: 1, isInt: true }, { v: items.length, isInt: true }, { chooser }, c);
          }
          return buf.shift()!;
        },
      } as Source;
    } else idx = toSource(iv);
    return closure('read-from', (c) => {
      const n = toNum(idx.next(c), c, 'index');
      const k = Math.round(n.v);
      if (k < 1 || k > items.length) {
        throw new AcError(`index ${k} is outside 1-${items.length} (the list ${print({ t: 'list', items })} has ${items.length} elements)`);
      }
      return items[k - 1];
    });
  },
});

define({
  name: 'take', kind: 'generator', family: 'series',
  rest: 'number-value-pairs',
  summary: 'N1 values from one source, then N2 from the next, and so on, cycling; a negative count means forever.',
  impl: (a) => {
    const r = a.rest ?? [];
    if (r.length === 0 || r.length % 2 !== 0) throw new AcError('take needs pairs of a count and a value source');
    const pairs: { n: Source; v: Source }[] = [];
    for (let i = 0; i < r.length; i += 2) pairs.push({ n: toSource(r[i]), v: toSource(r[i + 1]) });
    let p = 0, left = -1, started = false;
    return closure('take', (c) => {
      let guard = 0;
      while (!started || left === 0) {
        if (started) p = (p + 1) % pairs.length;
        started = true;
        const n = Math.round(pull(pairs[p].n, c, 'take count').v);
        left = n < 0 ? Infinity : n;
        if (++guard > pairs.length * 1000) throw new AcError('take: every count is 0');
      }
      left--;
      return pairs[p].v.next(c);
    });
  },
});

define({
  name: 'loop-through', kind: 'generator', family: 'series',
  params: ['sequence'], keys: { start: undefined, backwards: undefined, low: undefined, high: undefined, step: undefined },
  summary: 'Successive values of a sequence, looping; optional offset, direction, step and range mapping.',
  impl: (a, ctx) => {
    const items = needSequence(a.sequence!, 'loop-through sequence');
    const n = items.length;
    const start = given(a.start) ? Math.round(once(a.start, ctx, 'start').v) : 0;
    const step = given(a.step) ? Math.round(once(a.step, ctx, 'step').v) : 1;
    const back = given(a.backwards);
    let i = back ? n - 1 - start : start;
    const map = given(a.low) && given(a.high);
    const lo = map ? toSource(a.low!) : undefined, hi = map ? toSource(a.high!) : undefined;
    const nums = map ? items.map((x) => toNum(x, ctx, 'loop-through value').v) : [];
    const min = Math.min(...nums), max = Math.max(...nums);
    return closure('loop-through', (c) => {
      const k = ((i % n) + n) % n;
      i += back ? -step : step;
      if (!map) return items[k];
      const l = pull(lo!, c, 'low'), h = pull(hi!, c, 'high');
      const x = max === min ? (l.v + h.v) / 2 : l.v + ((nums[k] - min) / (max - min)) * (h.v - l.v);
      return numericResult(x, l.isInt && h.isInt);
    });
  },
});
