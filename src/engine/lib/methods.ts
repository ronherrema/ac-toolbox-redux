// The object methods as tools: backwards, join, slice; and extract, show-text,
// show-info, clean-up-blanks for looking inside sections.

import { nsValue, renderNS, sectionToNS, type NS } from '../sections/structure.js';
import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { inSequence } from '../sections/combine.js';
import type { Note, SectionOutput } from '../sections/types.js';
import { maskObj, resample, shapeObj, type MaskData, type ShapeData } from '../shapes.js';
import { sequenceOf, toNum } from '../source.js';
import { noteName } from '../symbols.js';
import { interOnsets, numValue, toTransformer, transformer } from '../transform.js';
import { type ObjV, type Value, float, int, list, print, str, typeName } from '../values.js';
import { resolveObject } from './masks.js';
import { composeTransformers } from './transformers.js';
import { given, once } from './util.js';

type Kind = 'section' | 'stockpile' | 'shape' | 'mask' | 'list' | 'transformer';

function kindOf(v: Value): Kind {
  if (v.t === 'obj' && (v.kind === 'section' || v.kind === 'stockpile' || v.kind === 'shape' || v.kind === 'mask' || v.kind === 'transformer')) return v.kind;
  if (v.t === 'list' || v.t === 'nil') return 'list';
  throw new AcError(`expected a section, stockpile, shape, mask or list, got ${typeName(v)} ${print(v)}`);
}

export const sectionData = (v: Value): SectionOutput => (v as ObjV & { data: { section: SectionOutput } }).data.section;
const values = (v: Value): Value[] => (v.t === 'obj' ? (v.data as { values: Value[] }).values : sequenceOf(v) ?? []);
const sectionObj = (name: string, section: SectionOutput): ObjV => ({ t: 'obj', name, kind: 'section', data: { section } });
const stockObj = (name: string, vals: Value[]): ObjV => ({ t: 'obj', name, kind: 'stockpile', data: { values: vals } });

const copyNote = (n: Note): Note => ({ ...n, pitch: Array.isArray(n.pitch) ? [...n.pitch] : n.pitch });

function sorted(notes: Note[]): Note[] {
  return notes.sort((a, b) => a.start - b.start || a.ch - b.ch);
}

// ---------- backwards ----------

export function backwards(v: Value): Value {
  switch (kindOf(v)) {
    case 'section': {
      const s = sectionData(v);
      const notes = sorted(s.notes.map((n) => ({ ...copyNote(n), start: Math.max(0, s.duration - n.start - n.dur) })));
      return sectionObj(`${(v as ObjV).name}-backwards`, { ...s, notes });
    }
    case 'stockpile': return stockObj(`${(v as ObjV).name}-backwards`, [...values(v)].reverse());
    case 'shape': return shapeObj(`${(v as ObjV).name}-backwards`, [...((v as ObjV).data as ShapeData).points].reverse());
    case 'mask': { const m = (v as ObjV).data as MaskData; return maskObj(`${(v as ObjV).name}-backwards`, [...m.top].reverse(), [...m.bottom].reverse()); }
    case 'list': return list([...(sequenceOf(v) ?? [])].reverse());
    case 'transformer': throw new AcError('a transformer cannot be reversed');
  }
}

define({
  name: 'backwards', kind: 'tool', family: 'lists', params: ['object'],
  summary: 'A copy of a section, stockpile, shape, mask or list in reverse order.',
  impl: (a, ctx) => backwards(resolveObject(a.object!, ctx)),
});

// ---------- join ----------

export function join(objs: Value[], sameLength: boolean): Value {
  if (!objs.length) throw new AcError('join needs at least one object');
  const kinds = objs.map(kindOf);
  if (kinds.includes('transformer')) return transformer(composeTransformers(objs.map((o) => toTransformer(o))));
  const k = kinds[0];
  const ok = kinds.every((x) => x === k || (['stockpile', 'list'].includes(x) && ['stockpile', 'list'].includes(k)));
  if (!ok) throw new AcError(`join needs objects of the same type, got ${kinds.join(', ')}`);
  const name = objs.map((o) => (o.t === 'obj' ? o.name : 'list')).join('+');
  switch (k) {
    case 'section': return sectionObj(name, inSequence(objs.map((o) => ({ section: sectionData(o), gapAfter: 0 }))));
    case 'shape': {
      const ps = objs.map((o) => ((o as ObjV).data as ShapeData).points);
      const len = Math.max(...ps.map((p) => p.length));
      return shapeObj(name, ps.flatMap((p) => (sameLength ? resample(p, len) : p)));
    }
    case 'mask': {
      const ms = objs.map((o) => (o as ObjV).data as MaskData);
      const len = Math.max(...ms.map((m) => m.top.length));
      return maskObj(name, ms.flatMap((m) => (sameLength ? resample(m.top, len) : m.top)), ms.flatMap((m) => (sameLength ? resample(m.bottom, len) : m.bottom)));
    }
    default: {
      const all = objs.flatMap(values);
      return kinds.includes('stockpile') ? stockObj(name, all) : list(all);
    }
  }
}

define({
  name: 'join', kind: 'tool', family: 'lists', rest: 'objects',
  summary: 'Joins objects of one type: sections one after another, stockpiles and shapes end to end, transformers composed.',
  impl: (a, ctx) => {
    const r = [...(a.rest ?? [])];
    let same = false;
    if (r.length > 1 && (r[r.length - 1].t === 'true' || r[r.length - 1].t === 'nil')) same = r.pop()!.t === 'true';
    return join(r.map((v) => resolveObject(v, ctx)), same);
  },
});

// ---------- slice ----------

export function slice(v: Value, lo: number, hi: number, byNumber: boolean): Value {
  const k = kindOf(v);
  if (k === 'transformer') throw new AcError('a transformer cannot be sliced');
  if (hi < lo) throw new AcError('the high value should not be below the low value');
  if (k === 'section') {
    const s = sectionData(v);
    let notes: Note[];
    let start: number, end: number;
    if (byNumber) {
      notes = s.notes.slice(Math.max(0, Math.round(lo) - 1), Math.round(hi)).map(copyNote);
      start = notes[0]?.start ?? 0;
      end = notes.reduce((m, n) => Math.max(m, n.start + n.dur), start);
      const iois = interOnsets({ evs: s.notes, duration: s.duration });
      const last = s.notes.indexOf(s.notes[Math.min(s.notes.length, Math.round(hi)) - 1]);
      if (last >= 0) end = Math.max(end, s.notes[last].start + iois[last]);
    } else {
      start = (lo / 100) * s.duration; end = (hi / 100) * s.duration;
      notes = s.notes.filter((n) => n.start >= start - 1e-9 && (n.start < end - 1e-9 || (hi >= 100 && n.start <= end))).map(copyNote);
    }
    for (const n of notes) n.start -= start;
    return sectionObj(`${(v as ObjV).name}-slice`, { notes, duration: Math.max(0, end - start), count: notes.length, clock: s.clock });
  }
  const cut = <T,>(xs: T[]): T[] => (byNumber
    ? xs.slice(Math.max(0, Math.round(lo) - 1), Math.round(hi))
    : xs.slice(Math.floor((lo / 100) * xs.length), Math.ceil((hi / 100) * xs.length)));
  switch (k) {
    case 'stockpile': return stockObj(`${(v as ObjV).name}-slice`, cut(values(v)));
    case 'shape': return shapeObj(`${(v as ObjV).name}-slice`, cut(((v as ObjV).data as ShapeData).points));
    case 'mask': { const m = (v as ObjV).data as MaskData; return maskObj(`${(v as ObjV).name}-slice`, cut(m.top), cut(m.bottom)); }
    default: return list(cut(sequenceOf(v) ?? []));
  }
}

define({
  name: 'slice', kind: 'tool', family: 'lists', params: ['object', 'low-percentage', 'high-percentage'], keys: { 'by-number': undefined },
  summary: 'Part of an object between two percentages (of time, for a section), or between two positions with :by-number t.',
  impl: (a, ctx) => slice(resolveObject(a.object!, ctx), once(a['low-percentage']!, ctx, 'low').v, once(a['high-percentage']!, ctx, 'high').v, given(a['by-number'])),
});

// ---------- looking inside sections ----------

function needSection(v: Value, ctx: Ctx, what: string): SectionOutput {
  const o = resolveObject(v, ctx);
  // A note structure (e.g. wilhelmus) counts as a section at a clock of 1.
  if (o.t === 'obj' && o.kind === 'structure') {
    const notes: SectionOutput['notes'] = [];
    const duration = renderNS((o.data as { ns: NS }).ns, 1, notes);
    return { notes: notes.sort((x, y) => x.start - y.start), duration, count: notes.length, clock: 1 };
  }
  if (o.t !== 'obj' || o.kind !== 'section') throw new AcError(`${what} needs a section, got ${typeName(o)} ${print(o)}`);
  return sectionData(o);
}

const pitchValue = (p: number | number[]): Value => (Array.isArray(p) ? list(p.map(numValue)) : numValue(p));

define({
  name: 'extract', kind: 'tool', family: 'lists', params: ['parameter', 'object'],
  keys: { chords: undefined, durmax: undefined, velmax: { t: 'true' }, chanmax: undefined, rests: { t: 'true' } },
  summary: 'A list of one parameter of a section: pitch, rhythm, duration, velocity, channel, attack (% of length) or raw-attack (ms).',
  impl: (a, ctx) => {
    const p = a.parameter!.t === 'sym' ? a.parameter!.name : '';
    const o = resolveObject(a.object!, ctx);
    if (o.t === 'obj' && o.kind === 'stockpile') return list(values(o));
    const s = needSection(o, ctx, 'extract');
    const iois = interOnsets({ evs: s.notes, duration: s.duration });
    const clock = s.clock ?? 100;
    switch (p) {
      case 'pitch': return list(s.notes.map((n) => pitchValue(n.pitch)));
      case 'rhythm': return list(iois.map((d) => numValue(Math.round((d / clock) * 1000) / 1000)));
      case 'duration': return list(s.notes.map((n) => numValue(n.dur)));
      case 'velocity': return list(s.notes.map((n) => int(n.vel)));
      case 'channel': return list(s.notes.map((n) => int(n.ch)));
      case 'attack': return list(s.notes.map((n) => float(s.duration ? (100 * n.start) / s.duration : 0)));
      case 'raw-attack': return list(s.notes.map((n) => numValue(n.start)));
      case 'note': case 'notes': {
        // One note after another (rests for gaps); with :chords t, notes starting together form one chord.
        let src = s;
        if (given(a.chords)) {
          const pick = (xs: number[], max: boolean) => (max ? Math.max(...xs) : Math.min(...xs));
          const groups = new Map<number, typeof s.notes>();
          for (const n of s.notes) groups.set(n.start, [...(groups.get(n.start) ?? []), n]);
          const notes = [...groups.entries()].sort((x, y) => x[0] - y[0]).map(([start, g]) => {
            const ps = [...new Set(g.flatMap((n) => (Array.isArray(n.pitch) ? n.pitch : [n.pitch])))].sort((x, y) => x - y);
            return { start, pitch: ps.length === 1 ? ps[0] : ps, dur: pick(g.map((n) => n.dur), given(a.durmax)), vel: pick(g.map((n) => n.vel), given(a.velmax)), ch: pick(g.map((n) => n.ch), given(a.chanmax)) };
          });
          src = { ...s, notes };
        }
        const ns = sectionToNS(src).filter((n) => given(a.rests) || n.k === 'note');
        return list(ns.map(nsValue));
      }
      default: throw new AcError(`extract: the parameter should be pitch, rhythm, duration, velocity, channel, note, attack or raw-attack, got ${print(a.parameter!)}`);
    }
  },
});

/** A text table of a section's events. */
export function sectionText(name: string, s: SectionOutput, ctx: Ctx): string {
  const nm = (p: number) => noteName(p, ctx.env.prefs);
  const rows = s.notes.map((n, i) => {
    const pitch = Array.isArray(n.pitch) ? `(${n.pitch.map(nm).join(' ')})` : nm(n.pitch);
    return [String(i + 1).padStart(4), (n.start / 1000).toFixed(3).padStart(9), String(Math.round(n.dur)).padStart(6), pitch.padEnd(10), String(n.vel).padStart(4), String(n.ch).padStart(3)].join('  ');
  });
  return [`${name}: ${s.notes.length} notes, ${(s.duration / 1000).toFixed(2)} s`, '   #  start (s)   dur  pitch       vel  ch', ...rows].join('\n');
}

define({
  name: 'show-text', aliases: ['print-score'], kind: 'tool', family: 'inspection', params: ['object'],
  summary: 'A text version of a section (start, duration, pitch, velocity, channel per note) or stockpile.',
  impl: (a, ctx) => {
    const o = resolveObject(a.object!, ctx);
    if (o.t === 'obj' && o.kind === 'section') return str(sectionText(o.name, sectionData(o), ctx));
    if (o.t === 'obj' && o.kind === 'stockpile') return str(`${o.name}: ${values(o).length} values\n${values(o).map(print).join(' ')}`);
    throw new AcError(`show-text needs a section or stockpile, got ${typeName(o)} ${print(o)}`);
  },
});

define({
  name: 'show-info', kind: 'tool', family: 'inspection', params: ['name'],
  summary: 'The number of events and the duration of a section, or the number of values of a stockpile.',
  impl: (a, ctx) => {
    const o = resolveObject(a.name!, ctx);
    if (o.t === 'obj' && o.kind === 'section') {
      const s = sectionData(o);
      return str(`${o.name}: section, ${s.count} events, ${s.notes.length} notes, duration ${(s.duration / 1000).toFixed(3)} s`);
    }
    if (o.t === 'obj' && o.kind === 'stockpile') return str(`${o.name}: stockpile, ${values(o).length} values`);
    if (o.t === 'obj' && (o.kind === 'shape' || o.kind === 'mask')) return str(`${o.name}: ${o.kind}`);
    throw new AcError(`show-info needs a section or stockpile, got ${typeName(o)} ${print(o)}`);
  },
});

define({
  name: 'clean-up-blanks', kind: 'tool', family: 'lists', params: ['section'],
  summary: 'Removes events left with no pitch (e.g. by remove-successive) from a made section. This changes the section itself.',
  impl: (a, ctx) => {
    const o = resolveObject(a.section!, ctx);
    if (o.t !== 'obj' || o.kind !== 'section') throw new AcError('clean-up-blanks needs a section');
    const rec = ctx.env.records.get(o.name.toLowerCase());
    const s = sectionData(o);
    const cleaned: SectionOutput = { ...s, notes: s.notes.filter((n) => !(Array.isArray(n.pitch) && n.pitch.length === 0)) };
    cleaned.count = cleaned.notes.length;
    if (rec) ctx.env.records.set(rec.name.toLowerCase(), { ...rec, output: cleaned, edited: true });
    const obj = sectionObj(o.name, cleaned);
    ctx.env.setObject(obj);
    return obj;
  },
});

void toNum;
