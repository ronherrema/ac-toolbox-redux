import { define } from '../define.js';
import { AcError } from '../errors.js';
import { numericResult, roundTo } from '../numeric.js';
import { toNum, toSource } from '../source.js';
import { type Value, int, list } from '../values.js';
import { DEFAULT_STOP, given, once } from './util.js';

define({
  name: 'from', kind: 'tool', family: 'lists', params: ['begin', 'end'], keys: { type: undefined, step: undefined },
  summary: 'The sequence BEGIN to END by STEP (default 1), rising or falling.',
  impl: (a, ctx) => {
    const b = once(a.begin!, ctx, 'begin'), e = once(a.end!, ctx, 'end');
    const st = given(a.step) ? once(a.step, ctx, ':step') : { v: 1, isInt: true };
    if (!(st.v > 0)) throw new AcError('from: :step must be positive (it counts down automatically when BEGIN > END)');
    const isInt = b.isInt && e.isInt && st.isInt;
    const dir = e.v >= b.v ? 1 : -1;
    const out: Value[] = [];
    for (let k = 0; ; k++) {
      const x = roundTo(b.v + dir * k * st.v, 1e-9);
      if (dir > 0 ? x > e.v + 1e-9 : x < e.v - 1e-9) break;
      out.push(numericResult(x, isInt));
      if (out.length > 1_000_000) throw new AcError('from: too many values');
    }
    return list(out);
  },
});

define({
  name: 'multiple-bandwidths', kind: 'tool', family: 'lists', rest: 'low-high-pairs',
  summary: 'Every integer inside each LOW-HIGH pair: (multiple-bandwidths 1 10 20 25).',
  impl: (a, ctx) => {
    const r = a.rest ?? [];
    if (r.length === 0 || r.length % 2) throw new AcError('multiple-bandwidths needs pairs of low and high values');
    const out: Value[] = [];
    for (let i = 0; i < r.length; i += 2) {
      const lo = Math.ceil(toNum(r[i], ctx, 'low').v), hi = Math.floor(toNum(r[i + 1], ctx, 'high').v);
      for (let x = Math.min(lo, hi); x <= Math.max(lo, hi); x++) out.push(int(x));
    }
    return list(out);
  },
});

define({
  name: 'generate-range', kind: 'tool', family: 'lists', params: ['generator', 'limit'], keys: { stop: undefined },
  summary: 'Applies a rising generator until LIMIT is reached, e.g. a scale over a range.',
  impl: (a, ctx) => {
    const src = toSource(a.generator!);
    const limit = once(a.limit!, ctx, 'limit').v;
    const stop = given(a.stop) ? Math.round(once(a.stop, ctx, ':stop').v) : DEFAULT_STOP;
    const out: Value[] = [];
    for (let i = 0; i < stop; i++) {
      const v = src.next(ctx);
      const n = toNum(v, ctx, 'generated value').v;
      if (n > limit) return list(out);
      out.push(v);
      if (n === limit) return list(out);
    }
    throw new AcError(`generate-range did not reach ${limit} in ${stop} values; bind :stop higher if needed`);
  },
});

define({
  name: 'produce', kind: 'tool', family: 'lists', params: ['n', 'object'],
  summary: 'A list of N values from a generator, or the first N values of a list (looping).',
  impl: (a, ctx) => {
    const n = Math.round(once(a.n!, ctx, 'n').v);
    if (n < 0) throw new AcError('produce: N should not be negative');
    const src = toSource(a.object!);
    const out: Value[] = [];
    for (let i = 0; i < n; i++) out.push(src.next(ctx));
    return list(out);
  },
});

