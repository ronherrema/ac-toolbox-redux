import { define } from '../define.js';
import { AcError } from '../errors.js';
import { mapRange, numericResult } from '../numeric.js';
import { closure, toSource } from '../source.js';
import { float, int, list, num, type ObjV } from '../values.js';
import { given, once, pull } from './util.js';

/** ms per beat, as an integer when exact. */
const msPerBeat = (n: number) => {
  if (n <= 0) throw new AcError('beats per minute must be positive');
  const ms = 60000 / n;
  return Number.isInteger(ms) ? int(ms) : float(ms);
};

define({
  name: 'bpm', kind: 'tool', family: 'rhythm', params: ['number'],
  summary: 'Beats per minute to a clock unit in ms: (bpm 160) = 375.',
  impl: (a, ctx) => msPerBeat(once(a.number!, ctx, 'bpm').v),
});
define({
  name: 'mm', kind: 'tool', family: 'rhythm', params: ['metronome'],
  summary: 'Metronome mark to a clock unit in ms: (mm 120) = 500.',
  impl: (a, ctx) => msPerBeat(once(a.metronome!, ctx, 'mm').v),
});
define({
  name: 'clock->mm', kind: 'tool', family: 'rhythm', params: ['clock'],
  summary: 'Clock unit in ms to a metronome mark, e.g. for the tempo of an exported MIDI file.',
  impl: (a, ctx) => msPerBeat(once(a.clock!, ctx, 'clock').v),
});

define({
  name: 'plus-min', kind: 'generator', family: 'rhythm', params: ['value', 'probability'],
  summary: 'Makes each value negative (a rest) with the given probability (0 never, 1 always).',
  impl: (a) => {
    const v = toSource(a.value!), p = toSource(a.probability!);
    return closure('plus-min', (c) => {
      const x = pull(v, c, 'value'), pr = pull(p, c, 'probability').v;
      const neg = c.rng.float() < pr;
      return num(neg ? -Math.abs(x.v) : Math.abs(x.v), x.isInt);
    });
  },
});

define({
  name: 'attacks', kind: 'tool', family: 'rhythm', params: ['interval'],
  keys: { low: undefined, high: undefined, number: undefined },
  summary: 'Attack points made by summing intervals from 0, scaled to LOW-HIGH (default 0.0-100.0).',
  impl: (a, ctx) => {
    const iv = toSource(a.interval!);
    const lo = given(a.low) ? once(a.low, ctx, ':low') : { v: 0, isInt: false };
    const hi = given(a.high) ? once(a.high, ctx, ':high') : { v: 100, isInt: false };
    let n: number;
    if (given(a.number)) n = Math.round(once(a.number, ctx, ':number').v);
    else if (ctx.fromNumber !== undefined) n = ctx.fromNumber;
    else throw new AcError('attacks needs :number when it is not used inside a section');
    const raw: number[] = [];
    let t = 0;
    for (let i = 0; i < n; i++) {
      raw.push(t);
      if (i < n - 1) t += pull(iv, ctx, 'interval').v;
    }
    const min = Math.min(...raw), max = Math.max(...raw);
    const isInt = lo.isInt && hi.isInt;
    return list(raw.map((x) => numericResult(mapRange(x, min, max, lo.v, hi.v), isInt)));
  },
});

/** A marker read by the section engine for the Number field. */
define({
  name: 'until-time', aliases: ['ut'], kind: 'tool', family: 'rhythm', params: ['seconds'],
  summary: 'Number field: generate events until SECONDS are filled (the last note sounds in full).',
  impl: (a, ctx) => {
    const s = once(a.seconds!, ctx, 'seconds').v;
    if (!(s > 0)) throw new AcError('until-time needs a positive number of seconds');
    const marker: ObjV = { t: 'obj', name: 'until-time', kind: 'until-time', data: { seconds: s } };
    return marker;
  },
});

define({
  name: 'from-number', aliases: ['fn'], kind: 'tool', family: 'rhythm', optional: ['factor'],
  summary: "The section's number of events (times FACTOR), for use in other fields.",
  impl: (a, ctx) => {
    if (ctx.fromNumber === undefined) {
      throw new AcError('(from-number) only works inside a section, once the number of events is known');
    }
    const f = given(a.factor) ? once(a.factor, ctx, 'factor').v : 1;
    return int(Math.round(ctx.fromNumber * f));
  },
});


define({
  name: 'midi-articulation', kind: 'tool', family: 'rhythm', optional: ['ms'],
  summary: 'Reports, or sets, the ms subtracted from every note on playback (helps repeated notes).',
  impl: (a, ctx) => {
    if (given(a.ms)) {
      const ms = once(a.ms, ctx, 'ms').v;
      if (ms < 0) throw new AcError('midi-articulation must not be negative');
      ctx.env.prefs.articulation = ms;
    }
    return num(ctx.env.prefs.articulation ?? 0, true);
  },
});
