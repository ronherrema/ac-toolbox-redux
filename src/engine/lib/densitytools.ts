// Tools for density sections: start times from a density shape, object durations.

import { define } from '../define.js';
import { AcError } from '../errors.js';
import { densityOfStartTimes } from '../sections/density.js';
import { toSource } from '../source.js';
import { float, list, print, typeName } from '../values.js';
import { resolveObject } from './masks.js';
import { given, once } from './util.js';

define({
  name: 'density-of-start-times', aliases: ['density'], kind: 'tool', family: 'rhythm',
  params: ['time', 'shape', 'minimum-density', 'maximum-density'], keys: { function: undefined, unit: undefined },
  summary: 'Start times (seconds, ascending) filling TIME, with a density per UNIT (default 1 s) following a shape between MINIMUM and MAXIMUM.',
  impl: (a, ctx) => {
    const time = once(a.time!, ctx, 'time').v;
    if (!(time > 0)) throw new AcError('time must be a positive number of seconds');
    const unit = given(a.unit) ? once(a.unit, ctx, 'unit').v : 1;
    const fn = given(a.function) ? toSource(a.function) : undefined;
    const starts = densityOfStartTimes(time, a.shape!, once(a['minimum-density']!, ctx, 'minimum-density'), once(a['maximum-density']!, ctx, 'maximum-density'), unit, fn, ctx);
    return list(starts.map(float));
  },
});

define({
  name: 'get-object-duration', kind: 'tool', family: 'inspection', params: ['object'], keys: { seconds: undefined },
  summary: 'The duration of a section in milliseconds (or seconds with :seconds t).',
  impl: (a, ctx) => {
    const o = resolveObject(a.object!, ctx);
    if (o.t !== 'obj' || o.kind !== 'section') throw new AcError(`get-object-duration needs a section, got ${typeName(o)} ${print(o)}`);
    const ms = (o.data as { section: { duration: number } }).section.duration;
    return float(given(a.seconds) ? ms / 1000 : ms);
  },
});

// ---------- transition tables from material (e.g. an imported MIDI file) ----------

import type { Ctx } from '../context.js';
import { interOnsets, numValue } from '../transform.js';
import { needSequence } from '../source.js';
import type { SectionOutput } from '../sections/types.js';
import { type FnV, type Value } from '../values.js';
import { sameValue, tableObj, type Table } from './selection.js';

/** Selectors for DERIVE-TRANSITION-TABLE's :key on sections. */
const KEYS = ['note-pitch', 'note-velocity', 'note-rhythm', 'note-duration', 'chord-pitch'] as const;
for (const k of KEYS) {
  define({
    name: k, kind: 'tool', family: 'lists', params: ['note'],
    summary: `With derive-transition-table :key #'${k}, makes the table from the ${k === 'chord-pitch' ? 'pitches starting together (as chords)' : k.slice(5) + 's'} of a section.`,
    impl: (a) => a.note!,
  });
}

/** The material of a section as one value per note (or per start time, for chord-pitch). */
function sectionMaterial(s: SectionOutput, key: string): Value[] {
  const pitch = (p: number | number[]) => (Array.isArray(p) ? list(p.map(numValue)) : numValue(p));
  if (key === 'chord-pitch') {
    const groups = new Map<number, number[]>();
    for (const n of s.notes) groups.set(n.start, [...(groups.get(n.start) ?? []), ...(Array.isArray(n.pitch) ? n.pitch : [n.pitch])]);
    return [...groups.values()].map((ps) => (ps.length === 1 ? numValue(ps[0]) : list([...ps].sort((x, y) => x - y).map(numValue))));
  }
  const iois = interOnsets({ evs: s.notes, duration: s.duration });
  const clock = s.clock ?? 100;
  return s.notes.map((n, i) => (key === 'note-velocity' ? numValue(n.vel)
    : key === 'note-rhythm' ? numValue(Math.round((iois[i] / clock) * 1000) / 1000)
    : key === 'note-duration' ? numValue(n.dur)
    : pitch(n.pitch)));
}

export function deriveTable(items: Value[], order: number): Table {
  if (order < 0 || !Number.isInteger(order)) throw new AcError('order should be 0 or a positive whole number');
  if (items.length <= order) throw new AcError(`a table of order ${order} needs more than ${order} values`);
  const rows: Table['rows'] = [];
  const add = (keyVals: Value[], next: Value) => {
    let row = rows.find((r) => r.key.length === keyVals.length && r.key.every((k, i) => sameValue(k, keyVals[i])));
    if (!row) { row = { key: keyVals, next: [] }; rows.push(row); }
    const e = row.next.find((x) => sameValue(x.v, next));
    if (e) e.p++; else row.next.push({ v: next, p: 1 });
  };
  for (let i = order; i < items.length; i++) add(items.slice(i - order, i), items[i]);
  return { order, rows };
}

define({
  name: 'derive-transition-table', kind: 'tool', family: 'series', params: ['source', 'order'], keys: { key: undefined },
  summary: "A transition table (for TRANSITION) learnt from a list, stockpile or section; :key #'note-pitch, #'note-velocity, #'note-rhythm, #'note-duration or #'chord-pitch for sections.",
  impl: (a, ctx: Ctx) => {
    const src = resolveObject(a.source!, ctx);
    const keyName = a.key && a.key.t === 'fn' ? (a.key as FnV).name : a.key && a.key.t === 'sym' ? a.key.name : 'note-pitch';
    const items = src.t === 'obj' && src.kind === 'section'
      ? sectionMaterial((src.data as { section: SectionOutput }).section, keyName)
      : needSequence(src, 'source');
    return tableObj(deriveTable(items, Math.round(once(a.order!, ctx, 'order').v)));
  },
});
