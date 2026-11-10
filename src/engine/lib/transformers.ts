// Transformers: closures for the Transform method (and show-transformation,
// transform-stockpile, transform/time). Arguments that are generators, lists or
// stockpiles give a new value each time a value is transformed ("may vary over time").

import type { Ctx } from '../context.js';
import { define, lookupFn, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { apply, callDef, defineSpecial, evaluate } from '../eval.js';
import { numericResult } from '../numeric.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Num, type Source } from '../source.js';
import {
  applyValue, getParam, interOnsets, normParam, numValue, passes, toTransformer, transformer, transformParam,
  type Param, type Pos, type Sec, type Transformer,
} from '../transform.js';
import { type Value, NIL, equal, float, int, list, print, truthy } from '../values.js';
import { convertObject, resolveObject } from './masks.js';
import { given, pull } from './util.js';

const num = (x: Value, what = 'value'): Num => {
  if (x.t === 'int') return { v: x.v, isInt: true };
  if (x.t === 'float') return { v: x.v, isInt: false };
  throw new AcError(`a ${what} to transform should be a number, got ${print(x)}`);
};

/** A numeric transformer: F gets the value and returns a number and its integer-ness. */
function numeric(name: string, f: (x: Num, pos: Pos, c: Ctx) => { v: number; isInt: boolean } | Value, round?: Value): Transformer {
  return {
    name,
    value: (x, pos, c) => {
      const r = f(num(x), pos, c);
      if ('t' in r) return r;
      return round && given(round) ? numericResult(r.v, r.isInt, round, c) : numericResult(r.v, r.isInt);
    },
  };
}

const src = (v: Value | undefined) => (given(v) ? toSource(v) : undefined);

// ---------- arithmetic ----------

define({
  name: 'transpose', kind: 'transformer', family: 'transformers', params: ['interval'],
  summary: 'Adds INTERVAL (which may change over time) to the value.',
  impl: (a) => { const s = toSource(a.interval!); return transformer(numeric('transpose', (x, _p, c) => { const d = pull(s, c, 'interval'); return { v: x.v + d.v, isInt: x.isInt && d.isInt }; })); },
});

define({
  name: 'stretch', kind: 'transformer', family: 'transformers', params: ['factor'], keys: { round: undefined },
  summary: 'Multiplies the value by FACTOR (which may change over time). With tempo, 2 is half speed.',
  impl: (a) => { const s = toSource(a.factor!); return transformer(numeric('stretch', (x, _p, c) => { const f = pull(s, c, 'factor'); return { v: x.v * f.v, isInt: x.isInt && f.isInt }; }, a.round)); },
});

define({
  name: 'clip', kind: 'transformer', family: 'transformers', optional: ['low', 'high'],
  summary: 'Values below LOW become LOW, above HIGH become HIGH (either may be nil).',
  impl: (a) => {
    const lo = src(a.low), hi = src(a.high);
    return transformer(numeric('clip', (x, _p, c) => {
      if (lo) { const l = pull(lo, c, 'low'); if (x.v < l.v) return l; }
      if (hi) { const h = pull(hi, c, 'high'); if (x.v > h.v) return h; }
      return x;
    }));
  },
});

define({
  name: 'compress', kind: 'transformer', family: 'transformers', params: ['factor', 'middle-line'],
  summary: 'Pulls the value towards MIDDLE-LINE by FACTOR percent (100 = onto the line).',
  impl: (a) => {
    const f = toSource(a.factor!), m = toSource(a['middle-line']!);
    return transformer(numeric('compress', (x, _p, c) => { const F = pull(f, c, 'factor').v, M = pull(m, c, 'middle-line'); return { v: M.v + (x.v - M.v) * (1 - F / 100), isInt: x.isInt && M.isInt }; }));
  },
});

define({
  name: 'expand', kind: 'transformer', family: 'transformers', params: ['factor', 'middle-line'],
  summary: 'Pushes the value away from MIDDLE-LINE: FACTOR percent of its distance (100 = unchanged, 200 = twice as far).',
  impl: (a) => {
    const f = toSource(a.factor!), m = toSource(a['middle-line']!);
    return transformer(numeric('expand', (x, _p, c) => { const F = pull(f, c, 'factor').v, M = pull(m, c, 'middle-line'); return { v: M.v + (x.v - M.v) * (F / 100), isInt: x.isInt && M.isInt }; }));
  },
});

define({
  name: 'mirror', kind: 'transformer', family: 'transformers', params: ['center'],
  summary: 'Mirrors the value around CENTER: with 60, 55 becomes 65.',
  impl: (a) => { const s = toSource(a.center!); return transformer(numeric('mirror', (x, _p, c) => { const m = pull(s, c, 'center'); return { v: 2 * m.v - x.v, isInt: x.isInt && m.isInt }; })); },
});

define({
  name: 'quantize', kind: 'transformer', family: 'transformers', params: ['unit'], optional: ['transformer'],
  summary: 'Rounds the value (or the result of TRANSFORMER) to the nearest multiple of UNIT.',
  impl: (a) => {
    const u = toSource(a.unit!);
    const inner = given(a.transformer) ? toTransformer(a.transformer) : undefined;
    return transformer({
      name: 'quantize',
      value: (x, pos, c) => {
        const y = num(inner ? applyValue(inner, x, pos, c) : x);
        const U = pull(u, c, 'unit');
        if (U.v === 0) return numericResult(y.v, y.isInt);
        return numericResult(Math.round(y.v / U.v) * U.v, y.isInt && U.isInt);
      },
    });
  },
});

define({
  name: 'random-deviation', kind: 'transformer', family: 'transformers', params: ['percentage'], keys: { round: undefined },
  summary: 'A random deviation of up to PERCENTAGE/2 percent either way.',
  impl: (a) => {
    const p = toSource(a.percentage!);
    return transformer(numeric('random-deviation', (x, _p, c) => {
      const P = pull(p, c, 'percentage').v / 200;
      return { v: x.v * (1 + c.rng.uniform(-P, P)), isInt: false };
    }, a.round));
  },
});

define({
  name: 'force-int', kind: 'transformer', family: 'transformers', optional: ['transformer'],
  summary: 'Rounds the value (or the result of TRANSFORMER) to an integer.',
  impl: (a) => {
    const inner = given(a.transformer) ? toTransformer(a.transformer) : undefined;
    return transformer({ name: 'force-int', value: (x, pos, c) => int(Math.round(num(inner ? applyValue(inner, x, pos, c) : x).v)) });
  },
});

define({
  name: 'force-mod', kind: 'transformer', family: 'transformers', params: ['mod'], optional: ['transformer'],
  summary: 'The value (or the result of TRANSFORMER) modulo MOD, e.g. 12 for pitch classes.',
  impl: (a) => {
    const m = toSource(a.mod!);
    const inner = given(a.transformer) ? toTransformer(a.transformer) : undefined;
    const t: Transformer = {
      name: 'force-mod',
      chordAware: inner?.chordAware,
      value: (x, pos, c) => {
        const y = inner ? applyValue(inner, x, pos, c) : x;
        const one = (z: Value): Value => {
          if (z.t === 'list') return list(z.items.map(one));
          const n = num(z), M = pull(m, c, 'mod');
          return numericResult(((n.v % M.v) + M.v) % M.v, n.isInt && M.isInt);
        };
        return one(y);
      },
    };
    return transformer(t);
  },
});

define({
  name: 'limit-range', kind: 'transformer', family: 'transformers', params: ['low', 'high'], optional: ['modulo'],
  summary: 'Moves values into LOW-HIGH by octaves (or steps of MODULO); values inside are unchanged.',
  impl: (a) => {
    const lo = toSource(a.low!), hi = toSource(a.high!), md = src(a.modulo);
    return transformer(numeric('limit-range', (x, _p, c) => {
      const L = pull(lo, c, 'low').v, H = pull(hi, c, 'high').v, M = md ? pull(md, c, 'modulo').v : 12;
      if (H - L < M - 1e-9 && (x.v < L || x.v > H)) {
        // The range is narrower than the step: some values cannot be moved into it.
        let y = x.v;
        while (y < L) y += M;
        while (y > H) y -= M;
        if (y < L || y > H) return x;
        return { v: y, isInt: x.isInt };
      }
      let y = x.v;
      while (y < L) y += M;
      while (y > H) y -= M;
      return { v: y, isInt: x.isInt };
    }));
  },
});

define({
  name: 'funnel', kind: 'transformer', family: 'transformers', params: ['list'],
  summary: 'Moves the value to the nearest member of LIST (a random choice between two equally near).',
  impl: (a, ctx) => {
    const vals = needSequence(resolveObject(a.list!, ctx), 'funnel list').map((v) => num(v, 'funnel value'));
    if (!vals.length) throw new AcError('funnel needs at least one value');
    return transformer(numeric('funnel', (x, _p, c) => {
      let best: Num[] = [], d = Infinity;
      for (const v of vals) {
        const e = Math.abs(v.v - x.v);
        if (e < d - 1e-9) { d = e; best = [v]; } else if (Math.abs(e - d) <= 1e-9) best.push(v);
      }
      return best[best.length > 1 ? c.rng.index(best.length) : 0];
    }));
  },
});

define({
  name: 'translate', kind: 'transformer', family: 'transformers', params: ['a', 'b', 'low', 'high'],
  keys: { clip: { t: 'true' }, chord: { t: 'true' }, round: undefined },
  summary: 'Maps values between A and B to between LOW and HIGH; outside A-B they are clipped (or left alone with :clip nil).',
  impl: (a) => {
    const [A, B, L, H] = [a.a!, a.b!, a.low!, a.high!].map(toSource);
    const clip = given(a.clip);
    return transformer(numeric('translate', (x, _p, c) => {
      const av = pull(A, c, 'a').v, bv = pull(B, c, 'b').v, l = pull(L, c, 'low'), h = pull(H, c, 'high');
      const [lo, hi] = av <= bv ? [av, bv] : [bv, av];
      if (x.v < lo || x.v > hi) {
        if (!clip) return x;
        const edge = x.v < lo ? av <= bv ? l : h : av <= bv ? h : l;
        return { v: edge.v, isInt: l.isInt && h.isInt };
      }
      const f = bv === av ? 0 : (x.v - av) / (bv - av);
      return { v: l.v + f * (h.v - l.v), isInt: l.isInt && h.isInt };
    }, a.round));
  },
});

define({
  name: 'change-octave', kind: 'transformer', family: 'transformers', params: ['new-octave'],
  summary: 'Moves a pitch into octave NEW-OCTAVE, keeping its pitch class (octaves follow the middle-C preference).',
  impl: (a) => {
    const s = toSource(a['new-octave']!);
    return transformer(numeric('change-octave', (x, _p, c) => {
      const o = Math.round(pull(s, c, 'new-octave').v);
      const pc = ((x.v % 12) + 12) % 12;
      return { v: pc + 12 * (o + (c.env.prefs.middleC === 3 ? 2 : 1)), isInt: x.isInt };
    }));
  },
});

define({
  name: 'invert', kind: 'transformer', family: 'transformers', keys: { pc: undefined },
  summary: 'Reverses the direction of each interval, keeping the first value (within a chord, the chord\'s first pitch).',
  impl: (a) => {
    const pc = given(a.pc);
    const wrap = (n: Num): Value => numericResult(pc ? ((n.v % 12) + 12) % 12 : n.v, n.isInt);
    let prevIn: number | undefined, prevOut = 0;
    return transformer({
      name: 'invert', chordAware: true,
      value: (x) => {
        if (x.t === 'list') {
          const ps = x.items.map((y) => num(y, 'pitch'));
          if (!ps.length) return x;
          const out: Value[] = [wrap(ps[0])];
          let o = ps[0].v;
          for (let k = 1; k < ps.length; k++) { o -= ps[k].v - ps[k - 1].v; out.push(wrap({ v: o, isInt: ps[k].isInt })); }
          return list(out);
        }
        const n = num(x);
        const o = prevIn === undefined ? n.v : prevOut - (n.v - prevIn);
        prevIn = n.v; prevOut = o;
        return wrap({ v: o, isInt: n.isInt });
      },
    });
  },
});

// ---------- replacing ----------

define({
  name: 'replace-all', kind: 'transformer', family: 'transformers', params: ['with'],
  summary: 'Replaces every value (a chord counts as one) with the next value from WITH.',
  impl: (a) => { const s = toSource(a.with!); return transformer({ name: 'replace-all', chordAware: true, value: (_x, _p, c) => s.next(c) }); },
});

define({
  name: 'replace-value', kind: 'transformer', family: 'transformers', params: ['old-value', 'new-value'],
  summary: 'Replaces values equal to OLD-VALUE with the next value from NEW-VALUE (a chord as \'((48 72))).',
  impl: (a) => {
    const o = toSource(a['old-value']!), n = toSource(a['new-value']!);
    return transformer({
      name: 'replace-value',
      value: (x, _p, c) => {
        const old = o.next(c);
        const same = equal(x, old) || ((x.t === 'int' || x.t === 'float') && (old.t === 'int' || old.t === 'float') && x.v === old.v);
        return same ? n.next(c) : x;
      },
    });
  },
});

define({
  name: 'replace-if', kind: 'transformer', family: 'transformers', params: ['condition', 'value', 'replace-with'], optional: ['otherwise'],
  summary: 'Replaces the value with the next from REPLACE-WITH when (CONDITION value VALUE) is true; else from OTHERWISE if given.',
  impl: (a) => {
    const cond = a.condition!, v = toSource(a.value!), r = toSource(a['replace-with']!), o = src(a.otherwise);
    return transformer({
      name: 'replace-if',
      value: (x, _p, c) => (truthy(apply(cond, [x, v.next(c)], c)) ? r.next(c) : o ? o.next(c) : x),
    });
  },
});

/** Indices (1-based) from a list, stockpile, constant or ascending generator, up to N. */
function indexSet(v: Value, n: number, c: Ctx): Set<number> {
  const seq = sequenceOf(v);
  if (seq) return new Set(seq.map((x) => Math.round(toNum(x, c, 'index').v)));
  if (v.t === 'int' || v.t === 'float') return new Set([Math.round(v.v)]);
  const s = toSource(v);
  const out = new Set<number>();
  let last = -Infinity;
  for (let k = 0; k < 10000; k++) {
    const i = Math.round(pull(s, c, 'index').v);
    if (i > n || i < last) break;
    out.add(i); last = i;
  }
  return out;
}

function byIndex(name: string, idx: Value, f: (x: Value, pos: Pos, c: Ctx) => Value, chordAware: boolean): Transformer {
  let set: Set<number> | undefined;
  return {
    name, chordAware,
    value: (x, pos, c) => {
      set ??= indexSet(idx, pos.n, c);
      return set.has(pos.i + 1) ? f(x, pos, c) : x;
    },
  };
}

define({
  name: 'transform-by-index', kind: 'transformer', family: 'transformers', params: ['to-produce-index', 'transformer'],
  summary: 'Applies TRANSFORMER only at the given positions (1 = first).',
  impl: (a) => {
    const t = toTransformer(a.transformer!);
    return transformer(byIndex('transform-by-index', a['to-produce-index']!, (x, p, c) => applyValue(t, x, p, c), true));
  },
});

define({
  name: 'replace-by-index', kind: 'transformer', family: 'transformers', params: ['to-produce-index', 'to-produce-value'],
  summary: 'Replaces the values at the given positions (1 = first) with values from TO-PRODUCE-VALUE.',
  impl: (a) => {
    const s = toSource(a['to-produce-value']!);
    return transformer(byIndex('replace-by-index', a['to-produce-index']!, (_x, _p, c) => s.next(c), true));
  },
});

define({
  name: 'shove', kind: 'transformer', family: 'transformers', params: ['to-produce-index', 'to-produce-value'],
  summary: 'In ATTACKS: after the notes at the given positions, adds time (ms) before the next note, making rests.',
  impl: (a) => {
    const s = toSource(a['to-produce-value']!);
    return transformer(byIndex('shove', a['to-produce-index']!, (x, _p, c) => {
      const n = num(x), d = pull(s, c, 'value');
      return numericResult(n.v + d.v, n.isInt && d.isInt);
    }, false));
  },
});

// ---------- conditions and probability ----------

define({
  name: 'with-probability', kind: 'transformer', family: 'transformers', params: ['probability', 'transformer'],
  summary: 'Applies TRANSFORMER to each value with PROBABILITY (0-1, may change over time).',
  impl: (a) => {
    const p = toSource(a.probability!), t = toTransformer(a.transformer!);
    return transformer({ name: 'with-probability', chordAware: true, value: (x, pos, c) => (c.rng.uniform(0, 1) < pull(p, c, 'probability').v ? applyValue(t, x, pos, c) : x) });
  },
});

define({
  name: 'tran', kind: 'transformer', family: 'transformers', rest: 'operators-and-values',
  summary: 'A transformer from an arithmetic expression, read left to right: (tran * 2 + 1) doubles, then adds 1.',
  impl: (a) => {
    const r = a.rest ?? [];
    if (!r.length || r.length % 2) throw new AcError('tran needs pairs of an operator and a value, e.g. (tran * 2 + 1)');
    const steps: { op: Value; v: Source }[] = [];
    for (let i = 0; i < r.length; i += 2) steps.push({ op: r[i], v: toSource(r[i + 1]) });
    return transformer({ name: 'tran', value: (x, _p, c) => steps.reduce((y, s) => apply(s.op, [y, s.v.next(c)], c), x) });
  },
});

define({
  name: 'follow', kind: 'transformer', family: 'transformers', params: ['shape', 'object', 'low', 'high'],
  summary: 'Multiplies each value by a shape (or mask, list, generator) mapped between LOW and HIGH over the object.',
  impl: (a, ctx) => {
    const obj = resolveObject(a.object!, ctx);
    const count = obj.t === 'obj' && obj.kind === 'section' ? (obj.data as { section: { notes: unknown[] } }).section.notes.length
      : obj.t === 'int' || obj.t === 'float' ? Math.round(obj.v) : (sequenceOf(obj)?.length ?? 0);
    let factors: number[] | undefined;
    return transformer(numeric('follow', (x, pos, c) => {
      factors ??= convertObject(a.shape!, Math.max(1, count || pos.n), toNum(a.low!, c, 'low'), toNum(a.high!, c, 'high'), {}, c).map((v) => toNum(v, c).v);
      return { v: x.v * factors[Math.min(pos.i, factors.length - 1)], isInt: false };
    }));
  },
});

define({
  name: 'replace-as-rhythm', kind: 'transformer', family: 'transformers', params: ['with'], optional: ['clock-unit'],
  summary: 'Replaces tempo, attack or duration values with rhythm values times CLOCK-UNIT (ms, or a section\'s clock).',
  impl: (a, ctx) => {
    const s = toSource(a.with!);
    let clock = 1;
    if (given(a['clock-unit'])) {
      const cu = resolveObject(a['clock-unit']!, ctx);
      if (cu.t === 'obj' && cu.kind === 'section') clock = (cu.data as { section: { clock?: number } }).section.clock ?? 100;
      else clock = toNum(cu, ctx, 'clock-unit').v;
    }
    return transformer(numeric('replace-as-rhythm', (_x, _p, c) => ({ v: Math.abs(pull(s, c, 'with').v) * clock, isInt: false })));
  },
});

define({
  name: 'scale-tempo', kind: 'transformer', family: 'transformers', params: ['object-to-scale', 'model-object'],
  summary: 'For TEMPO: scales an object so it lasts as long as another object (or a number of seconds).',
  impl: (a, ctx) => {
    const dur = (v: Value, what: string): number => {
      const o = resolveObject(v, ctx);
      if (o.t === 'obj' && o.kind === 'section') return (o.data as { section: { duration: number } }).section.duration;
      if (o.t === 'int' || o.t === 'float') return o.v * 1000;
      throw new AcError(`${what} should be a section or a number of seconds, got ${print(v)}`);
    };
    const own = dur(a['object-to-scale']!, 'object-to-scale'), model = dur(a['model-object']!, 'model-object');
    if (own <= 0) throw new AcError('the object to scale has no duration');
    const f = model / own;
    return transformer(numeric('scale-tempo', (x) => ({ v: x.v * f, isInt: false })));
  },
});

define({
  name: 'fill-gaps', kind: 'transformer', family: 'transformers', params: ['section'],
  summary: 'For DURATION: lengthens notes that end before the next attack (never shortens).',
  impl: () => transformer({
    name: 'fill-gaps',
    chordAware: true,
    value: (x, pos) => {
      const evs = pos.evs;
      if (!evs) return x;
      const e = evs[pos.i];
      const next = evs.slice(pos.i + 1).find((f) => f.start > e.start);
      const n = num(x, 'duration');
      return next ? numValue(Math.max(n.v, next.start - e.start)) : x;
    },
  }),
});

define({
  name: 'phrase-groupings', kind: 'transformer', family: 'transformers', params: ['section', 'parameter', 'new-value-generator'], keys: { other: undefined },
  summary: "Tenney's temporal gestalt: at each new group (a parameter interval larger than both its neighbours) adds a value, e.g. a rest in ATTACKS.",
  impl: (a) => {
    const param = normParam(a.parameter!);
    const g = toSource(a['new-value-generator']!);
    let starts: Set<number> | undefined;
    return transformer({
      name: 'phrase-groupings', chordAware: true,
      value: (x, pos, c) => {
        if (!pos.evs) return x;
        if (!starts) {
          const s: Sec = { evs: pos.evs, duration: 0 };
          const iois = interOnsets(s);
          const vals = pos.evs.map((_, i) => {
            const v = getParam(s, i, param, iois);
            return v.t === 'list' ? v.items.reduce((t, y) => t + num(y).v, 0) / Math.max(1, v.items.length) : num(v).v;
          });
          const d = vals.map((v, i) => (i ? Math.abs(v - vals[i - 1]) : 0));
          starts = new Set();
          for (let i = 2; i < d.length - 1; i++) if (d[i] > d[i - 1] && d[i] > d[i + 1]) starts.add(i);
        }
        // For time between events, the rest goes before the group's first event.
        const k = pos.param === 'attack' || pos.param === 'tempo' ? pos.i + 1 : pos.i;
        if (!starts.has(k)) return x;
        const n = num(x), add = pull(g, c, 'new-value');
        return numericResult(n.v + add.v, n.isInt && add.isInt);
      },
    });
  },
});

// ---------- chords ----------

define({
  name: 'remove-doubles', kind: 'transformer', family: 'transformers', keys: { 'pitch-class': undefined },
  summary: 'Removes repeated pitches (or pitch classes) inside a chord.',
  impl: (a) => {
    const pc = given(a['pitch-class']);
    return transformer({
      name: 'remove-doubles', chordAware: true,
      value: (x) => {
        if (x.t !== 'list') return x;
        const seen = new Set<number>();
        return list(x.items.filter((y) => { const k = num(y).v; const key = pc ? ((k % 12) + 12) % 12 : k; if (seen.has(key)) return false; seen.add(key); return true; }));
      },
    });
  },
});

define({
  name: 'remove-successive', kind: 'transformer', family: 'transformers',
  summary: 'Removes pitches of a chord that were in the previous chord (a chord may become empty: see clean-up-blanks).',
  impl: () => {
    let prev: number[] = [];
    return transformer({
      name: 'remove-successive', chordAware: true,
      value: (x) => {
        if (x.t !== 'list') return x;
        const ps = x.items.map((y) => num(y).v);
        const out = x.items.filter((_, i) => !prev.includes(ps[i]));
        prev = ps;
        return list(out);
      },
    });
  },
});

// ---------- transform-some (a special form: its ranges are written unquoted) ----------

defineSpecial('transform-some', (form, ctx, scope) => {
  const [, nameV, ...rest] = form.items;
  if (nameV?.t !== 'sym') throw new AcError('transform-some needs the name of a transformer, e.g. (transform-some transpose (45 50) 24)');
  const def = lookupFn(nameV.name);
  if (!def || def.kind !== 'transformer') throw new AcError(`${nameV.name} is not a transformer`);
  if (!rest.length || rest.length % 2) throw new AcError('transform-some needs pairs of a range (low high) and an argument');
  const parts: { lo: number; hi: number; t: Transformer }[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const r = rest[i];
    if (r.t !== 'list' || r.items.length !== 2) throw new AcError(`expected a range like (45 50), got ${print(r)}`);
    const [lo, hi] = r.items.map((v) => toNum(evaluate(v, ctx, scope), ctx, 'boundary').v);
    const arg = rest[i + 1];
    // A list of arguments is spread; a list inside a list is one argument.
    const args = arg.t === 'list' && arg.items.length && arg.items[0].t !== 'sym'
      ? arg.items.length === 1 && arg.items[0].t === 'list' ? [list(arg.items[0].items)] : arg.items.map((v) => evaluate(v, ctx, scope))
      : [evaluate(arg, ctx, scope)];
    parts.push({ lo: Math.min(lo, hi), hi: Math.max(lo, hi), t: toTransformer(callDef(def, args, ctx)) });
  }
  return transformer({
    name: 'transform-some',
    value: (x, pos, c) => {
      const v = num(x).v;
      const p = parts.find((q) => v >= q.lo && v <= q.hi);
      return p ? applyValue(p.t, x, pos, c) : x;
    },
  });
});

// ---------- section-wide transformers for WHATEVER ----------

function conditionMask(s: Sec, pairs: { p: Param; cond: Value }[], all: boolean, c: Ctx): boolean[] {
  const iois = interOnsets(s);
  return s.evs.map((_, i) => {
    const r = pairs.map(({ p, cond }) => passes(cond, getParam(s, i, p, iois), c));
    return all ? r.every(Boolean) : r.some(Boolean);
  });
}

function pairsOf(v: Value): { p: Param; cond: Value }[] {
  const items = needSequence(v, 'parameters-and-conditions');
  if (!items.length || items.length % 2) throw new AcError("give pairs of a parameter and a condition: (list 'pitch (anything > g4) 'velocity (anything < ff))");
  const out: { p: Param; cond: Value }[] = [];
  for (let i = 0; i < items.length; i += 2) out.push({ p: normParam(items[i]), cond: items[i + 1] });
  return out;
}

const conditional = (name: string, pairs: () => { p: Param; cond: Value }[], all: boolean, tp: Value, tr: Value) => {
  const tparam = normParam(tp);
  const t = toTransformer(tr);
  return transformer({
    name,
    section: (s, c) => transformParam(s, tparam, t, c, conditionMask(s, pairs(), all, c)),
  });
};

define({
  name: 'transform-if', kind: 'transformer', family: 'transformers', params: ['parameter', 'condition', 'tparameter', 'transformer'],
  summary: 'WHATEVER: where PARAMETER meets CONDITION, transforms TPARAMETER (pitch, velocity, channel, duration, tempo or attack).',
  impl: (a) => conditional('transform-if', () => [{ p: normParam(a.parameter!), cond: a.condition! }], true, a.tparameter!, a.transformer!),
});

define({
  name: 'transform-and', kind: 'transformer', family: 'transformers', params: ['parameters-and-conditions', 'tparameter', 'transformer'],
  summary: 'WHATEVER: transforms TPARAMETER where all the conditions hold.',
  impl: (a) => conditional('transform-and', () => pairsOf(a['parameters-and-conditions']!), true, a.tparameter!, a.transformer!),
});

define({
  name: 'transform-or', kind: 'transformer', family: 'transformers', params: ['parameters-and-conditions', 'tparameter', 'transformer'],
  summary: 'WHATEVER: transforms TPARAMETER where any of the conditions holds.',
  impl: (a) => conditional('transform-or', () => pairsOf(a['parameters-and-conditions']!), false, a.tparameter!, a.transformer!),
});

define({
  name: 'if-channel', kind: 'transformer', family: 'transformers', params: ['channel', 'parameter', 'transformer'],
  summary: 'WHATEVER: transforms PARAMETER only on the given channel(s).',
  impl: (a, ctx) => {
    const chs = (sequenceOf(a.channel!) ?? [a.channel!]).map((v) => Math.round(toNum(v, ctx, 'channel').v));
    const p = normParam(a.parameter!), t = toTransformer(a.transformer!);
    return transformer({ name: 'if-channel', section: (s, c) => transformParam(s, p, t, c, s.evs.map((e) => chs.includes(e.ch))) });
  },
});

define({
  name: 'insert-rest', kind: 'transformer', family: 'transformers', params: ['start-times', 'length-of-rest'], keys: { margin: int(0) },
  summary: 'WHATEVER: before a note starting at one of START-TIMES (ms, within MARGIN), inserts a rest; later notes move on.',
  impl: (a, ctx) => {
    const times = [...new Set((sequenceOf(a['start-times']!) ?? [a['start-times']!]).map((v) => toNum(v, ctx, 'start time').v))].sort((x, y) => x - y);
    const len = toSource(a['length-of-rest']!);
    const margin = toNum(a.margin!, ctx, 'margin').v;
    return transformer({
      name: 'insert-rest',
      section: (s, c) => {
        const orig = s.evs.map((e) => e.start);
        let shift = 0, ti = 0;
        const done = new Set<number>();
        s.evs.forEach((e, i) => {
          while (ti < times.length && times[ti] < orig[i] - margin) ti++;
          if (ti < times.length && Math.abs(orig[i] - times[ti]) <= margin && !done.has(orig[i])) {
            shift += Math.max(0, pull(len, c, 'length-of-rest').v);
            done.add(orig[i]);
            ti++;
          }
          e.start = orig[i] + shift;
        });
        s.duration += shift;
      },
    });
  },
});

// ---------- combining and showing ----------

/** Rightmost first, as COMPOSE and JOIN do with transformers. */
export function composeTransformers(ts: Transformer[]): Transformer {
  return {
    name: 'compose',
    chordAware: ts.some((t) => t.chordAware),
    value: (x, pos, c) => ts.reduceRight((y, t) => applyValue(t, y, pos, c), x),
  };
}

define({
  name: 'compose', kind: 'tool', family: 'transformers', rest: 'functions',
  summary: 'Combines transformers (or functions): the rightmost is applied first.',
  impl: (a) => {
    const fs = a.rest ?? [];
    if (!fs.length) throw new AcError('compose needs at least one function or transformer');
    if (fs.some((f) => f.t === 'obj')) return transformer(composeTransformers(fs.map((f) => toTransformer(f))));
    return { t: 'fn', name: 'compose', call: (args, c) => fs.slice(0, -1).reduceRight((y, f) => apply(f, [y], c), apply(fs[fs.length - 1], args, c)) };
  },
});

function transformList(values: Value[], t: Transformer, c: Ctx): Value[] {
  return values.map((x, i) => applyValue(t, x, { i, n: values.length }, c));
}

define({
  name: 'show-transformation', kind: 'tool', family: 'inspection', params: ['transformer', 'list-or-stockpile'], keys: { recycle: undefined },
  summary: 'The result of applying a transformer to each value of a list or stockpile.',
  impl: (a, ctx) => list(transformList(needSequence(resolveObject(a['list-or-stockpile']!, ctx), 'list'), toTransformer(a.transformer!), ctx)),
});

define({
  name: 'transform-stockpile', kind: 'tool', family: 'lists', params: ['stockpile', 'transformer'],
  summary: 'A list made by transforming each value of a stockpile or list.',
  impl: (a, ctx) => list(transformList(needSequence(resolveObject(a.stockpile!, ctx), 'stockpile'), toTransformer(a.transformer!), ctx)),
});

define({
  name: 'transform/time', kind: 'generator', family: 'transformers', params: ['to-transform', 'transformer'],
  summary: 'Each value from TO-TRANSFORM, transformed by TRANSFORMER (which may change over time).',
  impl: (a) => {
    const s = toSource(a['to-transform']!), t = toTransformer(a.transformer!);
    let i = 0;
    return closure('transform/time', (c) => applyValue(t, s.next(c), { i: i++, n: Infinity }, c));
  },
});

void NIL; void float; void ({} as Args);
