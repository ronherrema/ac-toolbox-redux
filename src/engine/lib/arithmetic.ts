import { define } from '../define.js';
import { AcError } from '../errors.js';
import type { Ctx } from '../context.js';
import { apply } from '../eval.js';
import { closure, toNum, toSource } from '../source.js';
import { type Value, float, int, list, print } from '../values.js';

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

/** X + Y where either may be a chord: a number is added to every note; two chords add note by note. */
function addValues(x: Value, y: Value, c: Ctx): Value {
  if (x.t === 'list' && y.t === 'list') {
    if (x.items.length !== y.items.length) throw new AcError(`add-to: chords of different sizes, ${print(x)} and ${print(y)}`);
    return list(x.items.map((v, i) => addValues(v, y.items[i], c)));
  }
  if (x.t === 'list') return list(x.items.map((v) => addValues(v, y, c)));
  if (y.t === 'list') return list(y.items.map((v) => addValues(x, v, c)));
  const a = toNum(x, c, 'add-to'), b = toNum(y, c, 'add-to');
  return a.isInt && b.isInt ? int(a.v + b.v) : float(a.v + b.v);
}

define({
  name: 'add-to', kind: 'generator', family: 'arithmetic', params: ['number1', 'number2'],
  summary: 'Adds two numbers, each from a constant, list, stockpile or generator; a new pair each time. Chords are transposed.',
  impl: (a) => {
    const x = toSource(a.number1!), y = toSource(a.number2!);
    return closure('add-to', (c) => addValues(x.next(c), y.next(c), c));
  },
});
