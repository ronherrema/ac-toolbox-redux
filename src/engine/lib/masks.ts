// Shapes, masks and tendency masks: the convert family and its relatives.

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { apply } from '../eval.js';
import { numericResult } from '../numeric.js';
import { alignMask, isMask, isShape, maskRange, resample, sampleIndex, scale, type MaskData, type ShapeData } from '../shapes.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Num, type Source } from '../source.js';
import { float, list, type ObjV, type Value, print, typeName } from '../values.js';
import { betaDraw } from './distributions.js';
import { DEFAULT_STOP, given, once, pull } from './util.js';

interface MaskOpts {
  chooser?: Source;          // percentages 0-100; default uniform
  block?: number[];          // intervals not allowed between successive values
  pc?: boolean;              // compare pitch classes
  stop?: number;
  previous?: number;
  round?: Value;
}

const nums = (vs: Value[], ctx: Ctx, what: string) => vs.map((v) => toNum(v, ctx, what).v);

function blockedInterval(x: number, prev: number | undefined, o: MaskOpts): boolean {
  if (prev === undefined || !o.block?.length) return false;
  let d = Math.abs(x - prev);
  if (o.pc) { d = d % 12; d = Math.min(d, 12 - d); }
  return o.block.some((b) => Math.abs(d - (o.pc ? b % 12 : b)) < 1e-9);
}

function result(x: number, isInt: boolean, o: MaskOpts, c: Ctx): Value {
  return numericResult(x, isInt, o.round, c);
}

/** One value from a mask at position i of n, within LOW-HIGH. */
function maskValue(m: MaskData, range: [number, number], i: number, n: number, lo: Num, hi: Num, o: MaskOpts, prev: number | undefined, c: Ctx): Value {
  const k = sampleIndex(i, n, m.top.length);
  const T = scale(m.top[k], range[0], range[1], lo.v, hi.v);
  const B = scale(m.bottom[k], range[0], range[1], lo.v, hi.v);
  const isInt = lo.isInt && hi.isInt;
  const stop = o.stop ?? DEFAULT_STOP;
  for (let t = 0; t < stop; t++) {
    const p = o.chooser ? pull(o.chooser, c, 'mask generator').v : c.rng.uniform(0, 100);
    const r = result(B + (p / 100) * (T - B), isInt, o, c);
    const x = toNum(r, c, 'value').v;
    if (!blockedInterval(x, prev, o)) return r;
  }
  throw new AcError(`no value allowed by the blocked intervals was found in ${stop} attempts — widen the range or block fewer intervals`);
}

function flatNumbers(v: Value, ctx: Ctx): number[] {
  return v.t === 'list' ? v.items.flatMap((x) => flatNumbers(x, ctx)) : [toNum(v, ctx, 'value').v];
}

/** Map one value (or chord) from [a, b] to LOW-HIGH. */
function mapOne(v: Value, a: number, b: number, lo: Num, hi: Num, o: MaskOpts, c: Ctx): Value {
  if (v.t === 'list') return list(v.items.map((x) => mapOne(x, a, b, lo, hi, o, c)));
  return result(scale(toNum(v, c, 'value').v, a, b, lo.v, hi.v), lo.isInt && hi.isInt, o, c);
}

/** The core of CONVERT: an object turned into N values between LOW and HIGH. */
export function convertObject(obj: Value, n: number, lo: Num, hi: Num, o: MaskOpts, ctx: Ctx): Value[] {
  if (n < 0) throw new AcError('n must not be negative');
  obj = resolveObject(obj, ctx);
  if (obj.t === 'obj' && obj.kind === 'shape') {
    const pts = (obj.data as ShapeData).points;
    const mn = Math.min(...pts), mx = Math.max(...pts);
    return resample(pts, n).map((p) => result(scale(p, mn, mx, lo.v, hi.v), lo.isInt && hi.isInt, o, ctx));
  }
  if (obj.t === 'obj' && obj.kind === 'mask') {
    const m = alignMask(obj.data as MaskData);
    const range = maskRange(m);
    const out: Value[] = [];
    let prev = o.previous;
    for (let i = 0; i < n; i++) {
      const v = maskValue(m, range, i, n, lo, hi, o, prev, ctx);
      prev = toNum(v, ctx, 'value').v;
      out.push(v);
    }
    return out;
  }
  let vals: Value[];
  if (obj.t === 'closure') {
    vals = Array.from({ length: n }, () => obj.src.next(ctx));
  } else {
    const seq = sequenceOf(obj);
    if (!seq) throw new AcError(`cannot convert ${typeName(obj)} ${print(obj)}: give a shape, mask, list, stockpile or generator`);
    if (seq.length === 0) throw new AcError('cannot convert an empty list');
    // Lists of chords can be shortened but not lengthened.
    vals = seq.some((x) => x.t === 'list') && n > seq.length ? seq : resample0(seq, n);
  }
  const all = vals.flatMap((v) => flatNumbers(v, ctx));
  const mn = Math.min(...all), mx = Math.max(...all);
  return vals.map((v) => mapOne(v, mn, mx, lo, hi, o, ctx));
}

/** A symbol naming an object (as produced by e.g. (make (random-choice '(mask1 mask2)))) stands for it. */
export function resolveObject(v: Value, ctx: Ctx): Value {
  if (v.t !== 'sym') return v;
  const o = ctx.env.getObject(v.name);
  if (!o) throw new AcError(`Unknown name ${v.name}: no shape, mask or stockpile has that name`);
  return o;
}

/** Resample a list of values (not numbers) by index. */
function resample0(seq: Value[], n: number): Value[] {
  return Array.from({ length: n }, (_, i) => seq[sampleIndex(i, n, seq.length)]);
}

function blockList(v: Value | undefined, ctx: Ctx): number[] | undefined {
  if (!given(v)) return undefined;
  return v.t === 'list' ? nums(v.items, ctx, 'block') : [toNum(v, ctx, 'block').v];
}

/** Read the mask options from either the optional (convert) or keyword (convert2) arguments. */
function maskOpts(a: Args, ctx: Ctx, keyStyle: boolean): MaskOpts {
  const gen = a.generator;
  return {
    chooser: given(gen) && gen.t !== 'true' ? toSource(gen) : undefined,
    block: blockList(keyStyle ? a.block : a['interval-or-list'], ctx),
    pc: given(keyStyle ? a.pc : a['pitch-class']),
    stop: given(a.stop) ? Math.round(once(a.stop, ctx, 'stop').v) : undefined,
    previous: given(a.previous) ? once(a.previous, ctx, 'previous').v : undefined,
    round: given(a.round) ? a.round : undefined,
  };
}

const CONVERT_OPTIONAL = ['generator', 'interval-or-list', 'pitch-class', 'stop', 'previous', 'round'];
const CONVERT_KEYS = { generator: undefined, block: undefined, pc: undefined, stop: undefined, previous: undefined, round: undefined };

define({
  name: 'convert', kind: 'tool', family: 'masks', params: ['object', 'n', 'low', 'high'], optional: CONVERT_OPTIONAL,
  summary: 'N values between LOW and HIGH from a shape, mask, list, stockpile or generator.',
  impl: (a, ctx) => list(convertObject(a.object!, Math.round(once(a.n!, ctx, 'n').v), once(a.low!, ctx, 'low'), once(a.high!, ctx, 'high'), maskOpts(a, ctx, false), ctx)),
});

define({
  name: 'convert2', kind: 'tool', family: 'masks', params: ['object', 'n', 'low', 'high'], keys: CONVERT_KEYS,
  summary: 'As convert, with keyword options (:round, :generator, :block, :pc, :stop, :previous).',
  impl: (a, ctx) => list(convertObject(a.object!, Math.round(once(a.n!, ctx, 'n').v), once(a.low!, ctx, 'low'), once(a.high!, ctx, 'high'), maskOpts(a, ctx, true), ctx)),
});

/** convert/time: one value per application; LOW and HIGH may vary. */
function convertTime(a: Args, ctx: Ctx, keyStyle: boolean, name: string): Value {
  const obj = a.object ?? a.shape!;
  if (obj.t === 'closure') throw new AcError(`${name} does not map generators; use convert`);
  const n = Math.max(1, Math.round(once(a.n!, ctx, 'n').v));
  const lo = toSource(a.low!), hi = toSource(a.high!);
  const o = maskOpts(a, ctx, keyStyle);
  let i = 0, prev = o.previous;
  const m = isMask(obj) ? alignMask(obj.data as MaskData) : undefined;
  const range = m ? maskRange(m) : undefined;
  const pts = isShape(obj) ? (obj.data as ShapeData).points : undefined;
  const seq = !m && !pts ? needSequence(obj, `${name} object`) : undefined;
  const seqNums = seq ? seq.flatMap((v) => flatNumbers(v, ctx)) : [];
  return closure(name, (c) => {
    const L = pull(lo, c, 'low'), H = pull(hi, c, 'high');
    const k = i % n;
    i++;
    if (m) {
      const v = maskValue(m, range!, k, n, L, H, o, prev, c);
      prev = toNum(v, c, 'value').v;
      return v;
    }
    if (pts) {
      const mn = Math.min(...pts), mx = Math.max(...pts);
      return result(scale(pts[sampleIndex(k, n, pts.length)], mn, mx, L.v, H.v), L.isInt && H.isInt, o, c);
    }
    const mn = Math.min(...seqNums), mx = Math.max(...seqNums);
    return mapOne(seq![sampleIndex(k, n, seq!.length)], mn, mx, L, H, o, c);
  });
}

define({
  name: 'convert/time', kind: 'generator', family: 'masks', params: ['object', 'n', 'low', 'high'], optional: CONVERT_OPTIONAL,
  summary: 'As convert, one value per application, with LOW and HIGH able to change over time.',
  impl: (a, ctx) => convertTime(a, ctx, false, 'convert/time'),
});

define({
  name: 'convert/time2', kind: 'generator', family: 'masks', params: ['shape', 'n', 'low', 'high'], keys: CONVERT_KEYS,
  summary: 'As convert/time, with keyword options.',
  impl: (a, ctx) => convertTime(a, ctx, true, 'convert/time2'),
});

define({
  name: 'anchor', kind: 'tool', family: 'masks', params: ['shape', 'n', 'desired-first', 'desired-last', 'lower', 'upper'], keys: { round: undefined },
  summary: 'Maps a shape to N values between LOWER and UPPER, bent so it starts and ends on the given values.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.n!, ctx, 'n').v);
    const df = once(a['desired-first']!, ctx, 'desired-first'), dl = once(a['desired-last']!, ctx, 'desired-last');
    const lo = once(a.lower!, ctx, 'lower'), hi = once(a.upper!, ctx, 'upper');
    const isInt = df.isInt && dl.isInt && lo.isInt && hi.isInt;
    const base = convertObject(a.shape!, n, { v: lo.v, isInt: false }, { v: hi.v, isInt: false }, {}, ctx).map((v) => toNum(v, ctx, 'value').v);
    if (n === 0) return list([]);
    const d0 = df.v - base[0], d1 = dl.v - base[n - 1];
    return list(base.map((v, i) => numericResult(v + d0 + (n > 1 ? ((d1 - d0) * i) / (n - 1) : 0), isInt, a.round, ctx)));
  },
});

define({
  name: '2-masks', kind: 'tool', family: 'masks',
  params: ['n', 'outer-mask', 'outer-low', 'outer-high', 'inner-mask', 'inner-low', 'inner-high'], optional: ['generator', 'stop'],
  summary: 'N values chosen in one mask but never inside a second mask.',
  impl: (a, ctx) => {
    const outer = a['outer-mask']!, inner = a['inner-mask']!;
    if (!isMask(outer) || !isMask(inner)) throw new AcError('2-masks needs two masks');
    const n = Math.round(once(a.n!, ctx, 'n').v);
    const oLo = once(a['outer-low']!, ctx, 'outer-low'), oHi = once(a['outer-high']!, ctx, 'outer-high');
    const iLo = once(a['inner-low']!, ctx, 'inner-low').v, iHi = once(a['inner-high']!, ctx, 'inner-high').v;
    const o: MaskOpts = { chooser: given(a.generator) && a.generator.t !== 'true' ? toSource(a.generator) : undefined };
    const stop = given(a.stop) ? Math.round(once(a.stop, ctx, 'stop').v) : DEFAULT_STOP;
    const om = alignMask(outer.data as MaskData), im = alignMask(inner.data as MaskData);
    const or = maskRange(om), ir = maskRange(im);
    const out: Value[] = [];
    for (let i = 0; i < n; i++) {
      const k = sampleIndex(i, n, im.top.length);
      const t = scale(im.top[k], ir[0], ir[1], iLo, iHi), b = scale(im.bottom[k], ir[0], ir[1], iLo, iHi);
      const [lo, hi] = t < b ? [t, b] : [b, t];
      let found: Value | undefined;
      for (let tries = 0; tries < stop && !found; tries++) {
        const v = maskValue(om, or, i, n, oLo, oHi, o, undefined, ctx);
        const x = toNum(v, ctx, 'value').v;
        if (x < lo || x > hi) found = v;
      }
      if (!found) throw new AcError(`2-masks: every value at position ${i + 1} fell inside the inner mask (${stop} attempts)`);
      out.push(found);
    }
    return list(out);
  },
});

define({
  name: 'masks&values', aliases: ['mv'], kind: 'generator', family: 'masks',
  params: ['top', 'bottom', 'n', 'new-top', 'new-bottom'], keys: { conversion: undefined, generator: undefined, distance: undefined, round: undefined },
  summary: 'An endless tendency mask: lines move to new top and bottom points every N values; values fall between them.',
  impl: (a, ctx) => {
    const t0 = once(a.top!, ctx, 'top'), b0 = once(a.bottom!, ctx, 'bottom');
    const nS = toSource(a.n!), ntS = toSource(a['new-top']!), nbS = toSource(a['new-bottom']!);
    const chooser = given(a.generator) ? toSource(a.generator) : undefined;
    let from = { t: t0.v, b: b0.v }, to = from, n = 0, k = 0;
    const isInt = t0.isInt && b0.isInt;
    return closure('masks&values', (c) => {
      if (k >= n) {
        from = to;
        n = Math.max(1, Math.round(pull(nS, c, 'n').v));
        to = { t: pull(ntS, c, 'new-top').v, b: pull(nbS, c, 'new-bottom').v };
        k = 0;
      }
      const f = n > 1 ? k / (n - 1) : 1;
      k++;
      const T = from.t + (to.t - from.t) * f, B = from.b + (to.b - from.b) * f;
      const p = chooser ? pull(chooser, c, 'generator').v : c.rng.uniform(0, 100);
      const x = B + (p / 100) * (T - B);
      if (given(a.conversion)) return apply(a.conversion!, [float(x)], c);
      return numericResult(x, isInt, a.round, c);
    });
  },
});

// ---------- Koenig tendency masks: (N A1 A2 Z1 Z2 [A B]) ----------

interface TMask { n: number; a1: number; a2: number; z1: number; z2: number; isInt: boolean; A?: number; B?: number }

function tmasks(rest: Value[] | undefined, ctx: Ctx, beta: boolean, name: string): TMask[] {
  if (!rest?.length) throw new AcError(`${name} needs at least one mask such as '(20 1 5 95 100)`);
  return rest.map((m, i) => {
    const s = sequenceOf(m);
    const need = beta ? 7 : 5;
    if (!s || s.length < need) throw new AcError(`mask ${i + 1} should be a list of ${need} numbers: (N A1 A2 Z1 Z2${beta ? ' A B' : ''})`);
    const v = s.map((x) => toNum(x, ctx, 'mask value'));
    return {
      n: Math.max(1, Math.round(v[0].v)), a1: v[1].v, a2: v[2].v, z1: v[3].v, z2: v[4].v,
      isInt: v.slice(1, 5).every((x) => x.isInt), A: v[5]?.v, B: v[6]?.v,
    };
  });
}

/** Walk through the masks: returns [low, high, mask] for each application. */
function tmaskWalker(ms: TMask[]) {
  let m = 0, k = 0;
  return () => {
    if (k >= ms[m].n) { m = (m + 1) % ms.length; k = 0; }
    const t = ms[m];
    const f = t.n > 1 ? k / (t.n - 1) : 0;
    k++;
    const lo = t.a1 + (t.z1 - t.a1) * f, hi = t.a2 + (t.z2 - t.a2) * f;
    return { lo: Math.min(lo, hi), hi: Math.max(lo, hi), t };
  };
}

define({
  name: 'tendency-value', kind: 'generator', family: 'masks', rest: 'masks',
  summary: "Random values inside Koenig tendency masks: each mask is (N A1 A2 Z1 Z2), boundaries moving from A to Z over N values.",
  impl: (a, ctx) => {
    const walk = tmaskWalker(tmasks(a.rest, ctx, false, 'tendency-value'));
    return closure('tendency-value', (c) => {
      const { lo, hi, t } = walk();
      return t.isInt ? numericResult(c.rng.intIn(Math.round(lo), Math.round(hi)), true) : float(c.rng.uniform(lo, hi));
    });
  },
});

define({
  name: 'tendency-choice', kind: 'generator', family: 'masks', params: ['sequence'], rest: 'masks',
  summary: 'Chooses from a sequence with a tendency mask in percent (0 = first element, 100 = last).',
  impl: (a, ctx) => {
    const items = needSequence(a.sequence!, 'tendency-choice sequence');
    const walk = tmaskWalker(tmasks(a.rest, ctx, false, 'tendency-choice'));
    return closure('tendency-choice', (c) => {
      const { lo, hi } = walk();
      const p = c.rng.uniform(lo, hi);
      return items[Math.max(0, Math.min(items.length - 1, Math.floor((p / 100) * items.length)))];
    });
  },
});

define({
  name: 'beta-tendency-value', kind: 'generator', family: 'masks', rest: 'masks',
  summary: 'Tendency masks (N A1 A2 Z1 Z2 A B) with a beta distribution between the boundaries.',
  impl: (a, ctx) => {
    const walk = tmaskWalker(tmasks(a.rest, ctx, true, 'beta-tendency-value'));
    return closure('beta-tendency-value', (c) => {
      const { lo, hi, t } = walk();
      return numericResult(lo + betaDraw(c.rng, t.A!, t.B!) * (hi - lo), t.isInt);
    });
  },
});

define({
  name: 'beta-tendency-choice', kind: 'generator', family: 'masks', params: ['sequence'], rest: 'masks',
  summary: 'Chooses from a sequence with beta-distributed tendency masks in percent.',
  impl: (a, ctx) => {
    const items = needSequence(a.sequence!, 'beta-tendency-choice sequence');
    const walk = tmaskWalker(tmasks(a.rest, ctx, true, 'beta-tendency-choice'));
    return closure('beta-tendency-choice', (c) => {
      const { lo, hi, t } = walk();
      const p = lo + betaDraw(c.rng, t.A!, t.B!) * (hi - lo);
      return items[Math.max(0, Math.min(items.length - 1, Math.floor((p / 100) * items.length)))];
    });
  },
});

// ---------- mapping values ----------

define({
  name: 'mapvalue', kind: 'tool', family: 'masks', params: ['x', 'a', 'b', 'c', 'd'], keys: { round: undefined },
  summary: 'Maps X from the range A-B to the range C-D (the type follows C and D).',
  impl: (a, ctx) => {
    const [x, A, B, C, D] = [a.x!, a.a!, a.b!, a.c!, a.d!].map((v, i) => once(v, ctx, ['x', 'a', 'b', 'c', 'd'][i]));
    return numericResult(scale(x.v, A.v, B.v, C.v, D.v), C.isInt && D.isInt, a.round, ctx);
  },
});

define({
  name: 'map/time', kind: 'generator', family: 'masks', params: ['value', 'input-low', 'input-high', 'output-low', 'output-high'],
  keys: { chord: undefined, round: undefined },
  summary: 'Maps values from one range to another, with every parameter able to change over time.',
  impl: (a) => {
    const [v, il, ih, ol, oh] = [a.value!, a['input-low']!, a['input-high']!, a['output-low']!, a['output-high']!].map(toSource);
    const perDimension = a.chord !== undefined && !given(a.chord);
    return closure('map/time', (c) => {
      const x = v.next(c);
      const [IL, IH, OL, OH] = [il.next(c), ih.next(c), ol.next(c), oh.next(c)];
      const at = (p: Value, i: number) => (perDimension && p.t === 'list' ? p.items[i % p.items.length] : p);
      const one = (y: Value, i: number): Value => {
        if (y.t === 'list') return list(y.items.map((z, j) => one(z, j)));
        const lo = toNum(at(OL, i), c, 'output-low'), hi = toNum(at(OH, i), c, 'output-high');
        return numericResult(scale(toNum(y, c, 'value').v, toNum(at(IL, i), c, 'input-low').v, toNum(at(IH, i), c, 'input-high').v, lo.v, hi.v), lo.isInt && hi.isInt, a.round, c);
      };
      return one(x, 0);
    });
  },
});
