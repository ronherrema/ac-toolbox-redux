import { define } from '../define.js';
import { AcError } from '../errors.js';
import { apply } from '../eval.js';
import { closure, toSource } from '../source.js';
import { type Value, print } from '../values.js';

define({
  name: 'on-the-fly', aliases: ['otf'], kind: 'generator', family: 'arithmetic',
  params: ['object1', 'operator1', 'object2'], rest: 'expressions',
  summary: 'Infix arithmetic over sources, left to right: (otf c-major - 12), (otf 3 + 2 * 2) = 10.',
  impl: (a) => {
    const operands = [a.object1!, a.object2!];
    const ops = [a.operator1!];
    const r = a.rest ?? [];
    if (r.length % 2 !== 0) throw new AcError('on-the-fly needs operator/operand pairs after the first three arguments');
    for (let i = 0; i < r.length; i += 2) { ops.push(r[i]); operands.push(r[i + 1]); }
    for (const op of ops) {
      if (op.t !== 'fn') throw new AcError(`on-the-fly: ${print(op)} is not an operator such as + or *`);
    }
    const srcs = operands.map(toSource);
    return closure('on-the-fly', (c) => {
      let acc: Value = srcs[0].next(c);
      for (let i = 0; i < ops.length; i++) acc = apply(ops[i], [acc, srcs[i + 1].next(c)], c);
      return acc;
    });
  },
});

define({
  name: 'make', kind: 'tool', family: 'arithmetic', params: ['generator'],
  summary: 'Applies a generator once and returns the value, fixing it for the whole section.',
  impl: (a, ctx) => {
    const g = a.generator!;
    const v = g.t === 'closure' ? g.src.next(ctx) : g;
    // A generator that chose an object's name: return the object itself.
    if (v.t === 'sym') {
      const obj = ctx.env.getObject(v.name);
      if (obj) return obj;
    }
    return v;
  },
});
