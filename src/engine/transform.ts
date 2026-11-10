// The Transform and Filter methods: applying transformers and filters to the events
// of a made section (or the values of a stockpile).
//
// A section is a list of events (notes; a chord is one event with a list of pitches).
// Parameters:
//   pitch, velocity, channel, duration  -- values of each event
//   tempo    -- the time to the next event; transforming it moves the following events
//               and scales the event's duration by the same ratio (stretch 2 = half speed)
//   attack   -- the time to the next event, without touching durations
//   start-time, rhythm -- read-only, for conditions (rhythm = time to the next event)

import type { Ctx } from './context.js';
import { AcError } from './errors.js';
import { apply } from './eval.js';
import type { Note, SectionOutput } from './sections/types.js';
import { type ObjV, type Value, float, int, list, print, truthy, typeName } from './values.js';

export type Param = 'pitch' | 'velocity' | 'channel' | 'duration' | 'tempo' | 'attack' | 'start-time' | 'rhythm' | 'whatever';

export const TRANSFORM_PARAMS: Param[] = ['pitch', 'tempo', 'attack', 'duration', 'velocity', 'channel'];

export interface Pos {
  /** 0-based index of the value (event) being transformed */
  i: number;
  /** how many values (events) there are */
  n: number;
  /** the events, when transforming a section */
  evs?: Note[];
  param?: Param;
}

export interface Transformer {
  name: string;
  /** Transform one value: a number, or a chord (list) unless chordAware is false (then per pitch). */
  value?: (x: Value, pos: Pos, c: Ctx) => Value;
  /** If true, value() receives chords whole; otherwise each pitch of a chord separately. */
  chordAware?: boolean;
  /** A transformer for WHATEVER that changes a section as a whole. */
  section?: (s: Sec, c: Ctx) => void;
}

/** A section being transformed: its events and total duration (ms). */
export interface Sec { evs: Note[]; duration: number }

export const transformer = (t: Transformer): ObjV => ({ t: 'obj', name: t.name, kind: 'transformer', data: t });

/** A transformer value from a transformer object or any function of one argument. */
export function toTransformer(v: Value, what = 'transformer'): Transformer {
  if (v.t === 'obj' && v.kind === 'transformer') return v.data as Transformer;
  if (v.t === 'fn' || v.t === 'sym') return { name: v.t === 'fn' ? v.name : v.name, value: (x, _p, c) => apply(v, [x], c) };
  throw new AcError(`${what} should be a transformer such as (transpose 12), got ${typeName(v)} ${print(v)}`);
}

export const numValue = (x: number): Value => (Number.isInteger(x) ? int(x) : float(x));

/** Apply a transformer to one value, mapping over a chord unless the transformer wants it whole. */
export function applyValue(t: Transformer, x: Value, pos: Pos, c: Ctx): Value {
  if (!t.value) throw new AcError(`${t.name} changes a whole section: use it in the Whatever field`);
  if (x.t === 'list' && !t.chordAware) return list(x.items.map((y) => applyValue(t, y, pos, c)));
  return t.value(x, pos, c);
}

// ---------- reading and writing event parameters ----------

export function normParam(v: Value, what = 'parameter'): Param {
  const name = v.t === 'sym' || v.t === 'kw' ? v.name : v.t === 'str' ? v.v.toLowerCase() : '';
  const p = name === 'attacks' ? 'attack' : name;
  if (['pitch', 'velocity', 'channel', 'duration', 'tempo', 'attack', 'start-time', 'rhythm', 'whatever'].includes(p)) return p as Param;
  throw new AcError(`${what} should be pitch, velocity, channel, duration, tempo, attack, start-time or rhythm; got ${print(v)}`);
}

/** Time from each event to the next (the last one: to the end of the section). */
export function interOnsets(s: Sec): number[] {
  return s.evs.map((e, i) => (i + 1 < s.evs.length ? s.evs[i + 1].start - e.start : Math.max(0, s.duration - e.start)));
}

export function getParam(s: Sec, i: number, p: Param, iois?: number[]): Value {
  const e = s.evs[i];
  switch (p) {
    case 'pitch': return Array.isArray(e.pitch) ? list(e.pitch.map(numValue)) : numValue(e.pitch);
    case 'velocity': return int(e.vel);
    case 'channel': return int(e.ch);
    case 'duration': return numValue(e.dur);
    case 'start-time': return numValue(e.start);
    case 'tempo': case 'attack': case 'rhythm': return numValue((iois ?? interOnsets(s))[i]);
    case 'whatever': return getParam(s, i, 'pitch');
  }
}

function asNumber(v: Value, what: string): number {
  if (v.t === 'int' || v.t === 'float') return v.v;
  throw new AcError(`a transformed ${what} should be a number, got ${typeName(v)} ${print(v)}`);
}

function setParam(e: Note, p: Param, v: Value) {
  switch (p) {
    case 'pitch':
      if (v.t === 'list') e.pitch = v.items.map((x) => asNumber(x, 'pitch'));
      else if (v.t === 'nil') e.pitch = [];
      else e.pitch = asNumber(v, 'pitch');
      return;
    case 'velocity': e.vel = Math.max(0, Math.min(127, Math.round(asNumber(v, 'velocity')))); return;
    case 'channel': e.ch = Math.max(1, Math.min(16, Math.round(asNumber(v, 'channel')))); return;
    case 'duration': e.dur = Math.max(0, asNumber(v, 'duration')); return;
    default: throw new AcError(`${p} cannot be set this way`);
  }
}

/**
 * Transform one parameter of every event (or of the events where SELECT is true).
 * Tempo and attack change the times between events and move later events.
 */
export function transformParam(s: Sec, p: Param, t: Transformer, c: Ctx, select?: boolean[]) {
  if (p === 'whatever') {
    if (!t.section) throw new AcError(`${t.name} transforms a value: put it in the field of the parameter it should change (pitch, tempo ...)`);
    t.section(s, c);
    return;
  }
  if (p === 'start-time' || p === 'rhythm') throw new AcError(`${p} can be tested but not transformed; transform tempo or attack instead`);
  const n = s.evs.length;
  if (p === 'tempo' || p === 'attack') {
    const iois = interOnsets(s);
    const next = iois.map((d, i) => {
      if (select && !select[i]) return d;
      return Math.max(0, asNumber(applyValue(t, numValue(d), { i, n, evs: s.evs, param: p }, c), p));
    });
    if (p === 'tempo') s.evs.forEach((e, i) => { if (iois[i] > 0 && next[i] !== iois[i]) e.dur *= next[i] / iois[i]; });
    let at = s.evs[0]?.start ?? 0;
    s.evs.forEach((e, i) => { e.start = at; at += next[i]; });
    s.duration = n ? at : s.duration;
    return;
  }
  s.evs.forEach((e, i) => {
    if (select && !select[i]) return;
    setParam(e, p, applyValue(t, getParam(s, i, p), { i, n, evs: s.evs, param: p }, c));
  });
}

// ---------- the Transform method ----------

export type TransformFields = Partial<Record<Param, Value>>;

/** The order the fields are applied in: whatever first (it often tests the original values). */
const ORDER: Param[] = ['whatever', 'pitch', 'tempo', 'attack', 'duration', 'velocity', 'channel'];

export function copySection(sec: SectionOutput): Sec {
  return { evs: sec.notes.map((e) => ({ ...e, pitch: Array.isArray(e.pitch) ? [...e.pitch] : e.pitch })), duration: sec.duration };
}

export function finishSection(s: Sec, from: SectionOutput): SectionOutput {
  const evs = [...s.evs].sort((a, b) => a.start - b.start || a.ch - b.ch);
  const end = evs.reduce((m, e) => Math.max(m, e.start + e.dur), 0);
  return { notes: evs, duration: Math.max(s.duration, end), count: evs.length, clock: from.clock, ...(from.ctrl ? { ctrl: from.ctrl.map((c) => ({ ...c })) } : {}) };
}

export function transformSection(sec: SectionOutput, fields: TransformFields, c: Ctx): SectionOutput {
  const s = copySection(sec);
  for (const p of ORDER) {
    const v = fields[p];
    if (!v || v.t === 'nil') continue;
    try { transformParam(s, p, toTransformer(v), c); } catch (e) {
      if (e instanceof AcError && !e.field) e.field = p === 'attack' ? 'attacks' : p;
      throw e;
    }
  }
  return finishSection(s, sec);
}

/** Transform the values of a stockpile or list: every non-empty field applies in turn. */
export function transformValues(values: Value[], fields: TransformFields, c: Ctx): Value[] {
  let out = values;
  for (const p of ORDER) {
    const v = fields[p];
    if (!v || v.t === 'nil') continue;
    const t = toTransformer(v);
    out = out.map((x, i) => applyValue(t, x, { i, n: out.length }, c));
  }
  return out;
}

// ---------- the Filter method ----------

/** A filter for whole sections: decides which events stay. */
export interface SectionFilter { name: string; keep: (s: Sec, c: Ctx) => boolean[] }
export const sectionFilter = (f: SectionFilter): ObjV => ({ t: 'obj', name: f.name, kind: 'section-filter', data: f });

/** Does value X pass FILTER (a predicate function)? Chords pass if any pitch passes. */
export function passes(filter: Value, x: Value, c: Ctx): boolean {
  if (x.t === 'list') return x.items.some((y) => passes(filter, y, c));
  return truthy(apply(filter, [x], c));
}

/** Which events pass a filter applied to parameter P. */
export function keepMask(s: Sec, filter: Value, p: Param, c: Ctx): boolean[] {
  if (filter.t === 'obj' && filter.kind === 'section-filter') return (filter.data as SectionFilter).keep(s, c);
  if (filter.t !== 'fn' && filter.t !== 'sym') throw new AcError(`expected a filter such as (low-pass 60), got ${typeName(filter)} ${print(filter)}`);
  const iois = interOnsets(s);
  return s.evs.map((_, i) => passes(filter, getParam(s, i, p === 'whatever' ? 'pitch' : p, iois), c));
}

/**
 * Remove the events that don't pass. With LEAVE-GAPS the others keep their times;
 * without, later events move earlier to close each hole.
 */
export function filterSection(sec: SectionOutput, filter: Value, p: Param, leaveGaps: boolean, c: Ctx): SectionOutput {
  const s = copySection(sec);
  // A pitch filter on chords keeps the pitches that pass.
  if (p === 'pitch' && !(filter.t === 'obj' && filter.kind === 'section-filter')) {
    for (const e of s.evs) if (Array.isArray(e.pitch)) e.pitch = e.pitch.filter((x) => passes(filter, numValue(x), c));
  }
  const keep = keepMask(s, filter, p, c);
  const iois = interOnsets(s);
  const evs: Note[] = [];
  let shift = 0;
  s.evs.forEach((e, i) => {
    const kept = keep[i] && !(Array.isArray(e.pitch) && e.pitch.length === 0 && Array.isArray(sec.notes[i]?.pitch) && (sec.notes[i].pitch as number[]).length > 0);
    if (kept) evs.push({ ...e, start: e.start - shift });
    else if (!leaveGaps) shift += iois[i];
  });
  return finishSection({ evs, duration: s.duration - shift }, sec);
}

export function filterValues(values: Value[], filter: Value, c: Ctx): Value[] {
  if (filter.t === 'obj' && filter.kind === 'section-filter') {
    const s: Sec = { evs: values.map((v, i) => ({ start: i, dur: 1, pitch: v.t === 'int' || v.t === 'float' ? v.v : 0, vel: 64, ch: 1 })), duration: values.length };
    const keep = (filter.data as SectionFilter).keep(s, c);
    return values.filter((_, i) => keep[i]);
  }
  return values.filter((v) => passes(filter, v, c));
}
