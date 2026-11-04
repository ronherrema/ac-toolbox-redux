// Lines and motions: generate-line, grow, sine, jump, morph, mutate and relatives.

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { apply } from '../eval.js';
import { numericResult } from '../numeric.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Num, type Source } from '../source.js';
import { float, int, list, NIL, type Value, print, typeName } from '../values.js';
import { convertObject } from './masks.js';
import { DEFAULT_STOP, given, once, pull } from './util.js';

const curveAt = (x: number, curved: boolean, k: number) => (curved && k !== 0 ? (Math.exp(k * x) - 1) / (Math.exp(k) - 1) : x);

/** Output: ROUND first, then CONVERSION, else the integer-ness of the inputs. */
function out(x: number, isInt: boolean, a: Args, c: Ctx): Value {
  if (given(a.round)) return numericResult(x, isInt, a.round, c);
  if (given(a.conversion)) return apply(a.conversion!, [float(x)], c);
  return numericResult(x, isInt);
}

// ---------- generate-line ----------

define({
  name: 'generate-line', aliases: ['gl'], kind: 'generator', family: 'lines', params: ['start', 'n', 'end'],
  keys: { exponential: undefined, curve: undefined, round: undefined, disjunct: undefined, add: undefined, min: undefined, max: undefined },
  summary: 'Line segments: N points from START to END, then on to the next END, endlessly; N and END may change.',
  impl: (a, ctx) => {
    const startS = given(a.start) ? toSource(a.start) : undefined;
    const nS = toSource(a.n!), endS = toSource(a.end!);
    const curved = given(a.curve) || given(a.exponential);
    const k = given(a.curve) ? once(a.curve, ctx, 'curve').v : 2;
    const disjunct = given(a.disjunct);
    const addS = given(a.add) ? toSource(a.add) : undefined;
    const lo = given(a.min) ? toSource(a.min) : undefined, hi = given(a.max) ? toSource(a.max) : undefined;
    let from: Num | undefined, to: Num | undefined, n = 0, i = 0;
    return closure('generate-line', (c) => {
      if (!to || i >= n) {
        if (!to) from = startS ? pull(startS, c, 'start') : pull(endS, c, 'end');
        else from = disjunct && startS ? pull(startS, c, 'start') : to;
        to = pull(endS, c, 'end');
        n = Math.max(2, Math.round(pull(nS, c, 'n').v));
        i = 0;
      }
      const f = curveAt(i / (n - 1), curved, k);
      i++;
      const isInt = from!.isInt && to.isInt;
      let x = from!.v + f * (to.v - from!.v);
      if (addS) {
        const L = lo ? pull(lo, c, 'min').v : -Infinity, H = hi ? pull(hi, c, 'max').v : Infinity;
        let y = x + pull(addS, c, 'add').v;
        for (let t = 0; t < 100 && (y < L || y > H); t++) y = x + pull(addS, c, 'add').v;
        x = Math.min(H, Math.max(L, y));
      }
      return numericResult(x, isInt, a.round, c);
    });
  },
});

define({
  name: 'exponential-motion', aliases: ['arc'], kind: 'generator', family: 'lines', params: ['n', 'start', 'finish'], keys: { curve: undefined, round: undefined },
  summary: 'N values moving exponentially from START to FINISH, then again.',
  impl: (a, ctx) => {
    const n = Math.max(1, Math.round(once(a.n!, ctx, 'n').v));
    const s = once(a.start!, ctx, 'start'), f = once(a.finish!, ctx, 'finish');
    const k = given(a.curve) ? once(a.curve, ctx, 'curve').v : 2;
    let i = 0;
    return closure('exponential-motion', (c) => {
      // Moving down, the curve mirrors the rising one so it is steep at the end.
      const x = n === 1 ? 0 : i / (n - 1);
      i = (i + 1) % n;
      const y = f.v >= s.v ? curveAt(x, true, k) : 1 - curveAt(1 - x, true, k);
      return numericResult(s.v + y * (f.v - s.v), s.isInt && f.isInt, a.round, c);
    });
  },
});

define({
  name: 'sine', kind: 'generator', family: 'lines', params: ['n', 'low', 'high'], optional: ['phase'],
  summary: 'N values describing one period of a sine between LOW and HIGH; N, LOW and HIGH may change.',
  impl: (a, ctx) => {
    const nS = toSource(a.n!), lo = toSource(a.low!), hi = toSource(a.high!);
    const phase = given(a.phase) ? (once(a.phase, ctx, 'phase').v * Math.PI) / 180 : 0;
    let n = 0, i = 0;
    return closure('sine', (c) => {
      if (i >= n) { n = Math.max(1, Math.round(pull(nS, c, 'n').v)); i = 0; }
      const L = pull(lo, c, 'low'), H = pull(hi, c, 'high');
      const y = (Math.sin((2 * Math.PI * i) / n + phase) + 1) / 2;
      i++;
      return numericResult(L.v + y * (H.v - L.v), L.isInt && H.isInt);
    });
  },
});

define({
  name: 'piecewise', kind: 'generator', family: 'lines', params: ['number', 'a', 'b'], rest: 'more-segments',
  summary: 'Linear segments: NUMBER values from A to B, then NUMBER2 more to C, and so on; an optional last function converts.',
  impl: (a, ctx) => {
    const r = [...(a.rest ?? [])];
    let conv: Value | undefined;
    if (r.length % 2 === 1) conv = r.pop();
    const seg: { n: number; from: Num; to: Num; first: boolean }[] = [];
    let prev = once(a.b!, ctx, 'b');
    seg.push({ n: Math.round(once(a.number!, ctx, 'number').v), from: once(a.a!, ctx, 'a'), to: prev, first: true });
    for (let i = 0; i < r.length; i += 2) {
      const to = once(r[i + 1], ctx, 'value');
      seg.push({ n: Math.round(once(r[i], ctx, 'number').v), from: prev, to, first: false });
      prev = to;
    }
    const vals: Value[] = [];
    for (const s of seg) {
      const isInt = s.from.isInt && s.to.isInt;
      for (let j = 0; j < s.n; j++) {
        // The first segment includes its start; later ones start one step on.
        const f = s.first ? (s.n === 1 ? 1 : j / (s.n - 1)) : (j + 1) / s.n;
        const x = s.from.v + f * (s.to.v - s.from.v);
        vals.push(conv ? apply(conv, [float(x)], ctx) : numericResult(x, isInt));
      }
    }
    if (!vals.length) throw new AcError('piecewise produced no values');
    let i = 0;
    return closure('piecewise', () => vals[i++ % vals.length]);
  },
});

// ---------- series ----------

define({
  name: 'grow', kind: 'generator', family: 'lines', params: ['start', 'growth'],
  keys: { n: undefined, lower: undefined, upper: undefined, reset: { t: 'true' }, function: undefined },
  summary: 'A geometric series (or arithmetic with :function #\'+), optionally N values at a time and clipped.',
  impl: (a) => {
    const startS = toSource(a.start!), gS = toSource(a.growth!);
    const nS = given(a.n) ? toSource(a.n) : undefined;
    const loS = given(a.lower) ? toSource(a.lower) : undefined, hiS = given(a.upper) ? toSource(a.upper) : undefined;
    const reset = given(a.reset);
    const fn = given(a.function) ? a.function : undefined;
    let cur: Num | undefined, g: Num | undefined, n = Infinity, i = 0;
    const clip = (x: Num, c: Ctx): Num => {
      let v = x.v;
      if (loS) v = Math.max(v, pull(loS, c, 'lower').v);
      if (hiS) v = Math.min(v, pull(hiS, c, 'upper').v);
      return { v, isInt: x.isInt };
    };
    return closure('grow', (c) => {
      const newBlock = !cur || i >= n;
      if (newBlock) {
        n = nS ? Math.max(1, Math.round(pull(nS, c, 'n').v)) : Infinity;
        g = pull(gS, c, 'growth');
        if (!cur || reset) {
          cur = clip(pull(startS, c, 'start'), c);
          i = 1;
          return numericResult(cur.v, cur.isInt);
        }
        i = 0;
      } else if (!nS) g = pull(gS, c, 'growth');
      const r = fn ? toNum(apply(fn, [numericResult(cur!.v, cur!.isInt), numericResult(g!.v, g!.isInt)], c), c, 'grow function') : { v: cur!.v * g!.v, isInt: cur!.isInt && g!.isInt };
      cur = clip(r, c);
      i++;
      return numericResult(cur.v, cur.isInt);
    });
  },
});

define({
  name: 'fibonacci', kind: 'generator', family: 'lines', optional: ['seed1', 'seed2'],
  summary: 'The Fibonacci series (0 1 1 2 3 5 ...) or one starting from two other seeds.',
  impl: (a, ctx) => {
    let x = given(a.seed1) ? once(a.seed1, ctx, 'seed1') : { v: 0, isInt: true };
    let y = given(a.seed2) ? once(a.seed2, ctx, 'seed2') : { v: 1, isInt: true };
    return closure('fibonacci', () => {
      const v = numericResult(x.v, x.isInt);
      [x, y] = [y, { v: x.v + y.v, isInt: x.isInt && y.isInt }];
      return v;
    });
  },
});

define({
  name: 'prime-number', kind: 'generator', family: 'lines', optional: ['n'],
  summary: 'The prime numbers in order, from 2 or from the first prime above N.',
  impl: (a, ctx) => {
    let p = given(a.n) ? Math.floor(once(a.n, ctx, 'n').v) : 1;
    const isPrime = (k: number) => { if (k < 2) return false; for (let d = 2; d * d <= k; d++) if (k % d === 0) return false; return true; };
    return closure('prime-number', () => { do p++; while (!isPrime(p)); return int(p); });
  },
});

define({
  name: 'iterate', kind: 'generator', family: 'lines', params: ['function', 'initial-value'],
  summary: 'Applies FUNCTION to the initial value, then to each result in turn.',
  impl: (a) => {
    let v = a['initial-value']!;
    const f = a.function!;
    return closure('iterate', (c) => (v = apply(f, [v], c)));
  },
});

// ---------- deviations ----------

define({
  name: 'jitter', kind: 'generator', family: 'lines', params: ['thing', 'deviation'], keys: { percent: undefined, round: undefined },
  summary: 'THING plus a uniform random deviation within ±DEVIATION (or ±DEVIATION percent).',
  impl: (a) => {
    const tS = toSource(a.thing!), dS = toSource(a.deviation!);
    const pct = given(a.percent);
    return closure('jitter', (c) => {
      const t = pull(tS, c, 'thing'), d = pull(dS, c, 'deviation');
      const range = pct ? (Math.abs(t.v) * d.v) / 100 : d.v;
      const intDev = d.isInt && !pct;
      const dev = intDev ? c.rng.intIn(-Math.round(range), Math.round(range)) : c.rng.uniform(-range, range);
      return numericResult(t.v + dev, t.isInt && intDev, a.round, c);
    });
  },
});

define({
  name: 'shake', kind: 'generator', family: 'lines', params: ['thing', 'deviation'], keys: { percent: undefined, conversion: undefined, round: undefined },
  summary: 'THING plus whatever DEVIATION produces (or that percent of THING).',
  impl: (a) => {
    const tS = toSource(a.thing!), dS = toSource(a.deviation!);
    const pct = given(a.percent);
    return closure('shake', (c) => {
      const t = pull(tS, c, 'thing'), d = pull(dS, c, 'deviation');
      const dev = pct ? (t.v * d.v) / 100 : d.v;
      return out(t.v + dev, t.isInt && d.isInt && !pct, a, c);
    });
  },
});

define({
  name: 'spray', kind: 'generator', family: 'lines', params: ['shape', 'n', 'lower', 'upper', 'deviation'],
  keys: { percent: undefined, dfunction: undefined, round: undefined, min: undefined, max: undefined, conversion: undefined },
  summary: 'A shape as N values between LOWER and UPPER, each with a random deviation (DEVIATION is the total width).',
  impl: (a, ctx) => {
    const n = Math.max(1, Math.round(once(a.n!, ctx, 'n').v));
    const base = convertObject(a.shape!, n, { v: 0, isInt: false }, { v: 1, isInt: false }, {}, ctx).map((v) => toNum(v, ctx).v);
    const loS = toSource(a.lower!), hiS = toSource(a.upper!), dS = toSource(a.deviation!);
    const dfS = given(a.dfunction) ? toSource(a.dfunction) : undefined;
    const minS = given(a.min) ? toSource(a.min) : undefined, maxS = given(a.max) ? toSource(a.max) : undefined;
    const pct = given(a.percent);
    let i = 0;
    return closure('spray', (c) => {
      const L = pull(loS, c, 'lower').v, H = pull(hiS, c, 'upper').v;
      const x = L + base[i] * (H - L);
      i = (i + 1) % n;
      const d = pull(dS, c, 'deviation').v;
      const width = pct ? (Math.abs(x) * d) / 100 : d;
      const lo = minS ? pull(minS, c, 'min').v : -Infinity, hi = maxS ? pull(maxS, c, 'max').v : Infinity;
      const draw = () => x + (dfS ? pull(dfS, c, 'dfunction').v : c.rng.uniform(-1, 1)) * (width / 2);
      let y = draw();
      for (let t = 0; t < 100 && (y < lo || y > hi); t++) y = draw();
      y = Math.min(hi, Math.max(lo, y));
      return out(y, false, a, c);
    });
  },
});

// ---------- leaps ----------

define({
  name: 'jump', kind: 'generator', family: 'lines', params: ['start', 'step', 'chunk'], optional: ['lower', 'upper', 'vary-step', 'loop'],
  summary: 'Steps from a start value CHUNK times, then jumps to a new start; can repeat each chunk LOOP times.',
  impl: (a) => {
    const startS = toSource(a.start!), stepS = toSource(a.step!), chunkS = toSource(a.chunk!);
    const loS = given(a.lower) ? toSource(a.lower) : undefined, hiS = given(a.upper) ? toSource(a.upper) : undefined;
    const vary = given(a['vary-step']);
    const loopS = given(a.loop) ? toSource(a.loop) : undefined;
    let buf: Value[] = [], k = 0;
    const fresh = (c: Ctx) => {
      const chunk = Math.max(1, Math.round(pull(chunkS, c, 'chunk').v));
      const loops = loopS ? Math.max(1, Math.round(pull(loopS, c, 'loop').v)) : 1;
      let x = pull(startS, c, 'start');
      let step = pull(stepS, c, 'step');
      const vals: Value[] = [];
      for (let i = 0; i < chunk; i++) {
        if (i > 0) {
          if (vary) step = pull(stepS, c, 'step');
          x = { v: x.v + step.v, isInt: x.isInt && step.isInt };
          const lo = loS ? pull(loS, c, 'lower').v : -Infinity, hi = hiS ? pull(hiS, c, 'upper').v : Infinity;
          // At a boundary, start over with a new value.
          if (x.v < lo || x.v > hi) break;
        }
        vals.push(numericResult(x.v, x.isInt));
      }
      buf = [];
      for (let l = 0; l < loops; l++) buf.push(...vals);
      k = 0;
    };
    return closure('jump', (c) => {
      if (k >= buf.length) fresh(c);
      return buf[k++];
    });
  },
});

// ---------- between two things ----------

define({
  name: 'choose-interpolation', kind: 'generator', family: 'lines', params: ['chooser'], rest: 'things',
  summary: 'CHOOSER 1 picks from THING1, 2 from THING2, 1.5 from either with equal chance, and so on.',
  impl: (a) => {
    const ch = toSource(a.chooser!);
    const things = (a.rest ?? []).map(toSource);
    if (things.length < 1) throw new AcError('choose-interpolation needs at least one thing to choose from');
    return closure('choose-interpolation', (c) => {
      const vals = things.map((t) => t.next(c));
      const x = Math.min(things.length, Math.max(1, pull(ch, c, 'chooser').v));
      const lo = Math.floor(x), frac = x - lo;
      const pickHigh = lo < things.length && c.rng.uniform(0, 1) < frac;
      return vals[(pickHigh ? lo + 1 : lo) - 1];
    });
  },
});

define({
  name: 'interpolate', kind: 'generator', family: 'lines', params: ['thing1', 'thing2', 'number'], keys: { shape: undefined, finish: undefined },
  summary: 'Over NUMBER values, elements of THING2 gradually replace elements of THING1 (linearly or by a shape).',
  impl: (a, ctx) => {
    const t1 = toSource(a.thing1!), t2 = toSource(a.thing2!);
    const n = Math.max(1, Math.round(once(a.number!, ctx, 'number').v));
    const probs = given(a.shape)
      ? convertObject(a.shape, n, { v: 0, isInt: false }, { v: 1, isInt: false }, {}, ctx).map((v) => toNum(v, ctx).v)
      : Array.from({ length: n }, (_, i) => (n === 1 ? 1 : i / (n - 1)));
    let i = 0;
    return closure('interpolate', (c) => {
      const v1 = t1.next(c), v2 = t2.next(c);
      const p = probs[Math.min(i, n - 1)];
      i++;
      return c.rng.uniform(0, 1) < p ? v2 : v1;
    });
  },
});

define({
  name: 'morph', kind: 'generator', family: 'lines', params: ['thing1', 'thing2', 'index'], keys: { round: undefined, exponential: undefined, curve: undefined },
  summary: 'A value between the next values of THING1 and THING2: INDEX 0 gives THING1, 1 gives THING2.',
  impl: (a, ctx) => {
    const s1 = toSource(a.thing1!), s2 = toSource(a.thing2!), iS = toSource(a.index!);
    const curved = given(a.curve) || given(a.exponential);
    const k = given(a.curve) ? once(a.curve, ctx, 'curve').v : 2;
    return closure('morph', (c) => {
      const x = s1.next(c), y = s2.next(c);
      const idx = Math.min(1, Math.max(0, pull(iS, c, 'index').v));
      const morphOne = (p: Value, q: Value): Value => {
        if (p.t === 'list' && q.t === 'list') return list(p.items.map((v, j) => morphOne(v, q.items[j % q.items.length])));
        const P = toNum(p, c, 'thing1'), Q = toNum(q, c, 'thing2');
        if (!given(a.round) && (idx === 0 || idx === 1)) return idx === 0 ? numericResult(P.v, P.isInt) : numericResult(Q.v, Q.isInt);
        const v = P.v + curveAt(idx, curved, k) * (Q.v - P.v);
        if (a.round?.t === 'true') return int(Math.round(v));
        return given(a.round) ? numericResult(v, false, a.round, c) : float(v);
      };
      return morphOne(x, y);
    });
  },
});

// ---------- morphological mutations (Polansky) ----------

const MUTATION_TYPES: Record<string, number> = {
  lcm: 1, contour: 1, iuim: 2, 'some-source': 2, isim: 3, 'some-target': 3, uuim: 4, 'all-source': 4, usim: 5, 'all-target': 5,
};

function mutationType(v: Value | undefined, ctx: Ctx, dflt: number): number {
  if (!given(v)) return dflt;
  if (v.t === 'sym' || v.t === 'kw') {
    const t = MUTATION_TYPES[v.name];
    if (!t) throw new AcError(`unknown mutation type ${v.name}: use 1-5, lcm, iuim, isim, uuim, usim, contour, some-source, some-target, all-source or all-target`);
    return t;
  }
  const n = Math.round(toNum(v, ctx, 'mutation-type').v);
  if (n < 1 || n > 5) throw new AcError('mutation-type should be 1-5');
  return n;
}

function numbersOf(v: Value, ctx: Ctx, what: string): number[] {
  if (v.t === 'obj' && v.kind === 'shape') return (v.data as { points: number[] }).points;
  return needSequence(v, what).map((x) => toNum(x, ctx, what).v);
}

const sgn = (x: number, override: boolean) => (x > 0 ? 1 : x < 0 ? -1 : override ? 1 : 0);

interface MutOpts { index: number; clumping: number; start: number; offset: number; override: boolean; low: number; high: number }

/** Which of the n intervals are mutated: round(index * n) of them, partly clumped from START. */
function mutatedPositions(n: number, o: MutOpts, c: Ctx): boolean[] {
  const k = Math.round(o.index * n);
  const marks = new Array(n).fill(false);
  const clumped = Math.round(o.clumping * k);
  const from = Math.round(o.start * (n - clumped));
  for (let i = 0; i < clumped; i++) marks[from + i] = true;
  const free = marks.map((m, i) => (m ? -1 : i)).filter((i) => i >= 0);
  for (let j = 0; j < k - clumped && free.length; j++) marks[free.splice(c.rng.index(free.length), 1)[0]] = true;
  return marks;
}

export function mutation(S: number[], T: number[], type: number, o: MutOpts, c: Ctx): number[] {
  if (S.length !== T.length) throw new AcError(`source and target should have the same length (${S.length} and ${T.length})`);
  const n = S.length;
  const clip = (x: number) => Math.min(o.high, Math.max(o.low, x));
  const M: number[] = [];
  if (type >= 4) {
    // Uniform mutations: every interval, including the one from 0 to the first value.
    let ps = 0, pt = 0, m = o.offset;
    for (let i = 0; i < n; i++) {
      const si = S[i] - ps, ti = T[i] - pt;
      m = type === 4 ? m + sgn(si, o.override) * (Math.abs(si) + o.index * Math.abs(Math.abs(ti) - Math.abs(si))) : m + si + o.index * (ti - si);
      M.push(clip(m));
      ps = S[i]; pt = T[i];
    }
    return M;
  }
  const marks = mutatedPositions(n - 1, o, c);
  M.push(clip(S[0] + o.offset));
  for (let i = 1; i < n; i++) {
    const si = S[i] - S[i - 1], ti = T[i] - T[i - 1];
    let step: number;
    if (!marks[i - 1]) step = si;
    else if (type === 1) step = sgn(ti, o.override) * Math.abs(si);
    else if (type === 2) step = sgn(si, o.override) * Math.abs(ti);
    else step = ti;
    M.push(clip(M[i - 1] + step));
  }
  return M;
}

function mutOpts(a: Args, c: Ctx, src: { index: Source; clumping?: Source; start?: Source; offset?: Source }): MutOpts {
  return {
    index: Math.min(1, Math.max(0, pull(src.index, c, 'index').v)),
    clumping: src.clumping ? Math.min(1, Math.max(0, pull(src.clumping, c, 'clumping').v)) : 0,
    start: src.start ? Math.min(1, Math.max(0, pull(src.start, c, 'start').v)) : 0,
    offset: src.offset ? pull(src.offset, c, 'offset').v : 0,
    override: given(a.override),
    low: given(a.low) ? toNum(a.low, c, 'low').v : 0,
    high: given(a.high) ? toNum(a.high, c, 'high').v : 127,
  };
}

function mutationGenerator(name: string, a: Args, ctx: Ctx, types: number[]) {
  const S = numbersOf(a.source!, ctx, 'source'), T = numbersOf(a.target!, ctx, 'target');
  const isInt = [a.source!, a.target!].every((v) => (sequenceOf(v) ?? []).every((x) => x.t === 'int') || (v.t === 'obj' && v.kind === 'shape'));
  const src = {
    index: toSource(a.index!),
    clumping: given(a.clumping) ? toSource(a.clumping) : undefined,
    start: given(a.start) ? toSource(a.start) : undefined,
    offset: given(a.offset) ? toSource(a.offset) : undefined,
  };
  let buf: number[] = [], k = 0;
  return closure(name, (c) => {
    if (k >= buf.length) {
      const o = mutOpts(a, c, src);
      buf = types.reduce((m, t) => mutation(m, T, t, o, c), S);
      k = 0;
    }
    return numericResult(buf[k++], isInt);
  });
}

define({
  name: 'mutate', kind: 'generator', family: 'lines', params: ['source', 'target', 'index', 'mutation-type'],
  keys: { clumping: undefined, start: undefined, offset: undefined, override: undefined, low: undefined, high: undefined },
  summary: "Polansky's morphological mutations of SOURCE towards TARGET (types 1-5), one value of the mutant at a time.",
  impl: (a, ctx) => mutationGenerator('mutate', a, ctx, [mutationType(a['mutation-type'], ctx, 1)]),
});

define({
  name: 'combine-mutation', kind: 'generator', family: 'lines', params: ['source', 'target', 'index'],
  keys: { first: undefined, second: undefined, clumping: undefined, start: undefined, offset: undefined, override: undefined, low: undefined, high: undefined },
  summary: 'Two mutations in sequence (by default type 1 then type 2, which reaches the target at index 1).',
  impl: (a, ctx) => mutationGenerator('combine-mutation', a, ctx, [mutationType(a.first, ctx, 1), mutationType(a.second, ctx, 2)]),
});

// ---------- small tools ----------

define({
  name: 'roundq', kind: 'tool', family: 'arithmetic', params: ['value', 'round'],
  summary: 'Quantizes a number (or each number of a list) to the unit ROUND; t rounds to an integer, nil leaves it.',
  impl: (a, ctx) => {
    const r = a.round!;
    const one = (v: Value): Value => {
      if (r.t === 'nil') return v;
      const x = toNum(v, ctx, 'value');
      return r.t === 'true' ? int(Math.round(x.v)) : numericResult(x.v, x.isInt, r, ctx);
    };
    const s = sequenceOf(a.value!);
    return s ? list(s.map(one)) : one(a.value!);
  },
});

define({
  name: 'average', kind: 'tool', family: 'inspection', params: ['thing'], optional: ['number'],
  summary: 'The average of a list or stockpile, or of NUMBER values (default 100) from a generator.',
  impl: (a, ctx) => {
    const t = a.thing!;
    let vals: Value[];
    if (t.t === 'closure') {
      const n = given(a.number) ? Math.round(once(a.number, ctx, 'number').v) : 100;
      vals = Array.from({ length: n }, () => t.src.next(ctx));
    } else {
      const s = sequenceOf(t);
      if (!s) throw new AcError(`average needs a list, stockpile or generator, got ${typeName(t)} ${print(t)}`);
      vals = s;
    }
    if (!vals.length) throw new AcError('nothing to average');
    return float(vals.reduce((s, v) => s + toNum(v, ctx, 'value').v, 0) / vals.length);
  },
});

void DEFAULT_STOP; void NIL;
