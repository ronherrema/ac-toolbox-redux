// The small Common Lisp subset the toolbox's examples rely on.

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { apply } from '../eval.js';
import { toNum, sequenceOf } from '../source.js';
import { type Value, NIL, T, bool, equal, float, int, list, print, typeName } from '../values.js';

const nums = (a: Args, ctx: Ctx) => (a.rest ?? []).map((x) => toNum(x, ctx));

function arith(name: string, op: (x: number, y: number) => number, unit: number) {
  define({
    name, kind: 'lisp', family: 'lisp', rest: 'numbers',
    impl: (a, ctx) => {
      const ns = nums(a, ctx);
      if (ns.length === 0) return int(unit);
      if (ns.length === 1 && (name === '-')) return ns[0].isInt ? int(-ns[0].v) : float(-ns[0].v);
      let acc = ns[0].v, isInt = ns[0].isInt;
      for (const n of ns.slice(1)) { acc = op(acc, n.v); isInt = isInt && n.isInt; }
      return isInt ? int(acc) : float(acc);
    },
  });
}
arith('+', (x, y) => x + y, 0);
arith('-', (x, y) => x - y, 0);
arith('*', (x, y) => x * y, 1);

define({
  name: '/', kind: 'lisp', family: 'lisp', rest: 'numbers',
  impl: (a, ctx) => {
    const ns = nums(a, ctx);
    if (ns.length === 0) throw new AcError('/ needs at least one number');
    const all = ns.length === 1 ? [{ v: 1, isInt: true }, ns[0]] : ns;
    let acc = all[0].v, isInt = all[0].isInt;
    for (const n of all.slice(1)) {
      if (n.v === 0) throw new AcError('Division by zero');
      acc = acc / n.v;
      isInt = isInt && n.isInt;
    }
    // Integer division that is exact stays an integer; otherwise a float
    // (Common Lisp would return a ratio).
    return isInt && Number.isInteger(acc) ? int(acc) : float(acc);
  },
});

function compare(name: string, test: (x: number, y: number) => boolean) {
  define({
    name, kind: 'lisp', family: 'lisp', rest: 'numbers',
    impl: (a, ctx) => {
      const ns = nums(a, ctx);
      for (let i = 1; i < ns.length; i++) if (!test(ns[i - 1].v, ns[i].v)) return NIL;
      return T;
    },
  });
}
compare('<', (x, y) => x < y);
compare('>', (x, y) => x > y);
compare('<=', (x, y) => x <= y);
compare('>=', (x, y) => x >= y);
compare('=', (x, y) => x === y);
define({
  name: '/=', kind: 'lisp', family: 'lisp', rest: 'numbers',
  impl: (a, ctx) => {
    const ns = nums(a, ctx).map((n) => n.v);
    return bool(new Set(ns).size === ns.length);
  },
});

function unary(name: string, f: (x: number) => number, intOut: 'same' | 'int' | 'float') {
  define({
    name, kind: 'lisp', family: 'lisp', params: ['number'],
    impl: (a, ctx) => {
      const n = toNum(a.number!, ctx, name);
      const r = f(n.v);
      if (intOut === 'int') return int(r);
      if (intOut === 'float') return float(r);
      return n.isInt ? int(r) : float(r);
    },
  });
}
unary('abs', Math.abs, 'same');
unary('sin', Math.sin, 'float');
unary('cos', Math.cos, 'float');
unary('tan', Math.tan, 'float');
unary('exp', Math.exp, 'float');
unary('sqrt', Math.sqrt, 'float');
unary('float', (x) => x, 'float');
unary('1+', (x) => x + 1, 'same');
unary('1-', (x) => x - 1, 'same');

function rounding(name: string, f: (x: number) => number) {
  define({
    name, kind: 'lisp', family: 'lisp', params: ['number'], optional: ['divisor'],
    impl: (a, ctx) => {
      const n = toNum(a.number!, ctx, name).v;
      const d = a.divisor && a.divisor.t !== 'nil' ? toNum(a.divisor, ctx, name).v : 1;
      return int(f(n / d));
    },
  });
}
// Common Lisp ROUND rounds halves to even.
rounding('round', (x) => {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
});
rounding('floor', Math.floor);
rounding('ceiling', Math.ceil);
rounding('truncate', Math.trunc);

define({
  name: 'log', kind: 'lisp', family: 'lisp', params: ['number'], optional: ['base'],
  impl: (a, ctx) => {
    const n = toNum(a.number!, ctx, 'log').v;
    const b = a.base && a.base.t !== 'nil' ? toNum(a.base, ctx, 'log').v : Math.E;
    return float(Math.log(n) / Math.log(b));
  },
});
define({
  name: 'expt', kind: 'lisp', family: 'lisp', params: ['base', 'power'],
  impl: (a, ctx) => {
    const b = toNum(a.base!, ctx, 'expt'), p = toNum(a.power!, ctx, 'expt');
    const r = Math.pow(b.v, p.v);
    return b.isInt && p.isInt && p.v >= 0 ? int(r) : float(r);
  },
});
define({
  name: 'mod', kind: 'lisp', family: 'lisp', params: ['number', 'divisor'],
  impl: (a, ctx) => {
    const n = toNum(a.number!, ctx, 'mod'), d = toNum(a.divisor!, ctx, 'mod');
    if (d.v === 0) throw new AcError('Division by zero');
    const r = ((n.v % d.v) + d.v) % d.v;
    return n.isInt && d.isInt ? int(r) : float(r);
  },
});
define({
  name: 'rem', kind: 'lisp', family: 'lisp', params: ['number', 'divisor'],
  impl: (a, ctx) => {
    const n = toNum(a.number!, ctx, 'rem'), d = toNum(a.divisor!, ctx, 'rem');
    if (d.v === 0) throw new AcError('Division by zero');
    return n.isInt && d.isInt ? int(n.v % d.v) : float(n.v % d.v);
  },
});
for (const [name, pick] of [['min', Math.min], ['max', Math.max]] as const) {
  define({
    name, kind: 'lisp', family: 'lisp', params: ['number'], rest: 'more',
    impl: (a, ctx) => {
      const ns = [toNum(a.number!, ctx, name), ...nums(a, ctx)];
      let best = ns[0];
      for (const n of ns) if (pick(n.v, best.v) === n.v) best = n;
      return best.isInt ? int(best.v) : float(best.v);
    },
  });
}

// ---- lists ----

const seq = (v: Value, what: string): Value[] => {
  const s = sequenceOf(v);
  if (!s) throw new AcError(`${what} needs a list, got ${typeName(v)} ${print(v)}`);
  return s;
};

define({ name: 'list', kind: 'lisp', family: 'lisp', rest: 'items', impl: (a) => list(a.rest ?? []) });
define({
  name: 'cons', kind: 'lisp', family: 'lisp', params: ['item', 'list'],
  impl: (a) => list([a.item!, ...seq(a.list!, 'cons')]),
});
define({
  name: 'append', kind: 'lisp', family: 'lisp', rest: 'lists',
  impl: (a) => list((a.rest ?? []).flatMap((l) => seq(l, 'append'))),
});
define({ name: 'first', aliases: ['car'], kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => seq(a.list!, 'first')[0] ?? NIL });
define({ name: 'second', kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => seq(a.list!, 'second')[1] ?? NIL });
define({ name: 'third', kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => seq(a.list!, 'third')[2] ?? NIL });
define({ name: 'rest', aliases: ['cdr'], kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => list(seq(a.list!, 'rest').slice(1)) });
define({
  name: 'last', kind: 'lisp', family: 'lisp', params: ['list'],
  impl: (a) => { const s = seq(a.list!, 'last'); return s.length ? list([s[s.length - 1]]) : NIL; },
});
define({
  name: 'nth', kind: 'lisp', family: 'lisp', params: ['index', 'list'],
  impl: (a, ctx) => seq(a.list!, 'nth')[toNum(a.index!, ctx, 'nth').v] ?? NIL,
});
define({ name: 'length', kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => int(seq(a.list!, 'length').length) });
define({ name: 'reverse', kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => list([...seq(a.list!, 'reverse')].reverse()) });
define({
  name: 'mapcar', kind: 'lisp', family: 'lisp', params: ['function', 'list'], rest: 'lists',
  impl: (a, ctx) => {
    const ls = [seq(a.list!, 'mapcar'), ...(a.rest ?? []).map((l) => seq(l, 'mapcar'))];
    const n = Math.min(...ls.map((l) => l.length));
    const out: Value[] = [];
    for (let i = 0; i < n; i++) out.push(apply(a.function!, ls.map((l) => l[i]), ctx));
    return list(out);
  },
});
define({
  name: 'funcall', kind: 'lisp', family: 'lisp', params: ['function'], rest: 'args',
  impl: (a, ctx) => apply(a.function!, a.rest ?? [], ctx),
});
define({
  name: 'apply', kind: 'lisp', family: 'lisp', params: ['function'], rest: 'args',
  impl: (a, ctx) => {
    const r = a.rest ?? [];
    if (r.length === 0) return apply(a.function!, [], ctx);
    const spread = [...r.slice(0, -1), ...seq(r[r.length - 1], 'apply')];
    return apply(a.function!, spread, ctx);
  },
});

// ---- predicates ----

define({ name: 'not', aliases: ['null'], kind: 'lisp', family: 'lisp', params: ['x'], impl: (a) => bool(a.x!.t === 'nil' || (a.x!.t === 'list' && a.x!.items.length === 0)) });
define({ name: 'equal', aliases: ['eql', 'eq'], kind: 'lisp', family: 'lisp', params: ['a', 'b'], impl: (a) => bool(equal(a.a!, a.b!)) });
define({ name: 'numberp', kind: 'lisp', family: 'lisp', params: ['x'], impl: (a) => bool(a.x!.t === 'int' || a.x!.t === 'float') });
define({ name: 'integerp', kind: 'lisp', family: 'lisp', params: ['x'], impl: (a) => bool(a.x!.t === 'int') });
define({ name: 'floatp', kind: 'lisp', family: 'lisp', params: ['x'], impl: (a) => bool(a.x!.t === 'float') });
define({ name: 'listp', kind: 'lisp', family: 'lisp', params: ['x'], impl: (a) => bool(a.x!.t === 'list' || a.x!.t === 'nil') });
define({ name: 'symbolp', kind: 'lisp', family: 'lisp', params: ['x'], impl: (a) => bool(a.x!.t === 'sym' || a.x!.t === 'nil' || a.x!.t === 'true') });
define({
  name: 'member', kind: 'lisp', family: 'lisp', params: ['item', 'list'],
  impl: (a) => {
    const s = seq(a.list!, 'member');
    const i = s.findIndex((x) => equal(x, a.item!));
    return i < 0 ? NIL : list(s.slice(i));
  },
});

// Common Lisp RANDOM, drawn from the make's seeded stream.
define({
  name: 'random', kind: 'lisp', family: 'lisp', params: ['limit'],
  impl: (a, ctx) => {
    const n = toNum(a.limit!, ctx, 'random');
    if (n.v <= 0) throw new AcError('random needs a positive limit');
    return n.isInt ? int(Math.floor(ctx.rng.float() * n.v)) : float(ctx.rng.float() * n.v);
  },
});

// ---- more predicates and list functions used in examples ----

const numPred = (name: string, f: (x: number) => boolean) =>
  define({ name, kind: 'lisp', family: 'lisp', params: ['x'], impl: (a, ctx) => bool(f(toNum(a.x!, ctx, name).v)) });
numPred('evenp', (x) => Number.isInteger(x) && x % 2 === 0);
numPred('oddp', (x) => Number.isInteger(x) && Math.abs(x % 2) === 1);
numPred('zerop', (x) => x === 0);
numPred('plusp', (x) => x > 0);
numPred('minusp', (x) => x < 0);

define({ name: 'nthcdr', kind: 'lisp', family: 'lisp', params: ['n', 'list'], impl: (a, ctx) => list(seq(a.list!, 'nthcdr').slice(toNum(a.n!, ctx, 'n').v)) });
define({ name: 'elt', kind: 'lisp', family: 'lisp', params: ['sequence', 'index'], impl: (a, ctx) => seq(a.sequence!, 'elt')[toNum(a.index!, ctx, 'index').v] ?? NIL });
define({
  name: 'subseq', kind: 'lisp', family: 'lisp', params: ['sequence', 'start'], optional: ['end'],
  impl: (a, ctx) => {
    const s = seq(a.sequence!, 'subseq');
    return list(s.slice(toNum(a.start!, ctx, 'start').v, a.end && a.end.t !== 'nil' ? toNum(a.end, ctx, 'end').v : undefined));
  },
});
define({ name: 'butlast', kind: 'lisp', family: 'lisp', params: ['list'], optional: ['n'], impl: (a, ctx) => { const s = seq(a.list!, 'butlast'); const n = a.n ? toNum(a.n, ctx, 'n').v : 1; return list(s.slice(0, Math.max(0, s.length - n))); } });
define({ name: 'list-length', kind: 'lisp', family: 'lisp', params: ['list'], impl: (a) => int(seq(a.list!, 'list-length').length) });
define({
  name: 'position', kind: 'lisp', family: 'lisp', params: ['item', 'sequence'],
  impl: (a) => { const i = seq(a.sequence!, 'position').findIndex((x) => equal(x, a.item!) || (isNumV(x) && isNumV(a.item!) && x.v === a.item.v)); return i < 0 ? NIL : int(i); },
});
define({
  name: 'count', kind: 'lisp', family: 'lisp', params: ['item', 'sequence'],
  impl: (a) => int(seq(a.sequence!, 'count').filter((x) => equal(x, a.item!) || (isNumV(x) && isNumV(a.item!) && x.v === a.item.v)).length),
});
define({
  name: 'remove-duplicates', kind: 'lisp', family: 'lisp', params: ['sequence'],
  impl: (a) => {
    const s = seq(a.sequence!, 'remove-duplicates');
    // Common Lisp keeps the last occurrence of each element.
    return list(s.filter((x, i) => !s.slice(i + 1).some((y) => equal(x, y))));
  },
});
define({
  name: 'sort', kind: 'lisp', family: 'lisp', params: ['sequence', 'predicate'],
  impl: (a, ctx) => list([...seq(a.sequence!, 'sort')].sort((x, y) => (apply(a.predicate!, [x, y], ctx).t !== 'nil' ? -1 : apply(a.predicate!, [y, x], ctx).t !== 'nil' ? 1 : 0))),
});

function isNumV(x: Value): x is Extract<Value, { t: 'int' | 'float' }> { return x.t === 'int' || x.t === 'float'; }
