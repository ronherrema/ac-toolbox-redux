// Tools the help examples use to show results. In the engine they return the
// values; the UI decides how to print or plot them.

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { toSource } from '../source.js';
import { type Value, list } from '../values.js';
import { given, once } from './util.js';

function sample(v: Value, n: number, ctx: Ctx): Value {
  if (v.t !== 'closure') return v; // a tool's result or a list is shown once
  const src = toSource(v);
  const out: Value[] = [];
  for (let i = 0; i < n; i++) out.push(src.next(ctx));
  return list(out);
}

define({
  name: 'for-example', kind: 'tool', family: 'inspection', params: ['generator'],
  keys: { number: undefined, 'number-per-line': undefined, recycle: undefined },
  summary: 'Applies a generator NUMBER times (default 20) and shows the values.',
  impl: (a, ctx) => {
    const n = given(a.number) ? Math.round(once(a.number, ctx, ':number').v) : 20;
    if (n < 0) throw new AcError(':number should not be negative');
    return sample(a.generator!, n, ctx);
  },
});

define({
  name: 'plot', kind: 'tool', family: 'inspection', params: ['whatever'],
  keys: { title: undefined, min: undefined, max: undefined, number: undefined, plot: undefined, replace: undefined, '2d': undefined },
  summary: 'Plots a generator (NUMBER values, default 100), a list or an object.',
  impl: (a, ctx) => {
    const n = given(a.number) ? Math.round(once(a.number, ctx, ':number').v) : 100;
    return sample(a.whatever!, n, ctx);
  },
});

define({
  // :recycle is accepted because three examples in the reference pass it here (meant for produce).
  name: 'print-result', kind: 'tool', family: 'inspection', params: ['expression'], keys: { recycle: undefined },
  summary: 'Shows the result of an expression.',
  impl: (a) => a.expression!,
});

define({
  name: 'show-help', kind: 'tool', family: 'inspection', params: ['symbol'],
  summary: "Opens the help for a function or topic: (show-help 'random-value) or (show-help \"mask\").",
  impl: (a) => {
    const s = a.symbol!;
    const name = s.t === 'sym' ? s.name : s.t === 'str' ? s.v : s.t === 'fn' ? s.name : s.t === 'closure' ? s.name : '';
    if (!name) throw new AcError("show-help needs a name, e.g. (show-help 'random-value)");
    return { t: 'obj', name: name.toLowerCase(), kind: 'help', data: { name: name.toLowerCase() } };
  },
});
