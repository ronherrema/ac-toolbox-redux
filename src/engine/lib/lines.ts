import { define } from '../define.js';
import { AcError } from '../errors.js';
import { apply } from '../eval.js';
import { numericResult } from '../numeric.js';
import { closure } from '../source.js';
import { float, type Value } from '../values.js';
import { count, given, numSource, once, pull } from './util.js';

define({
  name: 'walk', kind: 'generator', family: 'lines',
  params: ['starting-point', 'next-step'], optional: ['lower', 'upper'],
  summary: 'Random walk: adds a step each time; reflects off optional bounds and reverses direction.',
  impl: (a, ctx) => {
    const start = once(a['starting-point']!, ctx, 'starting-point');
    const step = numSource(a['next-step']!);
    const lo = given(a.lower) ? numSource(a.lower) : undefined;
    const hi = given(a.upper) ? numSource(a.upper) : undefined;
    let cur: number | undefined;
    let isInt = start.isInt;
    let sign = 1;
    return closure('walk', (c) => {
      if (cur === undefined) {
        cur = start.v;
        return numericResult(cur, isInt);
      }
      const s = pull(step, c, 'next-step');
      isInt = isInt && s.isInt;
      let x = cur + sign * s.v;
      const l = lo ? pull(lo, c, 'lower') : undefined;
      const h = hi ? pull(hi, c, 'upper') : undefined;
      if (l) isInt = isInt && l.isInt;
      if (h) isInt = isInt && h.isInt;
      for (let guard = 0; guard < 100; guard++) {
        if (h && x > h.v) { x = h.v - (x - h.v); sign = -sign; continue; }
        if (l && x < l.v) { x = l.v + (l.v - x); sign = -sign; continue; }
        break;
      }
      if (l && h && (x < l.v || x > h.v)) x = Math.min(h.v, Math.max(l.v, x));
      cur = x;
      return numericResult(cur, isInt);
    });
  },
});

define({
  name: 'line-segment', aliases: ['line'], kind: 'generator', family: 'lines',
  params: ['number-of-steps', 'start', 'finish'],
  keys: { round: undefined, exponential: undefined, curve: undefined, wrap: undefined, conversion: undefined },
  summary: 'N values from START to FINISH (straight or exponential), then starts again.',
  impl: (a, ctx) => {
    const n = count(a['number-of-steps']!, ctx, 'number-of-steps');
    if (n < 1) throw new AcError('number-of-steps must be at least 1');
    const s = once(a.start!, ctx, 'start'), f = once(a.finish!, ctx, 'finish');
    const isInt = s.isInt && f.isInt;
    const curved = given(a.curve) || given(a.exponential);
    const k = given(a.curve) ? once(a.curve, ctx, 'curve').v : 2;
    const wrap = given(a.wrap);
    const conv = a.conversion;
    let i = 0;
    const at = (j: number) => {
      const x = n === 1 ? 0 : j / (n - 1);
      const y = curved && k !== 0 ? (Math.exp(k * x) - 1) / (Math.exp(k) - 1) : x;
      return s.v + y * (f.v - s.v);
    };
    return closure('line-segment', (c) => {
      const x = at(i);
      i++;
      // After FINISH: back to START, or with :wrap t to START plus one increment.
      if (i >= n) i = wrap && n > 1 ? 1 : 0;
      if (given(a.round)) return numericResult(x, isInt, a.round, c);
      if (given(conv)) return apply(conv!, [float(x)], c);
      return numericResult(x, isInt) as Value;
    });
  },
});

define({
  name: 'always', kind: 'generator', family: 'lines',
  params: ['value'],
  summary: 'Always returns VALUE.',
  impl: (a) => {
    const v = a.value!;
    return closure('always', () => v);
  },
});
