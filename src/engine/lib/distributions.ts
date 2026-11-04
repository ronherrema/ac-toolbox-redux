// Random distributions: the -value generators produce numbers, the -choice
// generators use the same distribution to pick an index into a sequence.
// Algorithms follow Dodge & Jerse (1997) and Lorrain's stochastic catalogue.

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { apply, defineSpecial, evaluate } from '../eval.js';
import { numericResult } from '../numeric.js';
import type { Rng } from '../rng.js';
import { isShape } from '../shapes.js';
import { closure, needSequence, toNum, toSource, type Num, type Source } from '../source.js';
import { float, int, type Value } from '../values.js';
import { given, once, pull } from './util.js';

const MAX_TRIES = 10000;

/** Draw until the value is accepted. */
function until(draw: () => number, ok: (x: number) => boolean, what: string): number {
  for (let i = 0; i < MAX_TRIES; i++) {
    const x = draw();
    if (ok(x)) return x;
  }
  throw new AcError(`${what}: could not find a value inside the limits in ${MAX_TRIES} attempts`);
}

const u = (r: Rng) => { let x = r.float(); while (x === 0) x = r.float(); return x; }; // (0, 1)

/** Jöhnk's method for the beta distribution (a, b > 0). */
export function betaDraw(r: Rng, a: number, b: number): number {
  a = Math.max(a, 0.0001); b = Math.max(b, 0.0001);
  for (let i = 0; i < MAX_TRIES; i++) {
    const y1 = Math.pow(u(r), 1 / a), y2 = Math.pow(u(r), 1 / b);
    const s = y1 + y2;
    if (s <= 1 && s > 0) return y1 / s;
  }
  return 0.5;
}
const gaussDraw = (r: Rng) => Math.sqrt(-2 * Math.log(u(r))) * Math.cos(2 * Math.PI * r.float());
const cauchyDraw = (r: Rng) => Math.tan(Math.PI * (u(r) - 0.5));

/** Result typing shared by the -value generators: integer bounds give integers. */
const out = (x: number, isInt: boolean, round: Value | undefined, c: Ctx) => numericResult(x, isInt, round, c);

/** A sequence argument and a chooser of an index from a [0, 1) draw. */
function choiceGen(name: string, seqV: Value, pickIndex: (c: Ctx, n: number) => number): Value {
  const items = needSequence(seqV, `${name} sequence`);
  return closure(name, (c) => {
    const i = pickIndex(c, items.length);
    return items[Math.max(0, Math.min(items.length - 1, i))];
  });
}

const src = (v: Value | undefined, dflt?: Value): Source | undefined => (given(v) ? toSource(v) : dflt ? toSource(dflt) : undefined);
const opt = (s: Source | undefined, c: Ctx, what: string): Num | undefined => (s ? pull(s, c, what) : undefined);

// ---------- uniform ----------

define({
  name: 'alea', kind: 'tool', family: 'random', params: ['low', 'high'],
  summary: 'A uniform random number between LOW and HIGH, returned at once (not a generator).',
  impl: (a, ctx) => {
    const l = once(a.low!, ctx, 'low'), h = once(a.high!, ctx, 'high');
    const isInt = l.isInt && h.isInt;
    return isInt ? int(ctx.rng.intIn(l.v, h.v)) : float(ctx.rng.uniform(Math.min(l.v, h.v), Math.max(l.v, h.v)));
  },
});

// ---------- beta ----------

define({
  name: 'beta', kind: 'tool', family: 'random', params: ['a', 'b'],
  summary: 'One beta-distributed value between 0 and 1 (small A favours 0, small B favours 1).',
  impl: (a, ctx) => float(betaDraw(ctx.rng, once(a.a!, ctx, 'a').v, once(a.b!, ctx, 'b').v)),
});

define({
  name: 'beta-value', aliases: ['bv'], kind: 'generator', family: 'random',
  params: ['low', 'high', 'a', 'b'], keys: { round: undefined },
  summary: 'Beta distribution between LOW and HIGH; small A and B cluster values at the edges.',
  impl: (a) => {
    const [lo, hi, A, B] = [toSource(a.low!), toSource(a.high!), toSource(a.a!), toSource(a.b!)];
    return closure('beta-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const x = l.v + betaDraw(c.rng, pull(A, c, 'a').v, pull(B, c, 'b').v) * (h.v - l.v);
      return out(x, l.isInt && h.isInt, a.round, c);
    });
  },
});

define({
  name: 'beta-choice', kind: 'generator', family: 'random', params: ['sequence', 'a', 'b'],
  summary: 'Chooses from a sequence with a beta distribution (favours its two ends).',
  impl: (a) => {
    const A = toSource(a.a!), B = toSource(a.b!);
    return choiceGen('beta-choice', a.sequence!, (c, n) => Math.floor(betaDraw(c.rng, pull(A, c, 'a').v, pull(B, c, 'b').v) * n));
  },
});

// ---------- linear and triangular ----------

define({
  name: 'linear-value', aliases: ['lv'], kind: 'generator', family: 'random',
  params: ['low', 'high'], optional: ['direction', 'round'],
  summary: 'Linear distribution: the lower of two random numbers (the higher with DIRECTION 1).',
  impl: (a) => {
    const lo = toSource(a.low!), hi = toSource(a.high!), dir = src(a.direction);
    return closure('linear-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const d = opt(dir, c, 'direction')?.v ?? 0;
      const r1 = c.rng.float(), r2 = c.rng.float();
      const y = d === 1 ? Math.max(r1, r2) : Math.min(r1, r2);
      const isInt = l.isInt && h.isInt;
      return out(isInt ? Math.min(h.v, Math.floor(l.v + y * (h.v - l.v + 1))) : l.v + y * (h.v - l.v), isInt, a.round, c);
    });
  },
});

define({
  name: 'linear-choice', kind: 'generator', family: 'random', params: ['stockpile'], optional: ['direction'],
  summary: 'Chooses from a sequence, favouring the start (or the end with DIRECTION 1).',
  impl: (a) => {
    const dir = src(a.direction);
    return choiceGen('linear-choice', a.stockpile!, (c, n) => {
      const d = opt(dir, c, 'direction')?.v ?? 0;
      const r1 = c.rng.float(), r2 = c.rng.float();
      return Math.floor((d === 1 ? Math.max(r1, r2) : Math.min(r1, r2)) * n);
    });
  },
});

define({
  name: 'triangle-value', aliases: ['trv'], kind: 'generator', family: 'random',
  params: ['low', 'high'], keys: { round: undefined },
  summary: 'Triangular distribution: values most likely in the middle of LOW and HIGH.',
  impl: (a) => {
    const lo = toSource(a.low!), hi = toSource(a.high!);
    return closure('triangle-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const isInt = l.isInt && h.isInt;
      const y = (c.rng.float() + c.rng.float()) / 2;
      const x = isInt ? Math.min(h.v, Math.floor(l.v + y * (h.v - l.v + 1))) : l.v + y * (h.v - l.v);
      return out(x, isInt, a.round, c);
    });
  },
});

define({
  name: 'triangle-choice', kind: 'generator', family: 'random', params: ['stockpile'],
  summary: 'Chooses from a sequence, favouring the middle.',
  impl: (a) => choiceGen('triangle-choice', a.stockpile!, (c, n) => Math.floor(((c.rng.float() + c.rng.float()) / 2) * n)),
});

// ---------- exponential family ----------

define({
  name: 'exponential-value', aliases: ['ev'], kind: 'generator', family: 'random',
  params: ['threshold', 'gamma'], optional: ['upper-boundary', 'round'],
  summary: 'Exponential distribution from THRESHOLD upwards; larger GAMMA keeps values nearer the threshold (mean 1/gamma).',
  impl: (a) => {
    const th = toSource(a.threshold!), g = toSource(a.gamma!), up = src(a['upper-boundary']);
    return closure('exponential-value', (c) => {
      const t = pull(th, c, 'threshold'), gm = pull(g, c, 'gamma').v;
      if (!(gm > 0)) throw new AcError('gamma must be greater than 0');
      const ub = opt(up, c, 'upper-boundary')?.v;
      const x = until(() => t.v - Math.log(u(c.rng)) / gm, (x) => ub === undefined || x <= ub, 'exponential-value');
      return out(t.isInt ? Math.floor(x) : x, t.isInt, a.round, c);
    });
  },
});

define({
  name: 'exponential-choice', kind: 'generator', family: 'random', params: ['sequence', 'gamma'],
  summary: 'Chooses from a sequence with an exponential distribution of the index; larger GAMMA favours the first elements.',
  impl: (a) => {
    const g = toSource(a.gamma!);
    return choiceGen('exponential-choice', a.sequence!, (c, n) => {
      const gm = pull(g, c, 'gamma').v;
      if (!(gm > 0)) throw new AcError('gamma must be greater than 0');
      return Math.floor(until(() => -Math.log(u(c.rng)) / gm, (x) => x < n, 'exponential-choice'));
    });
  },
});

const expcurve = (r: Rng, curve: number) => Math.pow(r.float(), Math.abs(curve) || 1);

define({
  name: 'expcurve-value', aliases: ['xcv'], kind: 'generator', family: 'random',
  params: ['low', 'high'], keys: { curve: int(2), round: undefined },
  summary: 'Exponentially distributed between LOW and HIGH; CURVE > 1 favours low values, 0-1 high values.',
  impl: (a) => {
    const lo = toSource(a.low!), hi = toSource(a.high!), cv = toSource(a.curve!);
    return closure('expcurve-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const isInt = l.isInt && h.isInt;
      const y = expcurve(c.rng, pull(cv, c, 'curve').v);
      const x = isInt ? Math.min(h.v, Math.floor(l.v + y * (h.v - l.v + 1))) : l.v + y * (h.v - l.v);
      return out(x, isInt, a.round, c);
    });
  },
});

define({
  name: 'expcurve-choice', kind: 'generator', family: 'random', params: ['stockpile'], keys: { curve: int(2) },
  summary: 'Chooses from a sequence with the expcurve distribution.',
  impl: (a) => {
    const cv = toSource(a.curve!);
    return choiceGen('expcurve-choice', a.stockpile!, (c, n) => Math.floor(expcurve(c.rng, pull(cv, c, 'curve').v) * n));
  },
});

/** (ratio^u - 1) / (ratio - 1): concentrated near 0 for large ratios. */
const exprand = (r: Rng, ratio: number) => (ratio === 1 ? r.float() : (Math.pow(ratio, r.float()) - 1) / (ratio - 1));

define({
  name: 'exprand-value', aliases: ['xrv'], kind: 'generator', family: 'random',
  params: ['low', 'high'], keys: { ratio: int(100), round: undefined },
  summary: 'Exponential-like values between LOW and HIGH favouring LOW; smaller RATIO spreads them more.',
  impl: (a) => {
    const lo = toSource(a.low!), hi = toSource(a.high!), ra = toSource(a.ratio!);
    return closure('exprand-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const isInt = l.isInt && h.isInt;
      const y = exprand(c.rng, Math.max(1e-9, pull(ra, c, 'ratio').v));
      const x = isInt ? Math.min(h.v, Math.floor(l.v + y * (h.v - l.v + 1))) : l.v + y * (h.v - l.v);
      return out(x, isInt, a.round, c);
    });
  },
});

define({
  name: 'exprand-choice', kind: 'generator', family: 'random', params: ['stockpile'], keys: { ratio: int(100) },
  summary: 'Chooses from a sequence favouring low indices; smaller RATIO spreads the choice.',
  impl: (a) => {
    const ra = toSource(a.ratio!);
    return choiceGen('exprand-choice', a.stockpile!, (c, n) => Math.floor(exprand(c.rng, Math.max(1e-9, pull(ra, c, 'ratio').v)) * n));
  },
});

// ---------- gaussian, cauchy, weibull ----------

define({
  name: 'gaussian-value', kind: 'generator', family: 'random',
  params: ['standard-deviation', 'mean', 'lower-boundary', 'upper-boundary'], keys: { conversion: undefined, round: undefined },
  summary: 'Gaussian distribution around MEAN; values outside the boundaries are discarded.',
  impl: (a) => {
    const sd = toSource(a['standard-deviation']!), mn = toSource(a.mean!), lo = toSource(a['lower-boundary']!), hi = toSource(a['upper-boundary']!);
    return closure('gaussian-value', (c) => {
      const s = pull(sd, c, 'standard-deviation').v, m = pull(mn, c, 'mean').v;
      const l = pull(lo, c, 'lower-boundary'), h = pull(hi, c, 'upper-boundary');
      const isInt = l.isInt && h.isInt;
      const x = until(() => m + s * gaussDraw(c.rng), (x) => x >= l.v && x <= h.v && (!isInt || Math.round(x) <= h.v), 'gaussian-value');
      if (given(a.round)) return out(x, isInt, a.round, c);
      if (given(a.conversion)) return apply(a.conversion!, [float(x)], c);
      return out(x, isInt, undefined, c);
    });
  },
});

define({
  name: 'gaussian-choice', kind: 'generator', family: 'random', params: ['sequence', 'standard-deviation', 'mean'],
  summary: 'Chooses from a sequence with a Gaussian distribution of the (1-based) index around MEAN.',
  impl: (a) => {
    const sd = toSource(a['standard-deviation']!), mn = toSource(a.mean!);
    return choiceGen('gaussian-choice', a.sequence!, (c, n) => {
      const s = pull(sd, c, 'standard-deviation').v, m = pull(mn, c, 'mean').v;
      return Math.round(until(() => m + s * gaussDraw(c.rng), (x) => Math.round(x) >= 1 && Math.round(x) <= n, 'gaussian-choice')) - 1;
    });
  },
});

define({
  name: 'cauchy-value', kind: 'generator', family: 'random',
  params: ['threshold', 'alpha'], optional: ['lower', 'upper', 'round'],
  summary: 'Cauchy distribution around THRESHOLD; half the values lie within ±ALPHA. Optional limits discard outliers.',
  impl: (a) => {
    const th = toSource(a.threshold!), al = toSource(a.alpha!), lo = src(a.lower), hi = src(a.upper);
    return closure('cauchy-value', (c) => {
      const t = pull(th, c, 'threshold'), alpha = pull(al, c, 'alpha').v;
      const l = opt(lo, c, 'lower')?.v, h = opt(hi, c, 'upper')?.v;
      const x = until(() => t.v + alpha * cauchyDraw(c.rng), (x) => (l === undefined || x >= l) && (h === undefined || x <= h), 'cauchy-value');
      return out(t.isInt ? Math.trunc(x) : x, t.isInt, a.round, c);
    });
  },
});

define({
  name: 'cauchy-choice', kind: 'generator', family: 'random', params: ['stockpile', 'alpha'],
  summary: 'Chooses from a sequence with a Cauchy distribution around its middle element.',
  impl: (a) => {
    const al = toSource(a.alpha!);
    return choiceGen('cauchy-choice', a.stockpile!, (c, n) => {
      const mid = (n - 1) / 2, alpha = pull(al, c, 'alpha').v;
      return Math.round(until(() => mid + alpha * cauchyDraw(c.rng), (x) => Math.round(x) >= 0 && Math.round(x) < n, 'cauchy-choice'));
    });
  },
});

const weibullDraw = (r: Rng, s: number, t: number) => s * Math.pow(-Math.log(u(r)), 1 / t);

define({
  name: 'weibull-value', kind: 'generator', family: 'random',
  params: ['threshold', 's-parameter', 't-parameter'], optional: ['upper-boundary', 'round'],
  summary: 'Weibull distribution from THRESHOLD; T = 1 is exponential, T = 3.2 nearly Gaussian; S scales the spread.',
  impl: (a) => {
    const th = toSource(a.threshold!), sp = toSource(a['s-parameter']!), tp = toSource(a['t-parameter']!), up = src(a['upper-boundary']);
    return closure('weibull-value', (c) => {
      const t = pull(th, c, 'threshold'), s = pull(sp, c, 's-parameter').v, tt = pull(tp, c, 't-parameter').v;
      if (!(tt > 0)) throw new AcError('t-parameter must be greater than 0');
      const ub = opt(up, c, 'upper-boundary')?.v;
      const x = until(() => t.v + weibullDraw(c.rng, s, tt), (x) => ub === undefined || x <= ub, 'weibull-value');
      return out(t.isInt ? Math.floor(x) : x, t.isInt, a.round, c);
    });
  },
});

define({
  name: 'weibull-choice', kind: 'generator', family: 'random', params: ['sequence', 's-parameter', 't-parameter'],
  summary: 'Chooses from a sequence with a Weibull distribution of the index.',
  impl: (a) => {
    const sp = toSource(a['s-parameter']!), tp = toSource(a['t-parameter']!);
    return choiceGen('weibull-choice', a.sequence!, (c, n) => {
      const s = pull(sp, c, 's-parameter').v, tt = pull(tp, c, 't-parameter').v;
      return Math.floor(until(() => weibullDraw(c.rng, s, tt), (x) => x < n, 'weibull-choice'));
    });
  },
});

// ---------- weights ----------

function weighted(r: Rng, weights: number[]): number {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (!(total > 0)) throw new AcError('at least one weight must be greater than 0');
  let x = r.float() * total;
  for (let i = 0; i < weights.length; i++) { x -= Math.max(0, weights[i]); if (x < 0) return i; }
  return weights.length - 1;
}

define({
  name: 'ratio-choice', kind: 'generator', family: 'random', params: ['value-sequence', 'factor-sequence'],
  summary: 'Chooses values in proportion to integer weights.',
  impl: (a, ctx) => {
    const vals = needSequence(a['value-sequence']!, 'value-sequence');
    const ws = needSequence(a['factor-sequence']!, 'factor-sequence').map((w) => toNum(w, ctx, 'weight').v);
    if (ws.length !== vals.length) throw new AcError(`ratio-choice needs one weight per value (${vals.length} values, ${ws.length} weights)`);
    return closure('ratio-choice', (c) => vals[weighted(c.rng, ws)]);
  },
});

define({
  name: 'ratio-value', kind: 'generator', family: 'random', params: ['a', 'z', 'factor-sequence'],
  summary: 'An integer between A and Z chosen in proportion to one weight per value.',
  impl: (a, ctx) => {
    const lo = Math.round(once(a.a!, ctx, 'a').v), hi = Math.round(once(a.z!, ctx, 'z').v);
    const ws = needSequence(a['factor-sequence']!, 'factor-sequence').map((w) => toNum(w, ctx, 'weight').v);
    if (ws.length !== hi - lo + 1) throw new AcError(`ratio-value needs ${hi - lo + 1} weights (one for each value from ${lo} to ${hi}), got ${ws.length}`);
    return closure('ratio-value', (c) => int(lo + weighted(c.rng, ws)));
  },
});

define({
  name: 'changing-weights', kind: 'generator', family: 'random', params: ['number'], rest: 'value-weight-pairs',
  summary: 'Weighted choice whose weights (and values) change every NUMBER choices.',
  impl: (a) => {
    const r = a.rest ?? [];
    if (r.length === 0 || r.length % 2) throw new AcError('changing-weights needs value/weight pairs after the number');
    const num = toSource(a.number!);
    const pairs: { v: Source; w: Source }[] = [];
    for (let i = 0; i < r.length; i += 2) pairs.push({ v: toSource(r[i]), w: toSource(r[i + 1]) });
    let left = 0, vals: Value[] = [], ws: number[] = [];
    return closure('changing-weights', (c) => {
      if (left <= 0) {
        left = Math.max(1, Math.round(pull(num, c, 'number').v));
        vals = pairs.map((p) => p.v.next(c));
        ws = pairs.map((p) => pull(p.w, c, 'weight').v);
      }
      left--;
      return vals[weighted(c.rng, ws)];
    });
  },
});

// ---------- custom density ----------

function densityTable(shapeV: Value, ctx: Ctx): number[] {
  if (isShape(shapeV)) return (shapeV.data as { points: number[] }).points;
  return needSequence(shapeV, 'shape').map((x) => toNum(x, ctx, 'shape value').v);
}

/** Sample a position in [0, 1) whose density follows the given curve (inverse CDF). */
function customDensity(r: Rng, pdf: number[]): number {
  const w = pdf.map((x) => Math.max(0, x));
  const i = weighted(r, w);
  return (i + r.float()) / w.length;
}

define({
  name: 'custom-density-value', kind: 'generator', family: 'random', params: ['shape', 'low-value', 'high-value'], keys: { round: undefined },
  summary: 'Random values between LOW and HIGH whose distribution follows a shape or list you draw.',
  impl: (a, ctx) => {
    const pdf = densityTable(a.shape!, ctx);
    const l = once(a['low-value']!, ctx, 'low-value'), h = once(a['high-value']!, ctx, 'high-value');
    const isInt = l.isInt && h.isInt;
    return closure('custom-density-value', (c) => {
      const y = customDensity(c.rng, pdf);
      const x = isInt ? Math.min(h.v, Math.floor(l.v + y * (h.v - l.v + 1))) : l.v + y * (h.v - l.v);
      return out(x, isInt, a.round, c);
    });
  },
});

define({
  name: 'custom-density-choice', kind: 'generator', family: 'random', params: ['shape', 'stockpile'],
  summary: 'Chooses from a sequence with a distribution that follows a shape or list.',
  impl: (a, ctx) => {
    const pdf = densityTable(a.shape!, ctx);
    return choiceGen('custom-density-choice', a.stockpile!, (c, n) => Math.floor(customDensity(c.rng, pdf) * n));
  },
});

// ---------- Lehmer ----------

function lehmer(a: Args, ctx: Ctx) {
  const A = src(a.a, float(Math.PI))!, B = src(a.b, float(0.25))!, M = src(a.m, float(1))!;
  let x = given(a.seed) ? once(a.seed, ctx, 'seed').v : 1;
  return (c: Ctx) => {
    const m = pull(M, c, 'm').v;
    if (!(m > 0)) throw new AcError('m must be greater than 0');
    x = (((pull(A, c, 'a').v * x + pull(B, c, 'b').v) % m) + m) % m;
    return x / m;
  };
}

define({
  name: 'lehmer-value', kind: 'generator', family: 'random', params: ['low', 'high'],
  keys: { a: undefined, b: undefined, m: undefined, seed: undefined, round: undefined },
  summary: 'Deterministic pattern from x = (a·x + b) mod m, mapped to LOW-HIGH; the same seed gives the same series.',
  impl: (a, ctx) => {
    const next = lehmer(a, ctx);
    const lo = toSource(a.low!), hi = toSource(a.high!);
    return closure('lehmer-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const isInt = l.isInt && h.isInt;
      const y = next(c);
      const x = isInt ? Math.min(h.v, Math.floor(l.v + y * (h.v - l.v + 1))) : l.v + y * (h.v - l.v);
      return out(x, isInt, a.round, c);
    });
  },
});

define({
  name: 'lehmer-choice', kind: 'generator', family: 'random', params: ['stockpile'],
  keys: { a: undefined, b: undefined, m: undefined, seed: undefined },
  summary: 'Chooses from a sequence with the Lehmer pattern generator.',
  impl: (a, ctx) => {
    const next = lehmer(a, ctx);
    return choiceGen('lehmer-choice', a.stockpile!, (c, n) => Math.floor(next(c) * n));
  },
});

// ---------- 1/f and fractional noise ----------

/** Voss's 1/f algorithm: the average of k dice, die i re-rolled every 2^i steps. */
function vossSource(n: number) {
  const k = Math.max(2, Math.ceil(Math.log2(Math.max(2, n))));
  let dice: number[] | undefined, step = 0;
  return (r: Rng) => {
    if (!dice) dice = Array.from({ length: k }, () => r.float());
    else {
      step++;
      for (let i = 0; i < k; i++) if (step % (1 << i) === 0) dice[i] = r.float();
    }
    return dice.reduce((s, d) => s + d, 0) / k;
  };
}

function scaled(y: number, scale: number) {
  return Math.max(0, Math.min(1, 0.5 + (y - 0.5) * scale));
}

define({
  name: '1/f-value', kind: 'generator', family: 'random', params: ['n', 'a', 'z'], keys: { round: undefined, scale: int(1) },
  summary: '1/f (pink) noise between A and Z (rarely reaching them); N is the expected number of values; SCALE widens the spread.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.n!, ctx, 'n').v);
    const draw = vossSource(n);
    const lo = toSource(a.a!), hi = toSource(a.z!), sc = toSource(a.scale!);
    return closure('1/f-value', (c) => {
      const l = pull(lo, c, 'a'), h = pull(hi, c, 'z');
      const y = scaled(draw(c.rng), pull(sc, c, 'scale').v);
      return out(l.v + y * (h.v - l.v), l.isInt && h.isInt, a.round, c);
    });
  },
});

define({
  name: '1/f-choice', kind: 'generator', family: 'random', params: ['n', 'sequence'],
  summary: 'Chooses from a sequence with 1/f (pink) noise.',
  impl: (a, ctx) => {
    const draw = vossSource(Math.round(once(a.n!, ctx, 'n').v));
    return choiceGen('1/f-choice', a.sequence!, (c, n) => Math.floor(draw(c.rng) * n));
  },
});

/** In-place radix-2 FFT. */
function fft(re: number[], im: number[], inverse: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const ar = re[i + k + len / 2], ai = im[i + k + len / 2];
        const xr = ar * wr - ai * wi, xi = ar * wi + ai * wr;
        re[i + k + len / 2] = re[i + k] - xr; im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr; im[i + k] += xi;
      }
    }
  }
}

/**
 * A block of fractional noise with spectrum 1/f^(-type): 0 white, -1 pink,
 * -2 brown, below -2 "black". Values are in (0, 1), centred on 0.5.
 */
export function noiseBlock(r: Rng, n: number, type: number): number[] {
  let size = 2;
  while (size < n) size <<= 1;
  const re = new Array(size).fill(0), im = new Array(size).fill(0);
  const exponent = -type / 2;
  for (let k = 1; k < size / 2; k++) {
    const amp = Math.pow(k, -exponent) * gaussDraw(r);
    const ph = 2 * Math.PI * r.float();
    re[k] = amp * Math.cos(ph); im[k] = amp * Math.sin(ph);
    re[size - k] = re[k]; im[size - k] = -im[k];
  }
  fft(re, im, true);
  const xs = re.slice(0, n);
  const mean = xs.reduce((s, x) => s + x, 0) / n;
  const dev = Math.max(...xs.map((x) => Math.abs(x - mean))) * 1.05 || 1;
  return xs.map((x) => 0.5 + (x - mean) / (2 * dev));
}

function noiseSource(n: number, typeSrc: Source) {
  let block: number[] = [], i = 0;
  return (c: Ctx) => {
    if (i >= block.length) { block = noiseBlock(c.rng, Math.max(2, n), pull(typeSrc, c, 'type').v); i = 0; }
    return block[i++];
  };
}

define({
  name: 'noise-value', kind: 'generator', family: 'random', params: ['n', 'a', 'z', 'type'], keys: { round: undefined, scale: int(1) },
  summary: 'Fractional noise between A and Z: TYPE 0 white, -1 pink, -2 brown, below -2 black; N values per block.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.n!, ctx, 'n').v);
    const draw = noiseSource(n, toSource(a.type!));
    const lo = toSource(a.a!), hi = toSource(a.z!), sc = toSource(a.scale!);
    return closure('noise-value', (c) => {
      const y = draw(c);
      const l = pull(lo, c, 'a'), h = pull(hi, c, 'z');
      return out(l.v + scaled(y, pull(sc, c, 'scale').v) * (h.v - l.v), l.isInt && h.isInt, a.round, c);
    });
  },
});

define({
  name: 'noise-choice', kind: 'generator', family: 'random', params: ['n', 'sequence', 'type'],
  summary: 'Chooses from a sequence with fractional noise (white, pink, brown, black).',
  impl: (a, ctx) => {
    const draw = noiseSource(Math.round(once(a.n!, ctx, 'n').v), toSource(a.type!));
    return choiceGen('noise-choice', a.sequence!, (c, n) => Math.floor(draw(c) * n));
  },
});

// ---------- averaging and re-evaluation ----------

define({
  name: 'generate-average', kind: 'generator', family: 'arithmetic', params: ['generator'], keys: { number: int(5), round: undefined },
  summary: 'Averages the next NUMBER values of a generator (2 gives a triangle distribution, 3+ approaches Gaussian).',
  impl: (a) => {
    const g = toSource(a.generator!), num = toSource(a.number!);
    return closure('generate-average', (c) => {
      const k = Math.max(1, Math.round(pull(num, c, 'number').v));
      let s = 0, isInt = true;
      for (let i = 0; i < k; i++) { const x = pull(g, c, 'value'); s += x.v; isInt = isInt && x.isInt; }
      return given(a.round) ? out(s / k, false, a.round, c) : float(s / k);
    });
  },
});

// (generate expression): a generator that evaluates EXPRESSION afresh each time.
defineSpecial('generate', (form, ctx, scope) => {
  const expr = form.items[1];
  if (!expr) throw new AcError('generate needs an expression');
  void ctx;
  return closure('generate', (c) => {
    const v = evaluate(expr, c, scope);
    return v.t === 'closure' ? v.src.next(c) : v;
  });
});
