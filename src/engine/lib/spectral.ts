// Frequencies, spectral chords, all-interval rows and pitch matrices.

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { numericResult } from '../numeric.js';
import { closure, needSequence, sequenceOf, toNum, toSource, type Source } from '../source.js';
import { noteName } from '../symbols.js';
import { float, int, list, sym, type Value } from '../values.js';
import { given, once, pull } from './util.js';

const MIDI0_HZ = 8.175798915643707;
const toHz = (m: number, base: number) => base * 2 ** ((m - 69) / 12);
const toMidi = (hz: number, base: number) => (hz <= MIDI0_HZ * (base / 440) ? 0 : 69 + 12 * Math.log2(hz / base));

/** ROUND: t (default for chords) rounds to integers, nil keeps reals, a number quantizes. */
function pitchOut(m: number, a: Args, c: Ctx, roundDefault: boolean): Value {
  const r = a.round;
  let v: Value;
  if (r === undefined ? roundDefault : r.t === 'true') v = int(Math.round(m));
  else if (r && r.t !== 'nil' && r.t !== 'true') v = numericResult(m, false, r, c);
  else v = float(m);
  if (given(a.name)) {
    const n = toNum(v, c).v;
    const frac = Math.round((n - Math.round(n)) * 100) / 100;
    return sym(noteName(n, c.env.prefs) + (frac ? `(${frac > 0 ? '+' : ''}${frac})` : ''));
  }
  return v;
}

const baseOf = (a: Args, ctx: Ctx) => (given(a.base) ? once(a.base, ctx, 'base').v : 440);

/** Sorted, without 0 (when BLOCK0) and without duplicates (unless DUPLICATES). */
function finishChord(ms: number[], a: Args, c: Ctx, block0: boolean, keepDup: boolean): Value {
  let vals = ms.slice().sort((x, y) => x - y).map((m) => pitchOut(m, a, c, true));
  if (block0) vals = vals.filter((v) => !(v.t === 'int' || v.t === 'float') || v.v !== 0);
  if (!keepDup) vals = vals.filter((v, i) => i === 0 || JSON.stringify(v) !== JSON.stringify(vals[i - 1]));
  return list(vals);
}

const firstNum = (v: Value, c: Ctx, what: string) => toNum(v.t === 'list' ? v.items[0] : v, c, what).v;
const chordNums = (v: Value, c: Ctx, what: string) => (sequenceOf(v) ?? [v]).map((x) => toNum(x, c, what).v);
/** A list or stockpile is one chord; a generator produces a chord (or a pitch) each time. */
const chordSource = (v: Value): Source => (v.t === 'closure' ? v.src : { next: () => v });

define({
  name: 'hz->midi', kind: 'generator', family: 'pitch', params: ['frequency'], keys: { round: undefined, name: undefined, base: undefined },
  summary: 'Frequencies in Hz as (real) MIDI note numbers.',
  impl: (a, ctx) => {
    const s = toSource(a.frequency!); const base = baseOf(a, ctx);
    return closure('hz->midi', (c) => pitchOut(toMidi(pull(s, c, 'frequency').v, base), a, c, false));
  },
});

define({
  name: 'midi->hz', kind: 'generator', family: 'pitch', params: ['note'], keys: { base: undefined },
  summary: 'MIDI note numbers as frequencies in Hz.',
  impl: (a, ctx) => { const s = toSource(a.note!); const base = baseOf(a, ctx); return closure('midi->hz', (c) => float(toHz(pull(s, c, 'note').v, base))); },
});

define({
  name: 'show-midi->hz', kind: 'tool', family: 'pitch', keys: { base: undefined },
  summary: 'A table of every MIDI note number with its frequency.',
  impl: (a, ctx) => { const base = baseOf(a, ctx); return list(Array.from({ length: 128 }, (_, m) => list([int(m), float(toHz(m, base))]))); },
});

define({
  name: 'fm-chord', kind: 'generator', family: 'chords', params: ['c', 'm', 'i'],
  keys: { round: undefined, name: undefined, base: undefined, block0: { t: 'true' }, duplicates: undefined },
  summary: 'A chord of FM sidebands: carrier C with C ± kM for k = 1..I (pitches given and returned as MIDI numbers).',
  impl: (a, ctx) => {
    const cS = toSource(a.c!), mS = toSource(a.m!), iS = toSource(a.i!);
    const base = baseOf(a, ctx);
    return closure('fm-chord', (c) => {
      const C = toHz(firstNum(cS.next(c), c, 'c'), base), M = toHz(firstNum(mS.next(c), c, 'm'), base);
      const I = Math.max(0, Math.round(pull(iS, c, 'i').v));
      const hz = [C];
      for (let k = 1; k <= I; k++) hz.push(C + k * M, Math.abs(C - k * M));
      return finishChord(hz.map((h) => (h === 0 ? 0 : toMidi(h, base))), a, c, given(a.block0), given(a.duplicates));
    });
  },
});

define({
  name: 'ring-modulate-chord', kind: 'generator', family: 'chords', params: ['chord1', 'chord2'],
  keys: { round: undefined, name: undefined, base: undefined, block0: undefined },
  summary: 'Each pitch of CHORD1 ring-modulated by every pitch of CHORD2 (sum and difference frequencies).',
  impl: (a, ctx) => {
    const s1 = chordSource(a.chord1!), s2 = chordSource(a.chord2!);
    const base = baseOf(a, ctx);
    return closure('ring-modulate-chord', (c) => {
      const c1 = chordNums(s1.next(c), c, 'chord1'), c2 = chordNums(s2.next(c), c, 'chord2');
      const ms: number[] = [];
      for (const p of c1) for (const q of c2) {
        const f = toHz(p, base), g = toHz(q, base);
        ms.push(toMidi(f + g, base), f === g ? 0 : toMidi(Math.abs(f - g), base));
      }
      return finishChord(ms, a, c, given(a.block0), false);
    });
  },
});

define({
  name: 'frequency-shift-chord', kind: 'generator', family: 'chords', params: ['chord', 'offset'],
  keys: { round: undefined, name: undefined, base: undefined },
  summary: 'Each pitch of CHORD shifted by OFFSET Hz.',
  impl: (a, ctx) => {
    const s = chordSource(a.chord!), o = toSource(a.offset!);
    const base = baseOf(a, ctx);
    return closure('frequency-shift-chord', (c) => {
      const off = pull(o, c, 'offset').v;
      return list(chordNums(s.next(c), c, 'chord').map((p) => pitchOut(toMidi(Math.abs(toHz(p, base) + off), base), a, c, true)));
    });
  },
});

define({
  name: 'harmonic-chord', kind: 'generator', family: 'chords', params: ['fundamental-pitch', 'harmonics'],
  keys: { number: undefined, round: undefined, name: undefined, distortion: undefined, subharmonic: undefined },
  summary: 'A chord of the given harmonics (or subharmonics) of a fundamental, optionally stretched by DISTORTION.',
  impl: (a, ctx) => {
    const fS = toSource(a['fundamental-pitch']!);
    const hv = a.harmonics!;
    const fixed = sequenceOf(hv);
    const hS: Source = toSource(hv);
    const n = given(a.number) ? Math.round(once(a.number, ctx, 'number').v) : 4;
    const dS = given(a.distortion) ? toSource(a.distortion) : undefined;
    const subS = given(a.subharmonic) ? toSource(a.subharmonic) : undefined;
    return closure('harmonic-chord', (c) => {
      const f0 = toHz(firstNum(fS.next(c), c, 'fundamental-pitch'), 440);
      const d = dS ? pull(dS, c, 'distortion').v : 1;
      const sub = subS ? subS.next(c).t !== 'nil' : false;
      const hs = fixed ? fixed.map((h) => toNum(h, c, 'harmonic').v) : Array.from({ length: n }, () => pull(hS, c, 'harmonics').v);
      return list(hs.map((h) => {
        const ratio = Math.max(1e-9, h) ** d;
        return pitchOut(toMidi(sub ? f0 / ratio : f0 * ratio, 440), a, c, true);
      }));
    });
  },
});

// ---------- rows ----------

define({
  name: 'all-intervals', kind: 'tool', family: 'pitch', params: ['elements'], keys: { number: undefined },
  summary: 'Every ordering of the elements in which each interval between neighbours occurs only once.',
  impl: (a, ctx) => {
    const els = needSequence(a.elements!, 'all-intervals elements');
    const nums = els.map((v) => toNum(v, ctx, 'element').v);
    const limit = given(a.number) ? Math.round(once(a.number, ctx, 'number').v) : 100000;
    const out: Value[] = [];
    const used = new Array(els.length).fill(false);
    const path: number[] = [];
    const ivs = new Set<number>();
    const rec = () => {
      if (out.length >= limit) return;
      if (path.length === els.length) { out.push(list(path.map((i) => els[i]))); return; }
      for (let i = 0; i < els.length && out.length < limit; i++) {
        if (used[i]) continue;
        const iv = path.length ? Math.abs(nums[i] - nums[path[path.length - 1]]) : -1;
        if (iv >= 0 && ivs.has(iv)) continue;
        used[i] = true; path.push(i); if (iv >= 0) ivs.add(iv);
        rec();
        used[i] = false; path.pop(); if (iv >= 0) ivs.delete(iv);
      }
    };
    rec();
    return list(out);
  },
});

const mod12 = (x: number) => ((Math.round(x) % 12) + 12) % 12;

define({
  name: 'invert-stockpile', kind: 'tool', family: 'pitch', params: ['stockpile'],
  summary: 'Each value 0-11 subtracted from 12 (modulo 12).',
  impl: (a, ctx) => list(needSequence(a.stockpile!, 'invert-stockpile').map((v) => (v.t === 'list' ? list(v.items.map((x) => int(mod12(12 - toNum(x, ctx).v)))) : int(mod12(12 - toNum(v, ctx).v))))),
});

define({
  name: 'retrograde-stockpile', kind: 'tool', family: 'pitch', params: ['stockpile'],
  summary: 'The values in reverse order.',
  impl: (a) => list([...needSequence(a.stockpile!, 'retrograde-stockpile')].reverse()),
});

define({
  name: 'pitch-matrix', kind: 'tool', family: 'pitch', params: ['row'], optional: ['factor'],
  summary: 'Transpositions of a row (0-11), one starting on each value of its inversion (or of FACTOR: row, a list or a generator).',
  impl: (a, ctx) => {
    const row = needSequence(a.row!, 'pitch-matrix row');
    const chords = row.some((v) => v.t === 'list');
    const f = a.factor;
    let factors: number[];
    const r0 = chords ? 0 : toNum(row[0], ctx).v;
    if (!given(f) || (f.t === 'sym' && f.name === 'inversion')) {
      if (chords) throw new AcError('a row of chords needs a list or generator as FACTOR');
      factors = row.map((v) => mod12(2 * r0 - toNum(v, ctx).v));
    } else if (f.t === 'sym' && f.name === 'row') {
      if (chords) throw new AcError('a row of chords needs a list or generator as FACTOR');
      factors = row.map((v) => toNum(v, ctx).v);
    } else if (f.t === 'closure') {
      factors = row.map(() => pull(f.src, ctx, 'factor').v);
    } else factors = needSequence(f, 'factor').map((v) => toNum(v, ctx).v);
    const tr = (v: Value, k: number): Value => (v.t === 'list' ? list(v.items.map((x) => tr(x, k))) : int(mod12(toNum(v, ctx).v + k)));
    return list(factors.map((fk) => list(row.map((v) => tr(v, fk - r0)))));
  },
});
