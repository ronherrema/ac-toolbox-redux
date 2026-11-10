// Generators and tools added after the six phases: combining values, sorting, scales,
// chords, clipping and a few list tools.

import type { Ctx, UserHelp } from '../context.js';
import { define, lookupFn as lookupFnName } from '../define.js';
import { AcError } from '../errors.js';
import { apply, defineSpecial, evaluate, Scope } from '../eval.js';
import { numericResult, roundTo } from '../numeric.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Source } from '../source.js';
import { noteName } from '../symbols.js';
import { type FnV, type Value, NIL, float, int, isNum, list, print, sym, truthy } from '../values.js';
import { given, once, pull } from './util.js';

const PLUS = (): Value => sym('+');

/** F applied to X and Y; a chord (list) on either side is handled note by note. */
export function combineValues(f: Value, x: Value, y: Value, c: Ctx, who = 'combine'): Value {
  if (x.t === 'list' && y.t === 'list') {
    if (x.items.length !== y.items.length) throw new AcError(`${who}: chords of different sizes, ${print(x)} and ${print(y)}`);
    return list(x.items.map((v, i) => combineValues(f, v, y.items[i], c, who)));
  }
  if (x.t === 'list') return list(x.items.map((v) => combineValues(f, v, y, c, who)));
  if (y.t === 'list') return list(y.items.map((v) => combineValues(f, x, v, c, who)));
  // Note names (c4) become numbers.
  const n = (v: Value) => (v.t === 'sym' ? (() => { const k = toNum(v, c, who); return k.isInt ? int(k.v) : float(k.v); })() : v);
  return apply(f, [n(x), n(y)], c);
}

const isFlatChord = (v: Value) => v.t === 'list' && v.items.length > 0 && v.items.every((x) => x.t !== 'list');

/**
 * A source of chords: a closure gives one chord per application, a list of chords
 * cycles, a single list of numbers is a constant chord.
 */
export function chordSource(v: Value, ctx: Ctx, what: string): Source {
  if (v.t === 'closure') return v.src;
  if (isFlatChord(v)) return { next: () => v, reset: () => {} } as unknown as Source;
  const s = sequenceOf(v);
  if (s && s.length && s.every((x) => x.t === 'list' || isNum(x) || x.t === 'sym')) return toSource(v);
  if (v.t === 'obj') return toSource(v);
  throw new AcError(`${what} should be a chord (a list of pitches), a list of chords or a generator, got ${print(v)}`);
  void ctx;
}

const chordNums = (v: Value, c: Ctx, what: string): number[] =>
  (v.t === 'list' ? v.items : [v]).map((x) => toNum(x, c, what).v);

const names = (ps: number[], c: Ctx) => list(ps.map((p) => sym(noteName(p, c.env.prefs))));
const nums = (ps: number[]) => list(ps.map((p) => numericResult(p, Number.isInteger(p))));

// ---------- combining ----------

define({
  name: 'add-to', kind: 'generator', family: 'arithmetic', params: ['number1', 'number2'],
  summary: 'Adds two numbers, each from a constant, list, stockpile or generator; a new pair each time. Chords are transposed.',
  impl: (a) => {
    const x = toSource(a.number1!), y = toSource(a.number2!), plus = PLUS();
    return closure('add-to', (c) => combineValues(plus, x.next(c), y.next(c), c, 'add-to'));
  },
});

define({
  name: 'combine', kind: 'generator', family: 'arithmetic', params: ['object1', 'object2'], keys: { function: undefined },
  summary: 'One value from each object combined by FUNCTION (default +).',
  impl: (a) => {
    const x = toSource(a.object1!), y = toSource(a.object2!);
    const f = given(a.function) ? a.function : PLUS();
    return closure('combine', (c) => combineValues(f, x.next(c), y.next(c), c));
  },
});

define({
  name: 'apply-function', kind: 'generator', family: 'arithmetic', params: ['function'], rest: 'args',
  summary: 'FUNCTION applied to one value from each argument (constants, lists, stockpiles, generators).',
  impl: (a) => {
    const f = a.function!;
    const srcs = (a.rest ?? []).map(toSource);
    return closure('apply-function', (c) => apply(f, srcs.map((s) => s.next(c)), c));
  },
});

define({
  name: 'combine-all', kind: 'tool', family: 'arithmetic', params: ['stockpile1', 'stockpile2'], keys: { function: undefined },
  summary: 'Every value of STOCKPILE1 combined with every value of STOCKPILE2 by FUNCTION (default +).',
  impl: (a, ctx) => {
    const xs = needSequence(a.stockpile1!, 'combine-all'), ys = needSequence(a.stockpile2!, 'combine-all');
    const f = given(a.function) ? a.function : PLUS();
    return list(xs.flatMap((x) => ys.map((y) => combineValues(f, x, y, ctx, 'combine-all'))));
  },
});

define({
  name: 'cal', kind: 'tool', family: 'arithmetic', params: ['object1', 'operator1', 'object2'], rest: 'expressions',
  summary: 'Infix arithmetic, left to right: a number, or a list when a list or stockpile takes part.',
  impl: (a, ctx) => {
    const operands = [a.object1!, a.object2!];
    const ops = [a.operator1!];
    const r = a.rest ?? [];
    if (r.length % 2 !== 0) throw new AcError('cal needs operator/operand pairs after the first three arguments');
    for (let i = 0; i < r.length; i += 2) { ops.push(r[i]); operands.push(r[i + 1]); }
    for (const op of ops) if (op.t !== 'fn' && op.t !== 'sym') throw new AcError(`cal: ${print(op)} is not an operator such as + or *`);
    const seqs = operands.map((o) => (o.t === 'closure' ? undefined : (o.t === 'list' || o.t === 'obj') ? sequenceOf(o) : undefined));
    const len = Math.max(0, ...seqs.map((s) => s?.length ?? 0));
    const one = (i: number) => {
      const val = (k: number) => {
        const o = operands[k], s = seqs[k];
        if (s) return s[i % s.length];
        return o.t === 'closure' ? o.src.next(ctx) : o;
      };
      let acc = val(0);
      for (let k = 0; k < ops.length; k++) acc = combineValues(ops[k], acc, val(k + 1), ctx, 'cal');
      return acc;
    };
    if (len === 0) return one(0);
    return list(Array.from({ length: len }, (_, i) => one(i)));
  },
});

// ---------- clipping ----------

define({
  name: 'clip-generator', aliases: ['cg'], kind: 'generator', family: 'arithmetic', params: ['generator'], optional: ['low', 'high'],
  summary: 'Values from GENERATOR kept within LOW-HIGH (either may be nil; both may vary).',
  impl: (a) => {
    const g = toSource(a.generator!);
    const lo = given(a.low) ? toSource(a.low) : undefined, hi = given(a.high) ? toSource(a.high) : undefined;
    return closure('clip-generator', (c) => {
      const v = g.next(c);
      let l = lo ? pull(lo, c, 'low') : undefined, h = hi ? pull(hi, c, 'high') : undefined;
      if (l && h && l.v > h.v) [l, h] = [h, l];
      const clip = (x: Value): Value => {
        if (x.t === 'list') return list(x.items.map(clip));
        const n = toNum(x, c, 'clip-generator');
        if (l && n.v < l.v) return numericResult(l.v, n.isInt && l.isInt);
        if (h && n.v > h.v) return numericResult(h.v, n.isInt && h.isInt);
        return x.t === 'sym' ? numericResult(n.v, n.isInt) : x;
      };
      return clip(v);
    });
  },
});

// ---------- sorting ----------

// (act-sort stockpile function1 [value1 [logical function2 value2]])
defineSpecial('act-sort', (form, ctx, scope) => {
  const args = form.items.slice(1);
  if (args.length < 2) throw new AcError('act-sort needs a stockpile and a function such as <');
  const ev = (v: Value) => evaluate(v, ctx, scope);
  const items = needSequence(ev(args[0]), 'act-sort');
  const f1 = ev(args[1]);
  if (args.length === 2) {
    // Stable sort with f1 as the "comes before" test.
    return list([...items].sort((x, y) => (truthy(apply(f1, [x, y], ctx)) ? -1 : truthy(apply(f1, [y, x], ctx)) ? 1 : 0)));
  }
  const v1 = ev(args[2]);
  let test = (x: Value) => truthy(apply(f1, [x, v1], ctx));
  if (args.length >= 6) {
    const logic = args[3].t === 'sym' ? args[3].name : '';
    if (logic !== 'and' && logic !== 'or') throw new AcError(`act-sort: the logical function should be AND or OR, got ${print(args[3])}`);
    const f2 = ev(args[4]), v2 = ev(args[5]);
    const t1 = test, t2 = (x: Value) => truthy(apply(f2, [x, v2], ctx));
    test = logic === 'and' ? (x) => t1(x) && t2(x) : (x) => t1(x) || t2(x);
  }
  return list([...items.filter(test), ...items.filter((x) => !test(x))]);
});

// ---------- scales ----------

define({
  name: 'define-scale', kind: 'tool', family: 'pitch', params: ['interval-list'],
  summary: 'A function of a starting pitch that returns a generator stepping through INTERVAL-LIST (repeating).',
  impl: (a, ctx) => {
    const steps = needSequence(a['interval-list']!, 'define-scale').map((v) => toNum(v, ctx, 'interval'));
    if (!steps.length) throw new AcError('define-scale needs at least one interval');
    return {
      t: 'fn', name: 'scale',
      call: (args, c) => {
        if (args.length !== 1) throw new AcError('a scale made by define-scale takes one starting pitch');
        const first = toNum(args[0], c, 'starting pitch');
        let cur = first.v, i = -1;
        const isInt = first.isInt && steps.every((s) => s.isInt);
        return closure('scale', () => {
          if (i >= 0) cur += steps[i % steps.length].v;
          i++;
          return numericResult(cur, isInt);
        }, () => { cur = first.v; i = -1; });
      },
    } as FnV;
  },
});

// ---------- chords ----------

define({
  name: 'chord-multiplication', kind: 'generator', family: 'chords', params: ['chord1', 'chord2'], keys: { name: undefined },
  summary: 'For each pitch of CHORD1, a chord with the interval structure of CHORD2 built on it.',
  impl: (a, ctx) => {
    const s1 = chordSource(a.chord1!, ctx, 'chord1'), s2 = chordSource(a.chord2!, ctx, 'chord2');
    const asNames = given(a.name);
    return closure('chord-multiplication', (c) => {
      const c1 = chordNums(s1.next(c), c, 'chord1'), c2 = chordNums(s2.next(c), c, 'chord2');
      const out = c1.flatMap((p) => c2.map((q) => p + q - c2[0])).sort((x, y) => x - y);
      return asNames ? names(out, c) : nums(out);
    });
  },
});

define({
  name: 'cleanup-chord', kind: 'generator', family: 'chords', params: ['chords'], keys: { intervals: int(0), 'pitch-class': undefined },
  summary: 'Chords with repeated pitches (or the given INTERVALS) removed; :pitch-class t compares pitch classes.',
  impl: (a, ctx) => {
    const src = chordSource(a.chords!, ctx, 'chords');
    const ivs = (sequenceOf(a.intervals!) ?? [a.intervals!]).map((v) => Math.abs(toNum(v, ctx, 'interval').v));
    const pc = given(a['pitch-class']);
    const dist = (x: number, y: number) => {
      if (!pc) return Math.abs(x - y);
      const d = (((x - y) % 12) + 12) % 12;
      return Math.min(d, 12 - d);
    };
    return closure('cleanup-chord', (c) => {
      const kept: number[] = [];
      for (const p of chordNums(src.next(c), c, 'chord')) if (!kept.some((k) => ivs.includes(dist(p, k)))) kept.push(p);
      return nums(kept);
    });
  },
});

// ---------- lists ----------

// Symbols are kept as they are (they are often rule names for REWRITE); other forms are
// evaluated, and a generator is applied once.
defineSpecial('collect-things', (form, ctx, scope) => list(form.items.slice(1).map((f) => {
  if (f.t === 'sym') return f;
  const v = evaluate(f, ctx, scope);
  return v.t === 'closure' ? v.src.next(ctx) : v;
})));

define({
  name: 'flatten', kind: 'tool', family: 'lists', params: ['list-or-stockpile'],
  summary: 'The list with all inner lists flattened into one level.',
  impl: (a) => {
    const flat = (v: Value): Value[] => (v.t === 'list' ? v.items.flatMap(flat) : [v]);
    return list(needSequence(a['list-or-stockpile']!, 'flatten').flatMap(flat));
  },
});

define({
  name: 'convert-stockpile', kind: 'tool', family: 'masks', params: ['stockpile', 'low', 'high'], keys: { chord: sym('t'), round: undefined },
  summary: 'The stockpile mapped onto LOW-HIGH, value for value (chords note by note).',
  impl: (a, ctx) => {
    const items = needSequence(a.stockpile!, 'convert-stockpile');
    const unit = given(a.round) ? toNum(a.round, ctx, 'round').v : undefined;
    const out = (x: number, isInt: boolean) => (unit !== undefined ? numericResult(roundTo(x, unit), Number.isInteger(unit)) : numericResult(isInt ? Math.round(x) : x, isInt));
    const perDim = a.chord!.t === 'nil';
    if (perDim) {
      const lows = needSequence(a.low!, 'low').map((v) => toNum(v, ctx, 'low')), highs = needSequence(a.high!, 'high').map((v) => toNum(v, ctx, 'high'));
      const rows = items.map((r) => chordNums(r, ctx, 'convert-stockpile'));
      const dims = rows[0]?.length ?? 0;
      if (rows.some((r) => r.length !== dims)) throw new AcError('convert-stockpile with :chord nil needs elements of the same length');
      const cols = Array.from({ length: dims }, (_, d) => {
        const vs = rows.map((r) => r[d]), mn = Math.min(...vs), mx = Math.max(...vs);
        const lo = lows[d % lows.length], hi = highs[d % highs.length];
        return vs.map((v) => out(mx === mn ? lo.v : lo.v + ((v - mn) / (mx - mn)) * (hi.v - lo.v), lo.isInt && hi.isInt));
      });
      return list(rows.map((_, i) => list(cols.map((col) => col[i]))));
    }
    const lo = toNum(a.low!, ctx, 'low'), hi = toNum(a.high!, ctx, 'high');
    const all = items.flatMap((v) => chordNums(v, ctx, 'convert-stockpile'));
    const mn = Math.min(...all), mx = Math.max(...all);
    const map = (v: number) => out(mx === mn ? lo.v : lo.v + ((v - mn) / (mx - mn)) * (hi.v - lo.v), lo.isInt && hi.isInt);
    return list(items.map((v) => (v.t === 'list' ? list(chordNums(v, ctx, 'chord').map(map)) : map(toNum(v, ctx, 'value').v))));
  },
});

// ---------- function-of-x ----------

defineSpecial('function-of-x', (form, ctx, scope) => {
  const body = form.items[1];
  if (!body) throw new AcError('function-of-x needs an expression using x, e.g. (function-of-x (* x x))');
  const keys: Record<string, number> = { 'low-x': 0, 'high-x': 1, number: 100 };
  for (let i = 2; i < form.items.length; i += 2) {
    const k = form.items[i];
    if (k.t !== 'kw' || !(k.name in keys)) throw new AcError(`function-of-x: unknown keyword ${print(k)} (use :low-x, :high-x or :number)`);
    keys[k.name] = toNum(evaluate(form.items[i + 1] ?? NIL, ctx, scope), ctx, k.name).v;
  }
  const n = Math.max(1, Math.round(keys.number));
  let i = 0;
  return closure('function-of-x', (c) => {
    const x = n === 1 ? keys['low-x'] : keys['low-x'] + ((keys['high-x'] - keys['low-x']) * (i % n)) / (n - 1);
    i++;
    const s = new Scope(scope);
    s.vars.set('x', float(x));
    return evaluate(body, c, s);
  }, () => { i = 0; });
});

void once;

// ---------- batch 2: sums, scales, intervals, loops, limits, rows, text ----------

const pcOf = (x: number) => ((Math.round(x) % 12) + 12) % 12;

define({
  name: 'generate-diversity', kind: 'tool', family: 'lists', params: ['number', 'generator'], keys: { 'pitch-class': undefined, stop: int(1000) },
  summary: 'Values from GENERATOR until NUMBER different values (or pitch classes) have appeared.',
  impl: (a, ctx) => {
    const want = Math.round(once(a.number!, ctx, 'number').v), stop = Math.round(once(a.stop!, ctx, 'stop').v);
    const g = toSource(a.generator!), pc = given(a['pitch-class']);
    const seen = new Set<string>(), out: Value[] = [];
    for (let t = 0; seen.size < want; t++) {
      if (t >= stop) throw new AcError(`generate-diversity: only ${seen.size} different values after ${stop} tries; the generator may not be able to produce ${want}`);
      const v = g.next(ctx);
      out.push(v);
      seen.add(pc ? String(pcOf(toNum(v, ctx, 'value').v)) : (isNum(v) || v.t === 'sym' ? String(toNum(v, ctx, 'value').v) : print(v)));
    }
    return list(out);
  },
});

define({
  name: 'generate-scale', kind: 'generator', family: 'pitch', params: ['first', 'intervals'],
  summary: 'FIRST, then each interval from INTERVALS added to the previous value.',
  impl: (a, ctx) => {
    const first = once(a.first!, ctx, 'first'), ivs = toSource(a.intervals!);
    let cur: number | undefined, isInt = first.isInt;
    return closure('generate-scale', (c) => {
      if (cur === undefined) cur = first.v;
      else { const s = pull(ivs, c, 'interval'); cur += s.v; isInt = isInt && s.isInt; }
      return numericResult(cur, isInt);
    }, () => { cur = undefined; isInt = first.isInt; });
  },
});

define({
  name: 'generate-sum', kind: 'generator', family: 'arithmetic', params: ['expression'], optional: [['number', int(5)]],
  summary: 'The sum of the next NUMBER values from EXPRESSION.',
  impl: (a) => {
    const g = toSource(a.expression!), n = toSource(a.number!);
    return closure('generate-sum', (c) => {
      const k = Math.round(pull(n, c, 'number').v);
      let s = 0, isInt = true;
      for (let i = 0; i < k; i++) { const v = pull(g, c, 'value'); s += v.v; isInt = isInt && v.isInt; }
      return numericResult(s, isInt);
    });
  },
});

define({
  name: 'get-intervals', kind: 'tool', family: 'pitch', params: ['stockpile'], keys: { first: undefined, between: undefined },
  summary: 'Intervals from the first value to each other value (:first t includes 0; :between t gives successive intervals).',
  impl: (a, ctx) => {
    const v = needSequence(a.stockpile!, 'get-intervals').map((x) => toNum(x, ctx, 'value'));
    const res = (x: number, i: boolean) => numericResult(x, i);
    if (given(a.between)) return list(v.slice(1).map((x, i) => res(x.v - v[i].v, x.isInt && v[i].isInt)));
    return list(v.slice(given(a.first) ? 0 : 1).map((x) => res(x.v - v[0].v, x.isInt && v[0].isInt)));
  },
});

define({
  name: 'interpolate-loops', kind: 'tool', family: 'lists', params: ['loop1', 'loop2', 'number-of-steps'], keys: { exponential: undefined, conversion: undefined },
  summary: 'LOOP1 changing value by value into LOOP2 over NUMBER-OF-STEPS loops (both ends included), as one list.',
  impl: (a, ctx) => {
    const l1 = needSequence(a.loop1!, 'loop1').map((x) => toNum(x, ctx, 'loop1')), l2 = needSequence(a.loop2!, 'loop2').map((x) => toNum(x, ctx, 'loop2'));
    if (l1.length !== l2.length) throw new AcError(`interpolate-loops: the loops should be the same length (${l1.length} and ${l2.length})`);
    const n = Math.round(once(a['number-of-steps']!, ctx, 'number-of-steps').v);
    if (n < 2) throw new AcError('interpolate-loops needs at least 2 steps');
    const expo = given(a.exponential), conv = given(a.conversion) ? a.conversion : undefined;
    const out: Value[] = [];
    for (let s = 0; s < n; s++) {
      const t = s / (n - 1);
      l1.forEach((x, i) => {
        const y = l2[i];
        let v: number;
        if (expo) {
          if (x.v <= 0 || y.v <= 0) throw new AcError('interpolate-loops :exponential needs values above 0');
          v = x.v * Math.pow(y.v / x.v, t);
        } else v = x.v + (y.v - x.v) * t;
        const r = numericResult(v, x.isInt && y.isInt && Number.isInteger(Math.round(v * 1e9) / 1e9) && Math.abs(v - Math.round(v)) < 1e-9);
        out.push(conv ? apply(conv, [r], ctx) : r);
      });
    }
    return list(out);
  },
});

define({
  name: 'join->chord', kind: 'generator', family: 'chords', rest: 'generators',
  summary: 'One value (or chord) from each generator gathered in one chord, repetitions removed.',
  impl: (a) => {
    const srcs = (a.rest ?? []).map((g) => (isFlatChord(g) ? ({ next: () => g } as unknown as Source) : toSource(g)));
    return closure('join->chord', (c) => {
      const ps: number[] = [];
      for (const s of srcs) for (const p of chordNums(s.next(c), c, 'join->chord')) if (!ps.includes(p)) ps.push(p);
      return nums(ps.sort((x, y) => x - y));
    });
  },
});

define({
  name: 'limit', kind: 'tool', family: 'lists', params: ['stockpile', 'low', 'high'], keys: { reject: undefined },
  summary: 'The values between LOW and HIGH (inclusive; either may be nil), or outside them with :reject t.',
  impl: (a, ctx) => {
    const lo = given(a.low) ? toNum(a.low, ctx, 'low').v : -Infinity, hi = given(a.high) ? toNum(a.high, ctx, 'high').v : Infinity;
    const rej = given(a.reject);
    return list(needSequence(a.stockpile!, 'limit').filter((v) => { const x = toNum(v, ctx, 'value').v; return (x >= lo && x <= hi) !== rej; }));
  },
});

define({
  name: 'make-row', kind: 'tool', family: 'pitch', keys: { n: int(12) },
  summary: 'A row: 0 followed by 1 to N-1 in random order.',
  impl: (a, ctx) => {
    const n = Math.round(toNum(a.n!, ctx, 'n').v);
    if (n < 1) throw new AcError('make-row needs n of at least 1');
    const rest = Array.from({ length: n - 1 }, (_, i) => i + 1);
    for (let i = rest.length - 1; i > 0; i--) { const j = ctx.rng.index(i + 1); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    return list([0, ...rest].map(int));
  },
});

define({
  name: 'make&sort', aliases: ['ms'], kind: 'tool', family: 'lists', params: ['number', 'generator'], optional: ['predicate'],
  summary: 'NUMBER values from GENERATOR, sorted ascending (or by PREDICATE such as #\'>).',
  impl: (a, ctx) => {
    const n = Math.round(once(a.number!, ctx, 'number').v), g = toSource(a.generator!);
    const vs = Array.from({ length: n }, () => g.next(ctx));
    if (given(a.predicate)) {
      const p = a.predicate;
      return list(vs.sort((x, y) => (truthy(apply(p, [x, y], ctx)) ? -1 : truthy(apply(p, [y, x], ctx)) ? 1 : 0)));
    }
    return list(vs.sort((x, y) => toNum(x, ctx, 'value').v - toNum(y, ctx, 'value').v));
  },
});

/** The characters of a text: strings as written, symbols in capitals (as Lisp reads them), joined by spaces. */
function textOf(v: Value): string {
  if (v.t === 'str') return v.v;
  if (v.t === 'sym') return v.name.toUpperCase();
  if (isNum(v)) return String(v.v);
  const s = sequenceOf(v);
  if (s) return s.map(textOf).filter((x) => x !== '').join(' ');
  throw new AcError(`map-text needs a string, list or stockpile, got ${print(v)}`);
}

define({
  name: 'map-text', kind: 'tool', family: 'lists', params: ['text'],
  keys: { block: undefined, low: undefined, high: undefined, replace: undefined, round: undefined },
  summary: 'The character codes of a text; codes can be blocked or replaced, and the list mapped onto LOW-HIGH.',
  impl: (a, ctx) => {
    let codes = [...textOf(a.text!)].map((ch) => ch.charCodeAt(0));
    if (given(a.block)) {
      const bl = (sequenceOf(a.block) ?? [a.block]).map((v) => toNum(v, ctx, 'block').v);
      const rep = given(a.replace) ? toNum(a.replace, ctx, 'replace').v : undefined;
      codes = rep === undefined ? codes.filter((x) => !bl.includes(x)) : codes.map((x) => (bl.includes(x) ? rep : x));
    }
    if (!given(a.low) || !given(a.high)) return list(codes.map(int));
    const lo = toSource(a.low), hi = toSource(a.high);
    const mn = Math.min(...codes), mx = Math.max(...codes);
    const unit = given(a.round) ? toNum(a.round, ctx, 'round').v : undefined;
    return list(codes.map((x) => {
      const l = pull(lo, ctx, 'low'), h = pull(hi, ctx, 'high');
      const v = mx === mn ? l.v : l.v + ((x - mn) / (mx - mn)) * (h.v - l.v);
      if (unit !== undefined) return numericResult(roundTo(v, unit), Number.isInteger(unit) && l.isInt && h.isInt);
      return l.isInt && h.isInt ? int(Math.round(v)) : float(v);
    }));
  },
});

// ---------- batch 3: pulses (Barlow's indispensabilities), metric divisions, chord mixing ----------

const seqLen = (v: Value) => (v.t === 'closure' ? 0 : sequenceOf(v)?.length ?? 1);

/** Interpretation of a pulse value: 1 / -1 for rhythm, or 0 / mapped LOW-HIGH for velocity. */
function pulseInterpreter(a: { max?: Value; low?: Value; high?: Value }, ctx: Ctx) {
  if (!given(a.max)) return (p: number) => int(p < 0 ? -1 : 1);
  const max = toNum(a.max, ctx, 'max-indispensability').v;
  if (!given(a.low) || !given(a.high)) throw new AcError('give both a low and a high value with the maximum indispensability');
  const lo = toNum(a.low, ctx, 'low'), hi = toNum(a.high, ctx, 'high');
  return (p: number) => (p < 0 ? int(0) : numericResult(lo.v + (max ? p / max : 0) * (hi.v - lo.v), lo.isInt && hi.isInt, undefined));
}

function thinned(indisp: Value, level: Value | undefined, who: string) {
  const src = toSource(indisp), period = seqLen(indisp) || 1;
  const lv = level ? toSource(level) : undefined;
  let i = 0, cur = 0;
  return (c: Ctx) => {
    if (lv && i % period === 0) cur = pull(lv, c, 'thinning level').v;
    i++;
    const p = pull(src, c, who).v;
    return lv && p < cur ? -1 : p;
  };
}

define({
  name: 'produce-pulse', kind: 'generator', family: 'rhythm', params: ['produce-indispensability', 'produce-level'],
  optional: ['max-indispensability-level', 'low-value', 'high-value'],
  summary: 'Pulses thinned at a level (a new level each bar): 1 / -1 for rhythm, or velocities between LOW and HIGH.',
  impl: (a, ctx) => {
    const next = thinned(a['produce-indispensability']!, a['produce-level']!, 'indispensability');
    const interp = pulseInterpreter({ max: a['max-indispensability-level'], low: a['low-value'], high: a['high-value'] }, ctx);
    return closure('produce-pulse', (c) => interp(next(c)));
  },
});

define({
  name: 'interpret-pulse', kind: 'generator', family: 'rhythm', params: ['produce-pulse'], optional: ['max-indispensability', 'low', 'high'],
  summary: 'Pulse values (already thinned) as 1 / -1 for rhythm, or as velocities between LOW and HIGH.',
  impl: (a, ctx) => {
    const next = thinned(a['produce-pulse']!, undefined, 'pulse');
    const interp = pulseInterpreter({ max: a['max-indispensability'], low: a.low, high: a.high }, ctx);
    return closure('interpret-pulse', (c) => interp(next(c)));
  },
});

define({
  name: 'thin-pulse', kind: 'generator', family: 'rhythm', params: ['indispensability-list', 'to-thin'],
  summary: 'The indispensabilities with those below the thinning level (new each bar) set to -1.',
  impl: (a) => {
    const next = thinned(a['indispensability-list']!, a['to-thin']!, 'indispensability');
    return closure('thin-pulse', (c) => int(next(c)));
  },
});

define({
  name: 'thin', kind: 'tool', family: 'rhythm', params: ['indispensability-list', 'level'],
  summary: 'The list with values below LEVEL set to -1.',
  impl: (a, ctx) => {
    const lv = toNum(a.level!, ctx, 'level').v;
    return list(needSequence(a['indispensability-list']!, 'thin').map((v) => (toNum(v, ctx, 'value').v < lv ? int(-1) : v)));
  },
});

define({
  name: 'pulse-hierarchy', kind: 'tool', family: 'rhythm', rest: 'divisions',
  summary: 'Indispensabilities for a metric division such as 3 2 2 (3/4 in sixteenths); equal levels in random order.',
  impl: (a, ctx) => {
    const ds = (a.rest ?? []).map((v) => Math.round(toNum(v, ctx, 'division').v));
    if (!ds.length || ds.some((d) => d < 1)) throw new AcError('pulse-hierarchy needs divisions of 1 or more, e.g. (pulse-hierarchy 3 2 2)');
    const n = ds.reduce((x, y) => x * y, 1);
    // The level of a pulse: how coarse a division it starts.
    const level = (i: number) => {
      if (i === 0) return 0;
      let unit = n;
      for (let k = 0; k < ds.length; k++) { unit /= ds[k]; if (i % unit === 0) return k + 1; }
      return ds.length;
    };
    const out = new Array<number>(n);
    let value = n - 1;
    for (let lv = 0; lv <= ds.length; lv++) {
      const at = Array.from({ length: n }, (_, i) => i).filter((i) => level(i) === lv);
      for (let k = at.length - 1; k > 0; k--) { const j = ctx.rng.index(k + 1); [at[k], at[j]] = [at[j], at[k]]; }
      for (const i of at) out[i] = value--;
    }
    return list(out.map(int));
  },
});

define({
  name: 'pulse-interpolation', kind: 'tool', family: 'rhythm', params: ['list1', 'list2', 'rate'],
  summary: 'LIST1 changing into LIST2 one value at a time, each stage used RATE times, as one list.',
  impl: (a, ctx) => {
    const l1 = needSequence(a.list1!, 'list1').map((v) => toNum(v, ctx, 'list1').v), l2 = needSequence(a.list2!, 'list2').map((v) => toNum(v, ctx, 'list2').v);
    if (l1.length !== l2.length) throw new AcError('pulse-interpolation needs lists of the same length');
    const rate = Math.max(1, Math.round(toNum(a.rate!, ctx, 'rate').v));
    const cur = [...l1], out: number[] = [];
    for (;;) {
      for (let r = 0; r < rate; r++) out.push(...cur);
      const diff = cur.map((v, i) => (v !== l2[i] ? i : -1)).filter((i) => i >= 0);
      if (!diff.length) break;
      const i = diff[ctx.rng.index(diff.length)];
      cur[i] = l2[i];
    }
    return list(out.map(int));
  },
});

/** Divisors of N within LO-HI. */
const divisors = (n: number, lo: number, hi: number) => Array.from({ length: n }, (_, i) => i + 1).filter((d) => n % d === 0 && d >= lo && d <= hi);

function metricValues(value: Value, lower: Value | undefined, upper: Value | undefined) {
  const vs = toSource(value), ls = given(lower) ? toSource(lower) : undefined, us = given(upper) ? toSource(upper) : undefined;
  let d = 0, left = 0;
  return (c: Ctx) => {
    if (left <= 0) {
      const v = Math.trunc(pull(vs, c, 'value').v);
      if (v < 1) throw new AcError(`metric-values needs a positive integer value, got ${v}`);
      const lo = ls ? pull(ls, c, 'lower-limit').v : 1, hi = us ? pull(us, c, 'upper-limit').v : v;
      const ds = divisors(v, lo, hi);
      if (!ds.length) throw new AcError(`no divisor of ${v} lies between ${lo} and ${hi}`);
      d = ds[c.rng.index(ds.length)];
      left = v;
    }
    left -= d;
    return int(d);
  };
}

define({
  name: 'metric-values', kind: 'generator', family: 'rhythm', params: ['value'], optional: ['lower-limit', 'upper-limit'],
  summary: 'A random divisor of VALUE, repeated until it adds up to VALUE; then another.',
  impl: (a) => { const f = metricValues(a.value!, a['lower-limit'], a['upper-limit']); return closure('metric-values', f); },
});

define({
  name: 'metric-pattern', kind: 'tool', family: 'rhythm', params: ['n', 'value'], optional: ['lower-limit', 'upper-limit'],
  summary: 'N values from METRIC-VALUES as a list.',
  impl: (a, ctx) => {
    const f = metricValues(a.value!, a['lower-limit'], a['upper-limit']);
    return list(Array.from({ length: Math.round(once(a.n!, ctx, 'n').v) }, () => f(ctx)));
  },
});

define({
  name: 'metric-fractions', kind: 'generator', family: 'rhythm', params: ['generator'],
  summary: '1/N repeated N times (adding up to 1) for each N from GENERATOR.',
  impl: (a) => {
    const g = toSource(a.generator!);
    let d = 0, left = 0;
    return closure('metric-fractions', (c) => {
      if (left <= 0) {
        d = Math.trunc(pull(g, c, 'divisor').v);
        if (d < 1) throw new AcError(`metric-fractions needs a positive integer, got ${d}`);
        left = d;
      }
      left--;
      return d === 1 ? int(1) : float(1 / d);
    });
  },
});

define({
  name: 'mix-chords', kind: 'generator', family: 'chords', params: ['chords', 'number-per-chord'],
  summary: 'Chord 1, a mixture of chords 1 and 2, chord 2, a mixture of 2 and 3, ... (NUMBER-PER-CHORD notes from each).',
  impl: (a, ctx) => {
    const src = chordSource(a.chords!, ctx, 'chords'), per = toSource(a['number-per-chord']!);
    let cur: Value | undefined, mixNext = false;
    const pick = (ch: number[], n: number, c: Ctx) => {
      const idx = ch.map((_, i) => i);
      for (let k = idx.length - 1; k > 0; k--) { const j = c.rng.index(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; }
      return idx.slice(0, Math.max(0, Math.min(n, ch.length))).sort((x, y) => x - y).map((i) => ch[i]);
    };
    return closure('mix-chords', (c) => {
      if (cur === undefined) cur = src.next(c);
      if (!mixNext) { mixNext = true; return cur; }
      const nxt = src.next(c);
      const n1 = Math.round(pull(per, c, 'number-per-chord').v), n2 = Math.round(pull(per, c, 'number-per-chord').v);
      const mix = [...pick(chordNums(cur, c, 'chord'), n1, c), ...pick(chordNums(nxt, c, 'chord'), n2, c)];
      cur = nxt; mixNext = false;
      return nums(mix);
    }, () => { cur = undefined; mixNext = false; });
  },
});

define({
  name: 'no-more-than', kind: 'tool', family: 'filters', params: ['constraints', 'generator'], keys: { n: int(100), 'pitch-class': undefined, stop: int(500) },
  summary: 'N values from GENERATOR with each constrained value used at most the given number of times.',
  impl: (a, ctx) => {
    const cs = needSequence(a.constraints!, 'constraints');
    if (cs.length % 2) throw new AcError('no-more-than needs constraints as count value count value ...');
    const pcm = given(a['pitch-class']);
    const key = (v: Value) => { const x = toNum(v, ctx, 'value').v; return pcm ? pcOf(x) : x; };
    const lim = [] as { k: number; n: number; used: number }[];
    for (let i = 0; i < cs.length; i += 2) lim.push({ n: Math.round(toNum(cs[i], ctx, 'count').v), k: key(cs[i + 1]), used: 0 });
    const n = given(a.n) ? Math.round(toNum(a.n, ctx, 'n').v) : undefined;
    const stop = Math.round(toNum(a.stop!, ctx, 'stop').v);
    const g = toSource(a.generator!), out: Value[] = [];
    for (let t = 0; t < stop + (n ?? 0) * 0; ) {
      if (n !== undefined ? out.length >= n : lim.every((l) => l.used >= l.n)) break;
      const v = g.next(ctx), l = lim.find((e) => e.k === key(v));
      if (l && l.used >= l.n) { t++; continue; }
      if (l) l.used++;
      out.push(v);
    }
    return list(out);
  },
});

// ---------- batch 4: ramps, intervals, repetitions, selection, splitting, sieves ----------

define({
  name: 'ramp', kind: 'generator', family: 'series', params: ['begin', 'end', 'increment'], keys: { conversion: undefined, wrap: sym('t'), round: undefined },
  summary: 'BEGIN, BEGIN+INCREMENT, ... up to END, then wrapping round (or starting again with :wrap nil).',
  impl: (a, ctx) => {
    const b = once(a.begin!, ctx, 'begin'), e = once(a.end!, ctx, 'end'), inc = once(a.increment!, ctx, 'increment');
    if (inc.v === 0) throw new AcError('ramp needs an increment other than 0');
    const isInt = b.isInt && e.isInt && inc.isInt, wrap = truthy(a.wrap!);
    const lo = Math.min(b.v, e.v), hi = Math.max(b.v, e.v), period = hi - lo + 1;
    let v: number | undefined;
    return closure('ramp', (c) => {
      if (v === undefined) v = b.v;
      else {
        v += inc.v;
        if (v > hi || v < lo) v = wrap ? lo + ((((v - lo) % period) + period) % period) : b.v;
      }
      // :round 1 asks for integers even when the ramp has real numbers.
      let out = numericResult(v, isInt || (given(a.round) && a.round.t === 'int'), given(a.round) ? a.round : undefined, c);
      if (given(a.conversion)) out = apply(a.conversion, [out], c);
      return out;
    }, () => { v = undefined; });
  },
});

define({
  name: 'random-intervals', kind: 'generator', family: 'random', params: ['low', 'high'], rest: 'intervals',
  summary: 'A random start between LOW and HIGH, then steps up or down by one of the INTERVALS, staying in range.',
  impl: (a, ctx) => {
    const lo = once(a.low!, ctx, 'low'), hi = once(a.high!, ctx, 'high');
    const ivs = (a.rest ?? []).map((v) => toNum(v, ctx, 'interval').v);
    if (!ivs.length) throw new AcError('random-intervals needs at least one interval');
    let cur: number | undefined;
    return closure('random-intervals', (c) => {
      if (cur === undefined) cur = lo.isInt && hi.isInt ? c.rng.intIn(lo.v, hi.v) : c.rng.uniform(lo.v, hi.v);
      else {
        const opts = ivs.flatMap((i) => [cur! + i, cur! - i]).filter((x) => x >= lo.v && x <= hi.v);
        if (!opts.length) throw new AcError(`random-intervals: no interval keeps ${cur} between ${lo.v} and ${hi.v}`);
        cur = opts[c.rng.index(opts.length)];
      }
      return numericResult(cur, lo.isInt && hi.isInt && Number.isInteger(cur));
    }, () => { cur = undefined; });
  },
});

const sameVal = (x: Value, y: Value) => print(x) === print(y) || (isNum(x) && isNum(y) && x.v === y.v);

define({
  name: 'remove-repetitions', kind: 'generator', family: 'filters', params: ['generator-or-object'], keys: { stop: int(100) },
  summary: 'Values from the generator, skipping any that repeat the previous one.',
  impl: (a, ctx) => {
    const g = toSource(a['generator-or-object']!), stop = Math.round(once(a.stop!, ctx, 'stop').v);
    let prev: Value | undefined;
    return closure('remove-repetitions', (c) => {
      for (let t = 0; t < stop; t++) {
        const v = g.next(c);
        if (prev === undefined || !sameVal(v, prev)) { prev = v; return v; }
      }
      throw new AcError(`remove-repetitions: the same value ${print(prev!)} came ${stop} times in a row (raise :stop, or use a generator with more variety)`);
    }, () => { prev = undefined; });
  },
});

define({
  name: 'scale-intervals', kind: 'generator', family: 'pitch', params: ['first', 'intervals', 'allowed-values'], keys: { stop: int(100) },
  summary: 'FIRST, then intervals from INTERVALS added, keeping only results that are ALLOWED-VALUES.',
  impl: (a, ctx) => {
    const fs = toSource(a.first!), ivs = toSource(a.intervals!), stop = Math.round(once(a.stop!, ctx, 'stop').v);
    const allowed = needSequence(a['allowed-values']!, 'allowed-values').map((v) => toNum(v, ctx, 'allowed value').v);
    let cur: number | undefined;
    return closure('scale-intervals', (c) => {
      if (cur === undefined) { cur = pull(fs, c, 'first').v; return numericResult(cur, Number.isInteger(cur)); }
      for (let t = 0; t < stop; t++) {
        const x = cur + pull(ivs, c, 'interval').v;
        if (allowed.includes(x)) { cur = x; return numericResult(x, Number.isInteger(x)); }
      }
      throw new AcError(`scale-intervals: no allowed value found from ${cur} in ${stop} tries (is the first value one of the allowed values?)`);
    }, () => { cur = undefined; });
  },
});

define({
  name: 'select-generator-by-number', kind: 'generator', family: 'random', params: ['number'], rest: 'generators',
  summary: 'NUMBER (1, 2, ...) chooses which generator gives the next value.',
  impl: (a) => {
    const n = toSource(a.number!), gs = (a.rest ?? []).map(toSource);
    if (!gs.length) throw new AcError('select-generator-by-number needs at least one generator');
    return closure('select-generator-by-number', (c) => {
      const k = Math.round(pull(n, c, 'number').v);
      if (k < 1 || k > gs.length) throw new AcError(`select-generator-by-number: number ${k} but there ${gs.length === 1 ? 'is 1 generator' : `are ${gs.length} generators`}`);
      return gs[k - 1].next(c);
    });
  },
});

define({
  name: 'skip-rests', kind: 'generator', family: 'rhythm', params: ['object-with-rests', 'new-values'], keys: { default: int(0) },
  summary: 'A value from NEW-VALUES only when the rhythm value is not a rest; DEFAULT for rests.',
  impl: (a) => {
    const r = toSource(a['object-with-rests']!), nv = toSource(a['new-values']!);
    return closure('skip-rests', (c) => (pull(r, c, 'rhythm').v < 0 ? a.default! : nv.next(c)));
  },
});

define({
  name: 'split', kind: 'generator', family: 'rhythm', params: ['value', 'lower-limit', 'probability-of-split', 'number-of-branches'], keys: { conversion: undefined },
  summary: 'A space grammar (Jones): VALUE split into branches, and those again, down to LOWER-LIMIT; values one at a time.',
  impl: (a) => {
    const vs = toSource(a.value!), ls = toSource(a['lower-limit']!), ps = toSource(a['probability-of-split']!), bs = toSource(a['number-of-branches']!);
    const conv = given(a.conversion) ? a.conversion : undefined;
    let queue: number[] = [];
    return closure('split', (c) => {
      if (!queue.length) {
        const v = pull(vs, c, 'value').v, low = pull(ls, c, 'lower-limit').v;
        const grow = (x: number, depth: number): number[] => {
          const p = pull(ps, c, 'probability-of-split').v, b = Math.max(1, Math.round(pull(bs, c, 'number-of-branches').v));
          if (depth > 30 || b < 2 || x / b < low || c.rng.float() >= p) return [x];
          return Array.from({ length: b }, () => grow(x / b, depth + 1)).flat();
        };
        queue = grow(v, 0);
      }
      const x = queue.shift()!;
      const out = numericResult(x, Number.isInteger(x));
      return conv ? apply(conv, [out], c) : out;
    }, () => { queue = []; });
  },
});

define({
  name: 'test-generator', kind: 'tool', family: 'inspection', params: ['n', 'generator'], keys: { chord: sym('t') },
  summary: 'The smallest and largest values from N applications of GENERATOR (per position with :chord nil).',
  impl: (a, ctx) => {
    const n = Math.round(once(a.n!, ctx, 'n').v), g = toSource(a.generator!);
    const vals = Array.from({ length: n }, () => g.next(ctx));
    const fmt = (x: number) => print(numericResult(x, Number.isInteger(x)));
    const range = (xs: number[], label = '') => [`minimum${label} = ${fmt(Math.min(...xs))}`, `maximum${label} = ${fmt(Math.max(...xs))}`].map((s) => ({ t: 'str', v: s }) as Value);
    if (a.chord!.t === 'nil') {
      const rows = vals.map((v) => chordNums(v, ctx, 'value'));
      const dims = Math.max(...rows.map((r) => r.length));
      return list(Array.from({ length: dims }, (_, d) => list(range(rows.map((r) => r[d]).filter((x) => x !== undefined), ` ${d + 1}`))));
    }
    return list(range(vals.flatMap((v) => chordNums(v, ctx, 'value'))));
  },
});

define({
  name: 'interpret-sieve', kind: 'tool', family: 'rhythm', params: ['pattern', 'sieve', 'type'],
  summary: 'A sieve (positions from 1) applied to a rhythm pattern: types 1-4 (on/off, joined, and their inverses).',
  impl: (a, ctx) => {
    const p = needSequence(a.pattern!, 'pattern').map((v) => toNum(v, ctx, 'pattern'));
    const sv = new Set(needSequence(a.sieve!, 'sieve').map((v) => Math.round(toNum(v, ctx, 'sieve').v)));
    const type = Math.round(toNum(a.type!, ctx, 'type').v);
    if (![1, 2, 3, 4].includes(type)) throw new AcError('interpret-sieve type should be 1, 2, 3 or 4');
    const on = (i: number) => (type === 1 || type === 2 ? sv.has(i + 1) : !sv.has(i + 1));
    const res = (x: number, isInt: boolean) => numericResult(x, isInt);
    if (type === 1 || type === 3) return list(p.map((x, i) => res(on(i) ? Math.abs(x.v) : -Math.abs(x.v), x.isInt)));
    const out: { v: number; isInt: boolean }[] = [];
    let cur: { v: number; isInt: boolean } | undefined, lead: { v: number; isInt: boolean } | undefined;
    p.forEach((x, i) => {
      if (on(i)) { if (cur) out.push(cur); cur = { v: Math.abs(x.v), isInt: x.isInt }; }
      else if (cur) { cur.v += Math.abs(x.v); cur.isInt &&= x.isInt; }
      else lead = { v: (lead?.v ?? 0) + Math.abs(x.v), isInt: (lead?.isInt ?? true) && x.isInt };
    });
    if (cur) out.push(cur);
    return list([...(lead ? [res(-lead.v, lead.isInt)] : []), ...out.map((x) => res(x.v, x.isInt))]);
  },
});

// ---------- batch 5: showing, plotting, help, files and the environment ----------

/** Something for the interface to do: download a file, open a link, show a message, ... */
export const effect = (kind: string, data: Record<string, unknown>): Value => ({ t: 'obj', name: kind, kind: 'effect', data: { effect: kind, ...data } });

const strArg = (v: Value | undefined, what: string): string => {
  if (!v || v.t === 'nil') return '';
  if (v.t === 'str') return v.v;
  if (v.t === 'sym') return v.name;
  throw new AcError(`${what} should be a string, got ${print(v)}`);
};

define({
  name: 'show', kind: 'tool', family: 'inspection', params: ['number', 'function'],
  keys: { title: undefined, 'view-size': undefined, 'number-per-line': undefined, scratch: undefined },
  summary: 'The results of NUMBER applications of FUNCTION, NUMBER-PER-LINE to a line.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.number!, ctx, 'number').v), g = toSource(a.function!);
    const per = given(a['number-per-line']) ? toSource(a['number-per-line']) : undefined;
    const vals = Array.from({ length: n }, () => print(g.next(ctx)));
    const lines: string[] = [];
    for (let i = 0; i < vals.length;) {
      const k = per ? Math.max(1, Math.round(pull(per, ctx, 'number-per-line').v)) : 10;
      lines.push(vals.slice(i, i + k).join(' '));
      i += k;
    }
    const title = strArg(a.title, 'title');
    return { t: 'str', v: (title ? title + '\n' : '') + lines.join('\n') };
  },
});

define({
  name: 'plot-many', kind: 'tool', family: 'inspection', params: ['number'], rest: 'arguments',
  summary: 'Plots several generators (NUMBER values each), lists or stockpiles together; an optional title first.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.number!, ctx, 'number').v);
    let args = a.rest ?? [];
    let title = '';
    if (args[0]?.t === 'str') { title = args[0].v; args = args.slice(1); }
    if (!args.length) throw new AcError('plot-many needs something to plot');
    const lines = args.map((v, k) => {
      const seq = v.t === 'closure' ? undefined : sequenceOf(v);
      const vals = seq ?? (() => { const s = toSource(v); return Array.from({ length: n }, () => s.next(ctx)); })();
      return vals.map((x) => {
        if (x.t === 'list') throw new AcError(`plot-many cannot plot chords (argument ${k + 1}); use plot`);
        return toNum(x, ctx, 'plotted value').v;
      });
    });
    return { t: 'obj', name: title || 'plot', kind: 'plot', data: { lines, title } };
  },
});

define({
  name: 'lisp', kind: 'tool', family: 'lisp', params: ['expression'],
  summary: 'The value of EXPRESSION, accepted wherever a field expects something else.',
  impl: (a) => a.expression!,
});

define({
  name: 'shortcut', kind: 'tool', family: 'lisp', params: ['symbol', 'function'],
  summary: "Another name for a function, e.g. (shortcut 'sc #'series-choice).",
  impl: (a, ctx) => {
    const s = a.symbol!, f = a.function!;
    if (s.t !== 'sym') throw new AcError("shortcut needs a quoted name: (shortcut 'sc #'series-choice)");
    if (f.t !== 'fn') throw new AcError("shortcut needs a function with a function quote: #'series-choice");
    if (lookupFnName(s.name) || ctx.env.userFns.has(s.name)) throw new AcError(`${s.name} is already the name of a function; choose another shortcut`);
    ctx.env.userFns.set(s.name, f);
    return s;
  },
});

for (const kind of ['generator', 'tool', 'transformer'] as const) {
  const add = (name: string, extra: Partial<UserHelp>, ctx: Ctx) => {
    const prev = ctx.env.userHelp.get(name);
    ctx.env.userHelp.set(name, { kind, ...prev, ...extra });
  };
  define({
    name: `add-new-${kind}`, kind: 'tool', family: 'lisp', params: ['name', 'text'], optional: ['examples'], rest: undefined,
    keys: undefined,
    summary: `Adds help for your own ${kind} NAME: TEXT and a string of examples.`,
    impl: (a, ctx) => {
      if (a.name!.t !== 'sym') throw new AcError(`add-new-${kind} needs a quoted name, e.g. 'my-${kind}`);
      add(a.name!.name, { text: strArg(a.text, 'text'), examples: given(a.examples) ? strArg(a.examples, 'examples') : undefined }, ctx);
      return a.name!;
    },
  });
  define({
    name: `add-${kind}-brief`, kind: 'tool', family: 'lisp', params: ['name', 'text'],
    summary: `Adds a one-line description of your own ${kind} NAME.`,
    impl: (a, ctx) => {
      if (a.name!.t !== 'sym') throw new AcError(`add-${kind}-brief needs a quoted name`);
      add(a.name!.name, { brief: strArg(a.text, 'text') }, ctx);
      return a.name!;
    },
  });
}

define({
  name: 'basic-error-message', kind: 'tool', family: 'lisp', params: ['string'],
  summary: 'Stops with STRING as an error message (for your own functions).',
  impl: (a) => { throw new AcError(strArg(a.string, 'message')); },
});

define({
  name: 'open-url', kind: 'tool', family: 'inspection', params: ['string'],
  summary: 'Opens a web page in a new browser tab.',
  impl: (a) => {
    const url = strArg(a.string, 'url');
    if (!/^https?:\/\//i.test(url)) throw new AcError('open-url needs an address starting with http:// or https://');
    return effect('url', { url });
  },
});

define({
  name: 'unix', kind: 'tool', family: 'inspection', params: ['command-string'], optional: ['print'],
  summary: 'Not possible in a browser: a web page cannot run commands on your computer.',
  impl: () => { throw new AcError('a web page cannot run commands on your computer. Run the command in a terminal instead.'); },
});

define({
  name: 'clear-preference-file', kind: 'tool', family: 'inspection',
  summary: 'Forgets the saved settings (MIDI output, instruments, layout); the open project stays.',
  impl: () => effect('clear-prefs', {}),
});

define({
  name: 'pick-editor-font', kind: 'tool', family: 'inspection',
  summary: 'Chooses the size of the editor font.',
  impl: () => effect('editor-font', {}),
});

define({
  name: 'change-object-order', kind: 'tool', family: 'inspection',
  summary: 'Opens a list of the objects to put them in another order.',
  impl: () => effect('object-order', {}),
});

define({
  name: 'allow-larger-quantization-stack', kind: 'tool', family: 'inspection',
  summary: 'Has no effect here (there is no FOMUS export to quantise for).',
  impl: () => ({ t: 'str', v: 'Nothing to change: this app has no FOMUS export, so no quantisation stack.' }),
});

define({
  name: 'help->file', kind: 'tool', family: 'inspection', keys: { type: undefined, prose: sym('t'), brief: undefined, html: sym('t'), open: sym('t'), release: undefined },
  summary: 'Saves the help as one file (HTML or text), optionally only one kind or only the brief descriptions.',
  impl: (a) => {
    const types = given(a.type) ? (sequenceOf(a.type) ?? [a.type]).map((v) => strArg(v, 'type').toLowerCase()) : ['everything'];
    return effect('help-file', { types, prose: truthy(a.prose!), brief: given(a.brief), html: truthy(a.html!), open: truthy(a.open!) });
  },
});

function textLines(header: Value, foot: Value, n: number, params: Value[], ctx: Ctx): string {
  const srcs = params.map((p) => (p.t === 'closure' || p.t === 'list' || p.t === 'obj' ? toSource(p) : undefined));
  const show = (v: Value) => (v.t === 'str' ? v.v : print(v));
  const lines: string[] = [];
  const h = strArg(header, 'header'), f = strArg(foot, 'foot');
  if (h) lines.push(h);
  for (let i = 0; i < n; i++) {
    let line = '';
    params.forEach((p, k) => {
      const v = srcs[k] ? srcs[k]!.next(ctx) : p;
      const s = show(v);
      // Punctuation characters (#\, #\;) attach to the value before them.
      line += (line && !/^[,;:.]$/.test(s) ? ' ' : '') + s;
    });
    lines.push(line);
  }
  if (f) lines.push(f);
  return lines.join('\n');
}

define({
  name: 'create-text-file', kind: 'tool', family: 'inspection', params: ['header-string', 'foot-string', 'number'], rest: 'to-generate-parameters',
  summary: 'A text file of NUMBER lines, each with one value from every parameter, between a header and a foot.',
  impl: (a, ctx) => effect('download', {
    file: 'data.txt', mime: 'text/plain',
    text: textLines(a['header-string']!, a['foot-string']!, Math.round(once(a.number!, ctx, 'number').v), a.rest ?? [], ctx) + '\n',
  }),
});

define({
  name: 'create-text-window', kind: 'tool', family: 'inspection', params: ['header-string', 'foot-string', 'number'], rest: 'to-generate-parameters',
  summary: 'NUMBER lines, each with one value from every parameter, between a header and a foot.',
  impl: (a, ctx) => ({ t: 'str', v: textLines(a['header-string']!, a['foot-string']!, Math.round(once(a.number!, ctx, 'number').v), a.rest ?? [], ctx) }),
});

define({
  name: 'freq->samples', kind: 'tool', family: 'arithmetic', params: ['frequency'],
  summary: 'The number of samples in one period of FREQUENCY (at the sound-file sample rate).',
  impl: (a, ctx) => {
    const f = toNum(a.frequency!, ctx, 'frequency').v;
    if (!(f > 0)) throw new AcError('frequency should be above 0');
    return int(Math.round(ctx.env.sampleRate / f));
  },
});

define({
  name: 'seconds->samples', kind: 'tool', family: 'arithmetic', params: ['seconds'],
  summary: 'The number of samples in SECONDS (at the sound-file sample rate).',
  impl: (a, ctx) => int(Math.round(toNum(a.seconds!, ctx, 'seconds').v * ctx.env.sampleRate)),
});

// ---------- sections: rhythmic unit, phrase groups ----------

import { resolveObject } from './masks.js';
import type { SectionOutput } from '../sections/types.js';

export function sectionOfValue(v: Value, ctx: Ctx, who: string): SectionOutput {
  const o = resolveObject(v, ctx);
  if (o.t === 'obj' && o.kind === 'section') return (o.data as { section: SectionOutput }).section;
  throw new AcError(`${who} needs a section, got ${print(v)}`);
}

define({
  name: 'get-rhythmic-unit', kind: 'tool', family: 'rhythm', params: ['section-or-community'],
  summary: 'A clock unit (ms) that the section could have been made with: the largest that divides every start time and duration.',
  impl: (a, ctx) => {
    const s = sectionOfValue(a['section-or-community']!, ctx, 'get-rhythmic-unit');
    const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x);
    const vals = s.notes.flatMap((n) => [Math.round(n.start), Math.round(n.dur)]).filter((x) => x > 0);
    if (!vals.length) throw new AcError('the section has no notes');
    return int(vals.reduce(gcd));
  },
});

define({
  name: 'print-phrase-groupings', kind: 'generator', family: 'inspection', params: ['section', 'parameter', 'to-produce-value'],
  summary: "For each note of SECTION, a value where a phrase group begins (Tenney), otherwise blank.",
  impl: (a, ctx) => {
    const s = sectionOfValue(a.section!, ctx, 'print-phrase-groupings');
    const p = a.parameter!.t === 'sym' ? a.parameter!.name : '';
    const val = (n: SectionOutput['notes'][number], i: number) => {
      if (p === 'pitch') { const ps = Array.isArray(n.pitch) ? n.pitch : [n.pitch]; return ps.reduce((x, y) => x + y, 0) / ps.length; }
      if (p === 'duration') return n.dur;
      if (p === 'velocity') return n.vel;
      if (p === 'attacks' || p === 'attack') return i + 1 < s.notes.length ? s.notes[i + 1].start - n.start : 0;
      throw new AcError('print-phrase-groupings: the parameter should be pitch, duration, attacks or velocity');
    };
    const vs = s.notes.map(val), d = vs.map((v, i) => (i ? Math.abs(v - vs[i - 1]) : 0));
    const starts = new Set<number>([0]);
    for (let i = 2; i < d.length - 1; i++) if (d[i] > d[i - 1] && d[i] > d[i + 1]) starts.add(i);
    const tp = a['to-produce-value']!, src = tp.t === 'sym' ? undefined : toSource(tp);
    let i = 0;
    return closure('print-phrase-groupings', (c) => {
      const k = i++ % Math.max(1, s.notes.length);
      return starts.has(k) ? (src ? src.next(c) : tp) : { t: 'str', v: '' };
    }, () => { i = 0; });
  },
});

define({
  name: 'get-input', kind: 'tool', family: 'inspection', params: ['object'],
  summary: 'The input of a made object, field by field.',
  impl: (a, ctx) => {
    const v = a.object!;
    const name = v.t === 'obj' || v.t === 'sym' ? v.name : '';
    const rec = ctx.env.records.get(name.toLowerCase());
    if (!rec) {
      if (v.t === 'obj' && v.kind === 'shape') return { t: 'str', v: `${name}: a default shape (no input)` };
      throw new AcError(`get-input needs a made object, got ${print(v)}`);
    }
    return list(Object.entries(rec.input).filter(([, x]) => x !== '').map(([k, x]) => list([{ t: 'kw', name: k }, { t: 'str', v: x }] as Value[])));
  },
});
