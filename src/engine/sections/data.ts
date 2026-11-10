// The data section make algorithm (spec: "Data section engine").
// Fields are evaluated column by column: clock, number, rhythm, then pitch,
// velocity and channel, so (from-number) is known before the later fields need it.

import { Ctx } from '../context.js';
import { AcError } from '../errors.js';
import { evaluate } from '../eval.js';
import { readOne } from '../reader.js';
import { toNum, toSource, type Source } from '../source.js';
import { type Value, print, typeName } from '../values.js';
import type { Note, SectionOutput } from './types.js';

export interface DataSectionInput {
  clock: string;
  number: string;
  rhythm: string;
  pitch: string;
  velocity: string;
  channel: string;
  /** start offset in seconds; empty = 0 */
  delay?: string;
}

export const DATA_SECTION_FIELDS = ['clock', 'number', 'rhythm', 'pitch', 'velocity', 'channel', 'delay'] as const;

/** Hard limit so a runaway until-time cannot hang the browser. */
export const MAX_EVENTS = 100_000;

/** Run fn, tagging any error with the field it came from. */
export function inField<T>(field: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof AcError) {
      if (!e.field) e.field = field;
      throw e;
    }
    if (e instanceof RangeError) {
      const err = new AcError('Too much recursion');
      err.field = field;
      throw err;
    }
    throw e;
  }
}

export function evalField(field: string, text: string | undefined, ctx: Ctx): Value {
  return inField(field, () => {
    if (!text || !text.trim()) throw new AcError(`${field} is empty`);
    return evaluate(readOne(text), ctx);
  });
}

/** A single value from a field that takes one value per section (clock, number). */
export function oneValue(v: Value, ctx: Ctx): Value {
  if (v.t === 'closure') return v.src.next(ctx);
  if (v.t === 'list') {
    if (v.items.length === 0) throw new AcError('an empty list has no value');
    return v.items[0];
  }
  if (v.t === 'obj') {
    const d = v.data as { source?: Source; values?: Value[] };
    if (d?.source) return d.source.next(ctx);        // controller: next value
    if (d?.values?.length) return d.values[0];
  }
  return v;
}

function checkRange(x: number, lo: number, hi: number, what: string, i: number) {
  if (!(x >= lo && x <= hi)) throw new AcError(`${what} ${x} at event ${i + 1} is outside ${lo}-${hi}`);
}

export function makeDataSection(input: DataSectionInput, ctx: Ctx): SectionOutput {
  // 1-2. Clock
  const clock = inField('clock', () => {
    const v = oneValue(evalField('clock', input.clock, ctx), ctx);
    const n = toNum(v, ctx, 'clock');
    if (!(n.v > 0)) throw new AcError(`clock must be a positive number of ms, got ${n.v}`);
    return n.v;
  });

  // 3. Number: a count, or (until-time s)
  let count: number | undefined;
  let untilMs: number | undefined;
  inField('number', () => {
    const v = oneValue(evalField('number', input.number, ctx), ctx);
    if (v.t === 'obj' && v.kind === 'until-time') {
      untilMs = (v.data as { seconds: number }).seconds * 1000;
      return;
    }
    const n = toNum(v, ctx, 'number');
    const k = Math.round(n.v);
    if (k < 0) throw new AcError(`number must not be negative, got ${n.v}`);
    if (k > MAX_EVENTS) throw new AcError(`number ${k} is more than the limit of ${MAX_EVENTS} events`);
    count = k;
  });
  if (count !== undefined) ctx.fromNumber = count;

  // 4. Rhythm
  const rhythm: number[] = inField('rhythm', () => {
    const src = toSource(evalField('rhythm', input.rhythm, ctx));
    const out: number[] = [];
    const pullOne = () => {
      const v = src.next(ctx);
      if (v.t === 'list') throw new AcError(`a rhythm value must be a number, got the list ${print(v)}`);
      const r = toNum(v, ctx, 'rhythm').v;
      if (r === 0) throw new AcError(`rhythm 0 at event ${out.length + 1} — use a negative number for a rest`);
      if (!Number.isFinite(r)) throw new AcError(`rhythm at event ${out.length + 1} is not a finite number`);
      out.push(r);
      return r;
    };
    if (count !== undefined) {
      for (let i = 0; i < count; i++) pullOne();
    } else {
      let t = 0;
      while (t < untilMs!) {
        if (out.length >= MAX_EVENTS) throw new AcError(`until-time needs more than ${MAX_EVENTS} events — are the rhythms very small?`);
        t += Math.abs(pullOne()) * clock;
      }
    }
    return out;
  });
  const n = rhythm.length;
  ctx.fromNumber = n;

  // 5. Pitch, velocity, channel: N values each, in that order.
  const pitches = pullValues('pitch', input.pitch, n, ctx);
  const vels = pullValues('velocity', input.velocity, n, ctx);
  const chans = pullValues('channel', input.channel, n, ctx);

  const delayMs = inField('delay', () => {
    if (!input.delay || !input.delay.trim()) return 0;
    const d = toNum(oneValue(evalField('delay', input.delay, ctx), ctx), ctx, 'delay').v;
    if (d < 0) throw new AcError('delay must not be negative');
    return d * 1000;
  });

  // 6-7. Lay out and validate. Rests discard the values drawn for their slot.
  const notes: Note[] = [];
  let t = delayMs;
  for (let i = 0; i < n; i++) {
    const r = rhythm[i];
    const d = Math.abs(r) * clock;
    if (r > 0) notes.push(noteFrom(t, d, pitches[i], vels[i], chans[i], i, ctx));
    t += d;
  }
  notes.sort((x, y) => x.start - y.start);
  return { notes, duration: t, count: n, clock };
}

/** N values from a field, applying it as a source (list, generator, stockpile ...). */
export function pullValues(field: string, text: string | undefined, n: number, ctx: Ctx): Value[] {
  return inField(field, () => {
    const src = toSource(evalField(field, text, ctx));
    const out: Value[] = [];
    for (let i = 0; i < n; i++) out.push(src.next(ctx));
    return out;
  });
}

/** One checked note (event I) from the values drawn for it. */
export function noteFrom(start: number, dur: number, pv: Value, vv: Value, cv: Value, i: number, ctx: Ctx): Note {
  const pitch = inField('pitch', () => {
    const one = (x: Value) => {
      if (x.t === 'list') throw new AcError(`a chord cannot contain a list: ${print(pv)}`);
      const p = toNum(x, ctx, 'pitch').v;
      checkRange(p, 0, 127, 'pitch', i);
      return p;
    };
    if (pv.t === 'list') {
      if (pv.items.length === 0) throw new AcError(`empty chord at event ${i + 1}`);
      return pv.items.map(one);
    }
    return one(pv);
  });
  const vel = inField('velocity', () => {
    if (vv.t === 'list') throw new AcError(`velocity must be a single number, got ${typeName(vv)} ${print(vv)}`);
    const v = toNum(vv, ctx, 'velocity').v;
    checkRange(v, 0, 127, 'velocity', i);
    return v;
  });
  const ch = inField('channel', () => {
    const c = toNum(cv, ctx, 'channel').v;
    if (!Number.isInteger(c)) throw new AcError(`channel ${c} at event ${i + 1} must be a whole number`);
    checkRange(c, 1, 16, 'channel', i);
    return c;
  });
  return { start, dur, pitch, vel, ch };
}
