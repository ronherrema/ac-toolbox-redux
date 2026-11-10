// Streams: objects that make events in real time, until they are stopped. A stream
// runner gives one step at a time (a note, a controller value, a program change, or
// the notes of a structure) with its start time; the interface schedules them.
// Live input for streams: stream sliders (slider-value), MIDI controllers coming in
// (external-value) and the test values (test-value).

import type { Ctx, Environment } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { numericResult } from '../numeric.js';
import { readOne } from '../reader.js';
import { evaluate } from '../eval.js';
import { closure, toNum, toSource, type Source } from '../source.js';
import { type Value, NIL, int } from '../values.js';
import { inField, noteFrom } from './data.js';
import { renderNS, toNS } from './structure.js';
import type { Ctrl, Note } from './types.js';
import { given, once } from '../lib/util.js';

// ---------- live input ----------

export const SLIDERS = 8;
export const TEST_VALUES = 16;

export interface LiveInput {
  /** stream sliders 1..SLIDERS, each 0..1 */
  sliders: number[];
  /** last value (0-127) of each controller number, and of any controller on each channel */
  cc: number[];
  ccByChannel: number[];
  /** external-value reads controller numbers (default) or channels */
  ccMode: 'numbers' | 'channels';
  /** the test values 1..TEST_VALUES (a value, or a generator applied each time) */
  test: Value[];
}

export const newLive = (): LiveInput => ({
  sliders: Array(SLIDERS + 1).fill(0), cc: Array(128).fill(0), ccByChannel: Array(17).fill(0), ccMode: 'numbers',
  test: Array(TEST_VALUES + 1).fill(int(0)),
});

const live = (ctx: Ctx) => (ctx.env.live ??= newLive());

function mapped(name: string, read: (c: Ctx) => number, lo: Value, hi: Value, round: Value | undefined) {
  const ls = toSource(lo), hs = toSource(hi);
  return closure(name, (c) => {
    const l = toNum(ls.next(c), c, 'low'), h = toNum(hs.next(c), c, 'high');
    return numericResult(l.v + read(c) * (h.v - l.v), l.isInt && h.isInt, round, c);
  });
}

define({
  name: 'slider-value', aliases: ['sl'], kind: 'generator', family: 'controllers', params: ['number', 'low', 'high'], keys: { round: undefined },
  summary: 'The position of stream slider NUMBER (the Live panel), mapped to LOW-HIGH.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.number!, ctx, 'number').v);
    if (n < 1 || n > SLIDERS) throw new AcError(`there are ${SLIDERS} stream sliders (1-${SLIDERS}), not ${n}`);
    return mapped('slider-value', (c) => live(c).sliders[n], a.low!, a.high!, given(a.round) ? a.round : undefined);
  },
});

define({
  name: 'external-value', aliases: ['ex'], kind: 'generator', family: 'controllers', params: ['controller-number', 'low', 'high'], keys: { round: undefined },
  summary: 'The last value of a MIDI controller coming in (or of any controller on a channel), mapped to LOW-HIGH.',
  impl: (a, ctx) => {
    const n = Math.round(once(a['controller-number']!, ctx, 'controller-number').v);
    return mapped('external-value', (c) => {
      const l = live(c);
      return (l.ccMode === 'channels' ? l.ccByChannel[Math.max(1, Math.min(16, n))] : l.cc[Math.max(0, Math.min(127, n))]) / 127;
    }, a.low!, a.high!, given(a.round) ? a.round : undefined);
  },
});

define({
  name: 'test-value', aliases: ['tv'], kind: 'generator', family: 'controllers', params: ['number'],
  summary: 'The value sent from test value box NUMBER (the Live panel); 0 until one is sent.',
  impl: (a, ctx) => {
    const n = Math.round(once(a.number!, ctx, 'number').v);
    if (n < 1 || n > TEST_VALUES) throw new AcError(`there are ${TEST_VALUES} test values (1-${TEST_VALUES}), not ${n}`);
    let src: { v: Value; s: Source } | undefined;
    return closure('test-value', (c) => {
      const v = live(c).test[n] ?? int(0);
      if (v.t !== 'closure' && v.t !== 'list') return v;
      if (!src || src.v !== v) src = { v, s: toSource(v) };
      return src.s.next(c);
    });
  },
});

// ---------- runners ----------

export const STREAM_TYPES = ['data-stream', 'note-stream', 'controller-stream', 'program-stream', 'parallel-stream', 'generate-parallel-stream'] as const;
export type StreamType = typeof STREAM_TYPES[number];
export const isStreamType = (t: string): t is StreamType => (STREAM_TYPES as readonly string[]).includes(t);

/** One step of a stream: events at absolute times (ms since the stream started). */
export interface Step { at: number; notes: Note[]; ctrl: Ctrl[] }
export interface Runner { next(ctx: Ctx): Step }

interface StreamRecord { name: string; type: string; input: Record<string, string> }

/** The default stream TESTING: middle C on channel 1, four times a second. */
const TESTING: StreamRecord = { name: 'testing', type: 'data-stream', input: { clock: '250', rhythm: '1', pitch: '60', velocity: 'mf', channel: '1' } };

function field(rec: StreamRecord, f: string, ctx: Ctx, dflt?: string): Source {
  const text = rec.input[f]?.trim() || dflt;
  if (!text) throw Object.assign(new AcError(`${f} is empty`), { field: f });
  return inField(f, () => toSource(evaluate(readOne(text), ctx)));
}

const pullNum = (s: Source, ctx: Ctx, what: string) => inField(what, () => {
  const n = toNum(s.next(ctx), ctx, what).v;
  if (!Number.isFinite(n)) throw new AcError(`${what} is not a finite number`);
  return n;
});

const MAX_SAME_TIME = 1000;

function timed(clockS: Source, rhythmS: Source, make: (t: number, dur: number, ctx: Ctx) => Omit<Step, 'at'>): Runner {
  let t = 0, same = 0;
  return {
    next(ctx) {
      for (;;) {
        const clock = pullNum(clockS, ctx, 'clock');
        if (!(clock > 0)) throw Object.assign(new AcError(`clock ${clock} should be above 0`), { field: 'clock' });
        const r = pullNum(rhythmS, ctx, 'rhythm');
        const dur = Math.abs(r) * clock, at = t;
        t += dur;
        same = dur > 0 ? 0 : same + 1;
        if (same > MAX_SAME_TIME) throw Object.assign(new AcError('rhythm keeps giving 0: the stream would never move on'), { field: 'rhythm' });
        if (r > 0) return { at, ...make(at, dur, ctx) };
        if (r === 0) continue;
        // a rest: nothing to send, but time moves on
        return { at, notes: [], ctrl: [] };
      }
    },
  };
}

export function streamRunner(env: Environment, name: string, ctx: Ctx, depth = 0): Runner {
  if (depth > 8) throw new AcError('streams inside streams go more than 8 deep (does a parallel stream contain itself?)');
  const rec: StreamRecord | undefined = env.records.get(name.toLowerCase()) ?? (name.toLowerCase() === 'testing' ? TESTING : undefined);
  if (!rec) throw new AcError(`${name} is not a stream`);
  switch (rec.type) {
    case 'data-stream': {
      const [p, v, ch] = [field(rec, 'pitch', ctx), field(rec, 'velocity', ctx, 'mf'), field(rec, 'channel', ctx, '1')];
      let i = 0;
      return timed(field(rec, 'clock', ctx), field(rec, 'rhythm', ctx, '1'), (t, dur, c) => ({
        notes: [inField('pitch', () => noteFrom(t, dur, p.next(c), v.next(c), ch.next(c), i++, c))], ctrl: [],
      }));
    }
    case 'controller-stream': {
      const [v, n, ch] = [field(rec, 'value', ctx), field(rec, 'controller', ctx), field(rec, 'channel', ctx, '1')];
      const r = (s: Source, w: string, lo: number, hi: number, c: Ctx) => { const x = Math.round(pullNum(s, c, w)); if (x < lo || x > hi) throw Object.assign(new AcError(`${w} ${x} is outside ${lo}-${hi}`), { field: w }); return x; };
      return timed(field(rec, 'clock', ctx), field(rec, 'rhythm', ctx, '1'), (t, _d, c) => ({
        notes: [], ctrl: [{ start: t, type: 'cc', value: r(v, 'value', 0, 127, c), number: r(n, 'controller', 0, 127, c), ch: r(ch, 'channel', 1, 16, c) }],
      }));
    }
    case 'program-stream': {
      const [pg, ch] = [field(rec, 'program', ctx), field(rec, 'channel', ctx, '1')];
      const r = (s: Source, w: string, lo: number, hi: number, c: Ctx) => { const x = Math.round(pullNum(s, c, w)); if (x < lo || x > hi) throw Object.assign(new AcError(`${w} ${x} is outside ${lo}-${hi}`), { field: w }); return x; };
      return timed(field(rec, 'clock', ctx), field(rec, 'rhythm', ctx, '1'), (t, _d, c) => ({
        notes: [], ctrl: [{ start: t, type: 'pc', number: 0, value: r(pg, 'program', 1, 128, c), ch: r(ch, 'channel', 1, 16, c) }],
      }));
    }
    case 'note-stream': {
      const clockS = field(rec, 'clock', ctx), notesS = field(rec, 'notes', ctx);
      let t = 0, same = 0;
      return {
        next(c) {
          const clock = pullNum(clockS, c, 'clock');
          if (!(clock > 0)) throw Object.assign(new AcError(`clock ${clock} should be above 0`), { field: 'clock' });
          const ns = inField('notes', () => toNS(notesS.next(c), c, 'a note'));
          const out: Note[] = [];
          const len = renderNS(ns, clock, out, t);
          const at = t;
          t += len;
          same = len > 0 ? 0 : same + 1;
          if (same > MAX_SAME_TIME) throw Object.assign(new AcError('the notes take no time: the stream would never move on'), { field: 'notes' });
          return { at, notes: out, ctrl: [] };
        },
      };
    }
    case 'parallel-stream':
    case 'generate-parallel-stream': {
      const names = rec.type === 'parallel-stream'
        ? (rec.input.streams ?? '').split(/\s+/).filter(Boolean)
        : Array(Math.max(1, Math.round(Number(rec.input.number) || 1))).fill(rec.input.stream?.trim() ?? '');
      if (!names.length || names.some((n) => !n)) throw Object.assign(new AcError('name the streams to play together'), { field: rec.type === 'parallel-stream' ? 'streams' : 'stream' });
      const runners = names.map((n) => streamRunner(env, n, ctx, depth + 1));
      const pending: (Step | undefined)[] = runners.map(() => undefined);
      return {
        next(c) {
          runners.forEach((r, i) => { pending[i] ??= r.next(c); });
          let k = 0;
          for (let i = 1; i < pending.length; i++) if (pending[i]!.at < pending[k]!.at) k = i;
          const s = pending[k]!;
          pending[k] = undefined;
          return s;
        },
      };
    }
  }
  throw new AcError(`${name} is not a stream`);
}

/** Check a stream's fields can be read (when it is made), without playing it. */
export function checkStream(env: Environment, rec: StreamRecord, ctx: Ctx): { stream: string } {
  const saved = env.records.get(rec.name.toLowerCase());
  env.records.set(rec.name.toLowerCase(), rec as never);
  try { streamRunner(env, rec.name, ctx); } finally {
    if (saved) env.records.set(rec.name.toLowerCase(), saved); else env.records.delete(rec.name.toLowerCase());
  }
  return { stream: rec.type };
}

void NIL;
