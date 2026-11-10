// Note structures (a-note, a-rest, a-delay, in-sequence, in-parallel) and the sections
// made from them: a structured section (one structure) and a note section (a number of
// structures from a generator, one after another).

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { numericResult } from '../numeric.js';
import { closure, sectionItems, sequenceOf, toNum, toSource } from '../source.js';
import { type ObjV, type Value, int, list, print } from '../values.js';
import { evalField, inField, MAX_EVENTS, oneValue } from './data.js';
import type { Note, SectionOutput } from './types.js';

export type NS =
  | { k: 'note'; rhythm: number; pitch: number | number[]; vel: number; ch: number }
  | { k: 'rest'; rhythm: number }
  | { k: 'delay'; ms: number }
  | { k: 'seq'; items: NS[] }
  | { k: 'par'; items: NS[] }
  | { k: 'section'; name: string; section: SectionOutput };

const fmt = (x: number) => print(numericResult(x, Number.isInteger(x)));

export function nsText(n: NS): string {
  switch (n.k) {
    case 'note': return `(a-note ${fmt(n.rhythm)} ${Array.isArray(n.pitch) ? `(${n.pitch.map(fmt).join(' ')})` : fmt(n.pitch)} ${n.vel} ${n.ch})`;
    case 'rest': return `(a-rest ${fmt(n.rhythm)})`;
    case 'delay': return `(a-delay ${fmt(n.ms)})`;
    case 'seq': return `(in-sequence ${n.items.map(nsText).join(' ')})`;
    case 'par': return `(in-parallel ${n.items.map(nsText).join(' ')})`;
    case 'section': return n.name;
  }
}

/** A note structure as a value. Sequences and parallels are collections of their parts. */
export function nsValue(n: NS): ObjV {
  const text = nsText(n);
  const data: { ns: NS; values?: Value[] } = { ns: n };
  if (n.k === 'seq' || n.k === 'par') data.values = n.items.map(nsValue);
  return { t: 'obj', name: text.length > 200 ? text.slice(0, 197) + '...' : text, kind: 'structure', data };
}

export const isStructure = (v: Value): v is ObjV => v.t === 'obj' && v.kind === 'structure';

/** A note structure from a value: a structure, a section, or a note written as a list (rhythm pitch velocity channel). */
export function toNS(v: Value, ctx: Ctx, what = 'note structure'): NS {
  if (v.t === 'obj' && v.kind === 'structure') return (v.data as { ns: NS }).ns;
  if (v.t === 'sym') {
    const o = ctx.env.getObject(v.name);
    if (o) return toNS(o, ctx, what);
  }
  if (v.t === 'obj' && v.kind === 'section') return { k: 'section', name: v.name, section: (v.data as { section: SectionOutput }).section };
  throw new AcError(`${what} should be a note structure (a-note, a-rest, a-delay, in-sequence, in-parallel) or a section, got ${print(v)}`);
}

const num = (v: Value, ctx: Ctx, what: string) => toNum(v, ctx, what).v;

function pitchOf(v: Value, ctx: Ctx): number | number[] {
  const one = (x: Value) => {
    const p = num(x, ctx, 'pitch');
    if (p < 0 || p > 127) throw new AcError(`pitch ${p} is outside 0-127`);
    return p;
  };
  if (v.t === 'list') {
    if (!v.items.length) throw new AcError('a chord needs at least one pitch');
    return v.items.map(one);
  }
  return one(v);
}

export function makeNote(r: Value, p: Value, v: Value, c: Value, ctx: Ctx): NS {
  const rhythm = num(r, ctx, 'rhythm');
  if (!(rhythm > 0)) throw new AcError(`a note's rhythm should be above 0, got ${rhythm} (use a-rest for rests)`);
  const vel = Math.round(num(v, ctx, 'velocity')), ch = Math.round(num(c, ctx, 'channel'));
  if (vel < 0 || vel > 127) throw new AcError(`velocity ${vel} is outside 0-127`);
  if (ch < 1 || ch > 16) throw new AcError(`channel ${ch} is outside 1-16`);
  return { k: 'note', rhythm, pitch: pitchOf(p, ctx), vel, ch };
}

define({
  name: 'a-note', kind: 'tool', family: 'rhythm', params: ['rhythm', 'pitch', 'velocity', 'channel'],
  summary: 'A note: RHYTHM in clock units, PITCH (or a list for a chord), VELOCITY and CHANNEL.',
  impl: (a, ctx) => nsValue(makeNote(a.rhythm!, a.pitch!, a.velocity!, a.channel!, ctx)),
});

define({
  name: 'a-rest', kind: 'tool', family: 'rhythm', params: ['rhythm'],
  summary: 'A rest of RHYTHM clock units.',
  impl: (a, ctx) => {
    const r = Math.abs(num(a.rhythm!, ctx, 'rhythm'));
    return nsValue({ k: 'rest', rhythm: r });
  },
});

define({
  name: 'a-delay', kind: 'tool', family: 'rhythm', params: ['time-in-milliseconds'],
  summary: 'A wait of a number of milliseconds, whatever the clock.',
  impl: (a, ctx) => {
    const ms = num(a['time-in-milliseconds']!, ctx, 'time');
    if (ms < 0) throw new AcError('a delay cannot be negative');
    return nsValue({ k: 'delay', ms });
  },
});

define({
  name: 'in-sequence', kind: 'tool', family: 'rhythm', rest: 'structures',
  summary: 'Note structures (or sections) one after another.',
  impl: (a, ctx) => nsValue({ k: 'seq', items: (a.rest ?? []).map((v, i) => toNS(v, ctx, `structure ${i + 1}`)) }),
});

define({
  name: 'in-parallel', kind: 'tool', family: 'rhythm', rest: 'structures',
  summary: 'Note structures (or sections) starting together.',
  impl: (a, ctx) => nsValue({ k: 'par', items: (a.rest ?? []).map((v, i) => toNS(v, ctx, `structure ${i + 1}`)) }),
});

define({
  name: 'create-sequence', kind: 'tool', family: 'rhythm', params: ['n', 'generator'],
  summary: 'An in-sequence of N structures (or sections) chosen or made by GENERATOR.',
  impl: (a, ctx) => {
    const n = Math.round(num(a.n!, ctx, 'n')), g = toSource(a.generator!);
    return nsValue({ k: 'seq', items: Array.from({ length: n }, (_, i) => toNS(g.next(ctx), ctx, `value ${i + 1}`)) });
  },
});

define({
  name: 'create', kind: 'tool', family: 'lists', params: ['type', 'number', 'generator'],
  summary: "NUMBER values from GENERATOR as a 'list, 'vector or 'sequence (a note structure).",
  impl: (a, ctx) => {
    const t = a.type!.t === 'sym' ? a.type!.name : '';
    const n = Math.round(num(a.number!, ctx, 'number')), g = toSource(a.generator!);
    const vals = Array.from({ length: n }, () => g.next(ctx));
    if (t === 'list' || t === 'vector') return list(vals);
    if (t === 'sequence' || t === 'some-sequence') return nsValue({ k: 'seq', items: vals.map((v) => toNS(v, ctx)) });
    throw new AcError(`create: no method for ${print(a.type!)}; use 'list, 'vector or 'sequence`);
  },
});

define({
  name: 'make-note-function', kind: 'generator', family: 'rhythm', params: ['duration-object', 'pitch-object', 'velocity-object', 'channel-object'],
  summary: 'A generator of notes for a note section, each parameter a value, list or generator.',
  impl: (a) => {
    const [r, p, v, c] = [a['duration-object']!, a['pitch-object']!, a['velocity-object']!, a['channel-object']!].map(toSource);
    return closure('make-note-function', (ctx) => nsValue(makeNote(r.next(ctx), p.next(ctx), v.next(ctx), c.next(ctx), ctx)));
  },
});

// Selectors on notes (also used as derive-transition-table keys).
const noteOf = (v: Value, ctx: Ctx, who: string) => {
  const n = toNS(v, ctx, who);
  if (n.k !== 'note') throw new AcError(`${who} needs a note (a-note ...), got ${nsText(n)}`);
  return n;
};
const pitchVal = (p: number | number[]) => (Array.isArray(p) ? list(p.map((x) => numericResult(x, Number.isInteger(x)))) : numericResult(p, Number.isInteger(p)));
export const NOTE_SELECTORS: Record<string, (v: Value, ctx: Ctx) => Value> = {
  'note-pitch': (v, ctx) => pitchVal(noteOf(v, ctx, 'note-pitch').pitch),
  'note-rhythm': (v, ctx) => numericResult(noteOf(v, ctx, 'note-rhythm').rhythm, Number.isInteger(noteOf(v, ctx, 'note-rhythm').rhythm)),
  'note-velocity': (v, ctx) => int(noteOf(v, ctx, 'note-velocity').vel),
  'note-channel': (v, ctx) => int(noteOf(v, ctx, 'note-channel').ch),
};
define({
  name: 'note-channel', kind: 'tool', family: 'lists', params: ['note'],
  summary: 'The channel of a note.',
  impl: (a, ctx) => NOTE_SELECTORS['note-channel'](a.note!, ctx),
});

// ---------- rendering ----------

/** The notes of a structure at a clock (ms per rhythm unit), starting at 0, and its length. */
export function renderNS(n: NS, clock: number, out: Note[] = [], at = 0): number {
  if (out.length > MAX_EVENTS) throw new AcError(`more than ${MAX_EVENTS} notes`);
  switch (n.k) {
    case 'note': {
      const d = n.rhythm * clock;
      out.push({ start: at, dur: d, pitch: n.pitch, vel: n.vel, ch: n.ch });
      return d;
    }
    case 'rest': return n.rhythm * clock;
    case 'delay': return n.ms;
    case 'seq': { let t = 0; for (const x of n.items) t += renderNS(x, clock, out, at + t); return t; }
    case 'par': { let m = 0; for (const x of n.items) m = Math.max(m, renderNS(x, clock, out, at)); return m; }
    case 'section': {
      for (const x of n.section.notes) out.push({ ...x, pitch: Array.isArray(x.pitch) ? [...x.pitch] : x.pitch, start: at + x.start });
      return n.section.duration;
    }
  }
}

/** Number of events (notes and rests) in a structure, as a section counts them. */
function countNS(n: NS): number {
  switch (n.k) {
    case 'note': case 'rest': case 'delay': return 1;
    case 'seq': case 'par': return n.items.reduce((s, x) => s + countNS(x), 0);
    case 'section': return n.section.count;
  }
}

function clockOf(text: string, ctx: Ctx): number {
  return inField('clock', () => {
    const c = toNum(oneValue(evalField('clock', text, ctx), ctx), ctx, 'clock').v;
    if (!(c > 0)) throw new AcError(`clock must be a positive number of milliseconds, got ${c}`);
    return c;
  });
}

function finish(items: NS[], clock: number, delayMs: number): SectionOutput {
  const notes: Note[] = [];
  let t = delayMs;
  for (const x of items) t += renderNS(x, clock, notes, t);
  notes.sort((x, y) => x.start - y.start);
  return { notes, duration: t, count: items.reduce((s, x) => s + countNS(x), 0), clock };
}

export interface StructuredInput { clock: string; structure: string }
export interface NoteSectionInput { clock: string; number: string; notes: string; delay?: string }

export function makeStructuredSection(input: StructuredInput, ctx: Ctx): SectionOutput {
  const clock = clockOf(input.clock, ctx);
  const ns = inField('structure', () => {
    const v = evalField('structure', input.structure, ctx);
    const x = v.t === 'closure' ? v.src.next(ctx) : v;
    // A list of structures (e.g. from extract 'note) plays in sequence.
    if (x.t === 'list') return { k: 'seq', items: x.items.map((y, i) => toNS(y, ctx, `structure ${i + 1}`)) } as NS;
    return toNS(x, ctx, 'the structure');
  });
  return finish([ns], clock, 0);
}

export function makeNoteSection(input: NoteSectionInput, ctx: Ctx): SectionOutput {
  const clock = clockOf(input.clock, ctx);
  // A count, or (until-time seconds): structures until the section is that long.
  let untilMs: number | undefined;
  const n = inField('number', () => {
    const v = evalField('number', input.number, ctx);
    if (v.t === 'obj' && v.kind === 'until-time') { untilMs = (v.data as { seconds: number }).seconds * 1000; return undefined; }
    const k = Math.round(toNum(oneValue(v, ctx), ctx, 'number').v);
    if (k < 0) throw new AcError('number must not be negative');
    if (k > MAX_EVENTS) throw new AcError(`number ${k} is more than the limit of ${MAX_EVENTS}`);
    return k;
  });
  if (n !== undefined) ctx.fromNumber = n;
  const items = inField('notes', () => {
    const src = toSource(evalField('notes', input.notes, ctx));
    const out: NS[] = [];
    if (n !== undefined) for (let i = 0; i < n; i++) out.push(toNS(src.next(ctx), ctx, `note ${i + 1}`));
    else {
      let t = 0;
      while (t < untilMs!) {
        if (out.length >= MAX_EVENTS) throw new AcError(`until-time needs more than ${MAX_EVENTS} notes`);
        const ns = toNS(src.next(ctx), ctx, `note ${out.length + 1}`);
        const len = renderNS(ns, clock, []);
        if (len <= 0) throw new AcError('until-time: the notes take no time, so the time is never reached');
        t += len;
        out.push(ns);
      }
      ctx.fromNumber = out.length;
    }
    return out;
  });
  const delayMs = inField('delay', () => {
    if (!input.delay || !input.delay.trim()) return 0;
    const d = toNum(oneValue(evalField('delay', input.delay, ctx), ctx), ctx, 'delay').v;
    if (d < 0) throw new AcError('delay must not be negative');
    return d * 1000;
  });
  return finish(items, clock, delayMs);
}

/** The notes of a section as a sequence of a-notes and a-rests at its clock (for get-stockpile). */
export function sectionToNS(s: SectionOutput): NS[] {
  const clock = s.clock ?? 1;
  const out: NS[] = [];
  let t = 0;
  for (const n of s.notes) {
    if (n.start > t + 1e-6) out.push({ k: 'rest', rhythm: round3((n.start - t) / clock) });
    out.push({ k: 'note', rhythm: round3(n.dur / clock), pitch: n.pitch, vel: n.vel, ch: n.ch });
    t = Math.max(t, n.start + n.dur);
  }
  return out;
}
const round3 = (x: number) => Math.round(x * 1000) / 1000;

void sequenceOf;

// ---------- tools on sections and structures ----------

import { defineSpecial, evaluate } from '../eval.js';
import { lookupFn } from '../define.js';
import { readOne } from '../reader.js';
import { makeDataSection } from './data.js';
import { resolveObject } from '../lib/masks.js';
import { given, once } from '../lib/util.js';
import { NIL, float, sym, str } from '../values.js';

function sectionArg(v: Value, ctx: Ctx, who: string): { name: string; section: SectionOutput } {
  const o = resolveObject(v, ctx);
  if (o.t === 'obj' && o.kind === 'section') return { name: o.name, section: (o.data as { section: SectionOutput }).section };
  throw new AcError(`${who} needs a section, got ${print(v)}`);
}

/** Notes that start together joined in one chord with the longest duration. */
export function chordsTogether(s: SectionOutput): Note[] {
  const groups = new Map<number, Note>();
  for (const n of s.notes) {
    const g = groups.get(n.start);
    const ps = (x: number | number[]) => (Array.isArray(x) ? x : [x]);
    if (!g) { groups.set(n.start, { ...n, pitch: Array.isArray(n.pitch) ? [...n.pitch] : n.pitch }); continue; }
    const all = [...new Set([...ps(g.pitch), ...ps(n.pitch)])].sort((x, y) => x - y);
    g.pitch = all.length === 1 ? all[0] : all;
    g.dur = Math.max(g.dur, n.dur);
  }
  return [...groups.values()].sort((x, y) => x.start - y.start);
}

define({
  name: 'simplify-chords', kind: 'tool', family: 'chords', params: ['section'],
  summary: 'The notes of SECTION as a list of notes, those starting together joined in one chord (longest duration, in ms).',
  impl: (a, ctx) => {
    const { section } = sectionArg(a.section!, ctx, 'simplify-chords');
    return list(chordsTogether(section).map((n) => nsValue({ k: 'note', rhythm: n.dur, pitch: n.pitch, vel: n.vel, ch: n.ch })));
  },
});

/** Set by objects.ts: replace the notes of a made section (adjust-internal-representation). */
export const sectionEditor: { edit?: (env: Ctx['env'], name: string, notes: Note[]) => void } = {};

define({
  name: 'adjust-internal-representation', kind: 'tool', family: 'chords', params: ['section'],
  summary: 'Changes a made section so that notes starting together become one chord (longest duration). Cannot be undone.',
  impl: (a, ctx) => {
    const { name, section } = sectionArg(a.section!, ctx, 'adjust-internal-representation');
    const notes = chordsTogether(section);
    if (!sectionEditor.edit) throw new AcError('sections cannot be edited here');
    sectionEditor.edit(ctx.env, name, notes);
    return str(`${name}: ${section.notes.length} notes became ${notes.length}`);
  },
});

/** The part of a section between two times (ms), moved to start at 0. */
function piece(s: SectionOutput, from: number, to: number, name: string): NS {
  const notes = s.notes.filter((n) => n.start >= from && n.start < to).map((n) => ({ ...n, start: n.start - from }));
  return { k: 'section', name, section: { notes, duration: to - from, count: notes.length, clock: s.clock } };
}

define({
  name: 'insert-to-section', kind: 'tool', family: 'rhythm', params: ['section-to-modify', 'times', 'sections'], keys: { margin: int(0) },
  summary: 'A structure: SECTION-TO-MODIFY with SECTIONS inserted at TIMES (ms), where a note starts (within MARGIN).',
  impl: (a, ctx) => {
    const { name, section } = sectionArg(a['section-to-modify']!, ctx, 'insert-to-section');
    const margin = toNum(a.margin!, ctx, 'margin').v;
    const tv = a.times!;
    const times = [...new Set((sequenceOf(tv) ?? [tv.t === 'closure' ? tv.src.next(ctx) : tv]).map((v) => toNum(v, ctx, 'time').v))].sort((x, y) => x - y);
    const sv = a.sections!;
    const ins = sv.t === 'obj' && sv.kind === 'section' ? { next: () => sv } : toSource(sv);
    const parts: NS[] = [];
    let from = 0;
    for (const t of times) {
      const at = section.notes.find((n) => n.start >= t && n.start <= t + margin && n.start >= from);
      if (!at) continue;
      parts.push(piece(section, from, at.start, name));
      parts.push(toNS(ins.next(ctx), ctx, 'section to insert'));
      from = at.start;
    }
    parts.push(piece(section, from, section.duration, name));
    return nsValue({ k: 'seq', items: parts.filter((p) => !(p.k === 'section' && p.section.duration <= 0 && !p.section.notes.length)) });
  },
});

define({
  name: 'get-stockpile', kind: 'tool', family: 'lists', params: ['object'],
  summary: 'The values of an object: a stockpile, the notes of a section or structure, the points of a shape, a controller\'s values so far.',
  impl: (a, ctx) => {
    const o = resolveObject(a.object!, ctx);
    if (o.t === 'obj') {
      const d = o.data as { values?: Value[]; points?: number[]; section?: SectionOutput; ns?: NS; state?: { history: Value[] }; top?: number[]; bottom?: number[] };
      if (o.kind === 'section' && d.section) return list(sectionToNS(d.section).filter((n) => n.k === 'note').map(nsValue));
      if (o.kind === 'structure' && d.ns) return d.values ? list(d.values) : list([o]);
      if (d.state) return list([...d.state.history]);
      if (d.values) return list([...d.values]);
      if (d.points) return list(d.points.map((p) => numericResult(p, Number.isInteger(p))));
      if (d.top && d.bottom) return list([list(d.top.map((p) => numericResult(p, Number.isInteger(p)))), list(d.bottom.map((p) => numericResult(p, Number.isInteger(p))))]);
    }
    if (o.t === 'list') return o;
    throw new AcError(`get-stockpile: no values in ${print(a.object!)}`);
  },
});

define({
  name: 'mingle', kind: 'tool', family: 'lists', rest: 'stockpiles',
  summary: 'Lists, stockpiles or the notes of sections interleaved; with numbers before each, that many at a time.',
  impl: (a, ctx) => {
    const args = a.rest ?? [];
    const seqOf = (v: Value): Value[] => {
      const o = resolveObject(v, ctx);
      if (o.t === 'obj' && o.kind === 'section') return sectionToNS((o.data as { section: SectionOutput }).section).filter((n) => n.k === 'note').map(nsValue);
      const s = sequenceOf(o);
      if (!s) throw new AcError(`mingle: ${print(v)} is not a list, stockpile or section`);
      return s;
    };
    const counted = args.length >= 2 && (isNumLike(args[0]) || args[0].t === 'closure');
    const groups = counted
      ? Array.from({ length: Math.floor(args.length / 2) }, (_, i) => ({ n: toSource(args[2 * i]), items: [...seqOf(args[2 * i + 1])] }))
      : args.map((v) => ({ n: undefined as ReturnType<typeof toSource> | undefined, items: [...seqOf(v)] }));
    if (counted && args.length % 2) throw new AcError('mingle with numbers needs a number before every stockpile');
    const out: Value[] = [];
    while (groups.some((g) => g.items.length)) {
      for (const g of groups) {
        const k = g.n ? Math.max(0, Math.round(toNum(g.n.next(ctx), ctx, 'number').v)) : 1;
        out.push(...g.items.splice(0, k));
      }
      if (out.length > MAX_EVENTS * 10) break;
    }
    return list(out);
  },
});
const isNumLike = (v: Value) => v.t === 'int' || v.t === 'float';

define({
  name: 'interpolate-chords', kind: 'generator', family: 'chords', params: ['chord1', 'chord2', 'number-of-steps'],
  keys: { exponential: undefined, round: { t: 'true' }, name: undefined, conversion: undefined },
  summary: 'CHORD1 changing note by note into CHORD2 over NUMBER-OF-STEPS chords.',
  impl: (a, ctx) => {
    const ch = (v: Value, w: string) => {
      const x = v.t === 'closure' ? v.src.next(ctx) : v;
      return (sequenceOf(x) ?? [x]).map((p) => toNum(p, ctx, w).v);
    };
    const c1 = ch(a.chord1!, 'chord1'), c2 = ch(a.chord2!, 'chord2');
    if (c1.length !== c2.length) throw new AcError('interpolate-chords needs chords of the same size');
    const n = Math.max(2, Math.round(once(a['number-of-steps']!, ctx, 'number-of-steps').v));
    const expo = given(a.exponential), r = a.round!, names = given(a.name);
    let i = 0;
    return closure('interpolate-chords', (c) => {
      const t = Math.min(i++, n - 1) / (n - 1);
      const ps = c1.map((p, k) => (expo ? p * Math.pow(c2[k] / p, t) : p + (c2[k] - p) * t));
      const vals = ps.map((p) => (r.t === 'nil' ? float(p) : numericResult(p, r.t === 'true', r, c)));
      if (!names) return list(vals);
      return list(vals.map((v) => {
        const p = toNum(v, c, 'pitch').v;
        if (Number.isInteger(p)) return sym(nameOf(p, c));
        const base = Math.floor(p);
        return sym(`${nameOf(base, c)}+${Math.round((p - base) * 100)}`);
      }));
    }, () => { i = 0; });
  },
});
import { noteName } from '../symbols.js';
const nameOf = (p: number, c: Ctx) => noteName(p, c.env.prefs);

define({
  name: 'positive-negative', kind: 'generator', family: 'series', params: ['value'], keys: { pos: int(1), neg: int(1) },
  summary: 'Each value from VALUE POS times, then negated NEG times.',
  impl: (a) => {
    const v = toSource(a.value!), ps = toSource(a.pos!), ns = toSource(a.neg!);
    let queue: Value[] = [];
    return closure('positive-negative', (c) => {
      if (!queue.length) {
        const x = toNum(v.next(c), c, 'value');
        const p = Math.max(0, Math.round(toNum(ps.next(c), c, 'pos').v)), q = Math.max(0, Math.round(toNum(ns.next(c), c, 'neg').v));
        const plus = numericResult(Math.abs(x.v), x.isInt), minus = numericResult(-Math.abs(x.v), x.isInt);
        queue = [...Array(p).fill(plus), ...Array(q).fill(minus)];
        if (!queue.length) queue = [plus];
      }
      return queue.shift()!;
    }, () => { queue = []; });
  },
});

// A section is a collection of its notes for random-choice and the like.
const itemCache = new WeakMap<object, Value[]>();
sectionItems.of = (v) => {
  const d = (v as ObjV).data as { section: SectionOutput };
  let items = itemCache.get(d.section);
  if (!items) { items = sectionToNS(d.section).filter((n) => n.k === 'note').map(nsValue); itemCache.set(d.section, items); }
  return items;
};

// ---------- chaotic notes ----------

define({
  name: 'assign-to', kind: 'tool', family: 'chaos', params: ['parameter', 'low', 'high'],
  summary: "For chaotic-notes: map a dimension to 'pitch, 'rhythm, 'velocity or 'channel between LOW and HIGH.",
  impl: (a) => list([a.parameter!, a.low!, a.high!]),
});

const CHAOS_DEFAULTS = [['pitch', 48, 84, true], ['rhythm', 1.0, 3, false], ['velocity', 50, 90, true]] as const;

defineSpecial('chaotic-notes', (form, ctx, scope) => {
  const keys: Record<string, Value> = {};
  for (let i = 1; i < form.items.length; i += 2) {
    const k = form.items[i];
    if (k.t !== 'kw') throw new AcError(`chaotic-notes: expected a keyword, got ${print(k)}`);
    keys[k.name] = evaluate(form.items[i + 1] ?? NIL, ctx, scope);
  }
  const known = ['function', 'number', 'x', 'y', 'z', 'rhythm', 'pitch', 'velocity', 'channel', 'plot', 'defaults'];
  for (const k of Object.keys(keys)) if (!known.includes(k)) throw new AcError(`chaotic-notes: unknown keyword :${k}`);
  if (given(keys.defaults)) {
    return str([
      'chaotic-notes defaults:',
      ':function (henon 0.0 0.0 1.4 0.3 1 :xy t)', ':number 200',
      ":x (assign-to 'pitch c3 c6)", ":y (assign-to 'rhythm 1.0 3)", ":z (assign-to 'velocity 50 90) (with three dimensions)",
      ':rhythm 1  :velocity mf  :channel 1  (for parameters no dimension is mapped to)',
    ].join('\n'));
  }
  const fn = keys.function ?? evaluate(readOne('(henon 0.0 0.0 1.4 0.3 1 :xy t)'), ctx, scope);
  const n = keys.number ? Math.round(toNum(keys.number, ctx, 'number').v) : 200;
  if (n < 1 || n > MAX_EVENTS) throw new AcError(`chaotic-notes :number should be 1-${MAX_EVENTS}`);
  const src = toSource(fn);
  const rows = Array.from({ length: n }, () => {
    const v = src.next(ctx);
    if (v.t !== 'list' || v.items.length < 2 || v.items.length > 3) throw new AcError('chaotic-notes needs a function with 2 or 3 dimensions, e.g. (henon 0 0 1.4 0.3 1 :xy t)');
    return v.items.map((x) => toNum(x, ctx, 'value').v);
  });
  const dims = rows[0].length;
  // Which parameter each dimension goes to, and its range.
  const maps = ['x', 'y', 'z'].slice(0, dims).map((d, i) => {
    const spec = keys[d];
    if (spec) {
      const s = sequenceOf(spec);
      if (!s || s.length !== 3 || s[0].t !== 'sym') throw new AcError(`chaotic-notes :${d} should be (assign-to 'pitch low high)`);
      const lo = toNum(s[1], ctx, 'low'), hi = toNum(s[2], ctx, 'high');
      return { param: s[0].name, lo: lo.v, hi: hi.v, isInt: lo.isInt && hi.isInt };
    }
    const [param, lo, hi, isInt] = CHAOS_DEFAULTS[i];
    return { param: param as string, lo, hi, isInt };
  });
  const params = maps.map((m) => m.param);
  if (new Set(params).size !== params.length) throw new AcError(`chaotic-notes: two dimensions go to the same parameter (${params.join(', ')})`);
  const cols = maps.map((m, i) => {
    const vs = rows.map((r) => r[i]), mn = Math.min(...vs), mx = Math.max(...vs);
    return vs.map((v) => { const x = mx === mn ? m.lo : m.lo + ((v - mn) / (mx - mn)) * (m.hi - m.lo); return m.isInt ? Math.round(x) : x; });
  });
  const other = (p: string, dflt: Value) => toSource(keys[p] ?? dflt);
  const rest: Record<string, ReturnType<typeof toSource>> = { rhythm: other('rhythm', int(1)), pitch: other('pitch', int(60)), velocity: other('velocity', sym('mf')), channel: other('channel', int(1)) };
  const notes = rows.map((_, i) => {
    const get = (p: string): Value => {
      const k = params.indexOf(p);
      if (k >= 0) return numericResult(cols[k][i], maps[k].isInt);
      return rest[p].next(ctx);
    };
    return nsValue(makeNote(get('rhythm'), get('pitch'), get('velocity'), get('channel'), ctx));
  });
  return list(notes);
});

// ---------- making sections and stockpiles inside expressions (for DEFINE) ----------

const sectionValue = (name: string, s: SectionOutput): ObjV => ({ t: 'obj', name, kind: 'section', data: { section: s } });

function formText(v: Value | undefined) { return v === undefined || v.t === 'nil' ? '' : print(v); }

defineSpecial('make-data-section', (form, ctx) => {
  const f = form.items.slice(1);
  const keys = ['clock', 'number', 'rhythm', 'pitch', 'velocity', 'channel', 'delay'];
  return sectionValue('data-section', makeDataSection(Object.fromEntries(keys.map((k, i) => [k, formText(f[i])])) as never, ctx));
});
defineSpecial('make-structured-section', (form, ctx) => {
  const f = form.items.slice(1);
  return sectionValue('structured-section', makeStructuredSection({ clock: formText(f[0]), structure: formText(f[1]) }, ctx));
});
defineSpecial('make-note-section', (form, ctx) => {
  const f = form.items.slice(1);
  return sectionValue('note-section', makeNoteSection({ clock: formText(f[0]), number: formText(f[1]), notes: formText(f[2]), delay: formText(f[3]) }, ctx));
});

define({
  name: 'specify-stockpile', kind: 'tool', family: 'lists', rest: 'values',
  summary: 'A stockpile value of the values given (use with DEFINE).',
  impl: (a) => ({ t: 'obj', name: 'stockpile', kind: 'stockpile', data: { values: a.rest ?? [] } }),
});

void lookupFn; void once;
