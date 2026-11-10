// Density sections: time first. A length of time (seconds) is filled with notes,
// either at start points from a function (percent of the time), or with a density
// per unit of time taken from a shape.

import type { Ctx } from '../context.js';
import { AcError } from '../errors.js';
import { convertObject } from '../lib/masks.js';
import { pull } from '../lib/util.js';
import { toNum, toSource, type Source } from '../source.js';
import { evalField, inField, MAX_EVENTS, noteFrom, oneValue, pullValues } from './data.js';
import type { Note, SectionOutput } from './types.js';

export interface DensitySectionInput {
  time: string; number: string; attack: string; duration: string;
  pitch: string; velocity: string; channel: string;
}

export interface DensityCurveInput {
  time: string; shape: string; minimum: string; maximum: string; unit: string;
  duration: string; pitch: string; velocity: string; channel: string;
}

function seconds(field: string, text: string, ctx: Ctx): number {
  return inField(field, () => {
    const s = toNum(oneValue(evalField(field, text, ctx), ctx), ctx, field).v;
    if (!(s > 0)) throw new AcError(`${field} must be a positive number of seconds, got ${s}`);
    if (s > 24 * 3600) throw new AcError(`${field} of ${s} seconds is more than a day`);
    return s;
  });
}

/** Durations, pitches, velocities and channels for notes at the given start times (ms). */
function fill(starts: number[], totalMs: number, input: { duration: string; pitch: string; velocity: string; channel: string }, ctx: Ctx): SectionOutput {
  const n = starts.length;
  ctx.fromNumber = n;
  const durs = inField('duration', () => pullValues('duration', input.duration, n, ctx).map((v, i) => {
    const d = toNum(v, ctx, 'duration').v;
    if (!(d > 0)) throw new AcError(`duration ${d} at event ${i + 1} should be a positive number of milliseconds`);
    return d;
  }));
  const pitches = pullValues('pitch', input.pitch, n, ctx);
  const vels = pullValues('velocity', input.velocity, n, ctx);
  const chans = pullValues('channel', input.channel, n, ctx);
  const notes: Note[] = starts.map((t, i) => noteFrom(t, durs[i], pitches[i], vels[i], chans[i], i, ctx));
  const end = notes.reduce((m, x) => Math.max(m, x.start + x.dur), 0);
  return { notes, duration: Math.max(totalMs, end), count: n };
}

/** Time, number, attack (percent of the time, from a function or list), then the note values. */
export function makeDensitySection(input: DensitySectionInput, ctx: Ctx): SectionOutput {
  const time = seconds('time', input.time, ctx);
  const n = inField('number', () => {
    const k = Math.round(toNum(oneValue(evalField('number', input.number, ctx), ctx), ctx, 'number').v);
    if (k < 0) throw new AcError('number must not be negative');
    if (k > MAX_EVENTS) throw new AcError(`number ${k} is more than the limit of ${MAX_EVENTS} events`);
    return k;
  });
  ctx.fromNumber = n;
  const starts = inField('attack', () => {
    const pct = pullValues('attack', input.attack, n, ctx).map((v, i) => {
      const x = toNum(v, ctx, 'attack').v;
      if (!(x >= 0 && x <= 100)) {
        throw new AcError(`attack ${Math.round(x * 1000) / 1000} at event ${i + 1} is outside 0-100 (percent of the time); (attacks ...) scales values into that range`);
      }
      return x;
    });
    return pct.sort((a, b) => a - b).map((x) => (x / 100) * time * 1000);
  });
  return fill(starts, time * 1000, input, ctx);
}

/**
 * Start times (seconds, ascending) filling TIME: in each UNIT of time there are as many
 * as the shape (mapped to MIN-MAX) says, placed within the unit by FUNCTION (percent).
 */
export function densityOfStartTimes(time: number, shape: import('../values.js').Value, min: { v: number; isInt: boolean }, max: { v: number; isInt: boolean }, unit: number, fn: Source | undefined, ctx: Ctx): number[] {
  if (!(unit > 0)) throw new AcError('unit must be a positive number of seconds');
  const units = Math.ceil(time / unit - 1e-9);
  const dens = convertObject(shape, units, min, max, {}, ctx).map((v) => Math.max(0, Math.round(toNum(v, ctx, 'density').v)));
  const out: number[] = [];
  for (let k = 0; k < units; k++) {
    const from = k * unit, len = Math.min(unit, time - from);
    for (let j = 0; j < dens[k]; j++) {
      if (out.length >= MAX_EVENTS) throw new AcError(`the densities add up to more than ${MAX_EVENTS} events`);
      const p = fn ? pull(fn, ctx, 'function').v : ctx.rng.uniform(0, 100);
      out.push(from + (Math.min(100, Math.max(0, p)) / 100) * len);
    }
  }
  return out.sort((a, b) => a - b);
}

/** Time, a shape for the density per unit, then the note values. */
export function makeDensityCurveSection(input: DensityCurveInput, ctx: Ctx): SectionOutput {
  const time = seconds('time', input.time, ctx);
  const shape = inField('shape', () => evalField('shape', input.shape, ctx));
  const min = inField('minimum', () => toNum(oneValue(evalField('minimum', input.minimum, ctx), ctx), ctx, 'minimum'));
  const max = inField('maximum', () => toNum(oneValue(evalField('maximum', input.maximum, ctx), ctx), ctx, 'maximum'));
  const unit = input.unit?.trim() ? seconds('unit', input.unit, ctx) : 1;
  const starts = inField('shape', () => densityOfStartTimes(time, shape, min, max, unit, undefined, ctx)).map((s) => s * 1000);
  return fill(starts, time * 1000, input, ctx);
}

void toSource;
