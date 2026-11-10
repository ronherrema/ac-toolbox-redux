// Filters for the Filter method (whole sections), plus the value filters only the
// Filter method used so far (value-pass, value-reject, shotgun, other), and sieves.

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { closure, needSequence, sequenceOf, toNum, toSource } from '../source.js';
import { getParam, interOnsets, normParam, passes, sectionFilter, type Param, type Sec } from '../transform.js';
import { type FnV, type Value, bool, equal, int, list } from '../values.js';
import { resolveObject } from './masks.js';
import { given, once, pull } from './util.js';

const fn = (name: string, test: (x: Value, c: Ctx) => boolean): FnV => ({ t: 'fn', name, call: (args, c) => bool(test(args[0], c)) });
const same = (x: Value, y: Value) => equal(x, y) || ((x.t === 'int' || x.t === 'float') && (y.t === 'int' || y.t === 'float') && x.v === y.v);

define({
  name: 'other', kind: 'filter', family: 'filters', params: ['filter'],
  summary: 'Marks a filter expression for the Filter method: (other (filter-if ...)).',
  impl: (a) => a.filter!,
});

define({
  name: 'value-pass', kind: 'filter', family: 'filters', params: ['value'],
  summary: 'Passes values equal to VALUE (which may change over time).',
  impl: (a) => { const s = toSource(a.value!); return fn('value-pass', (x, c) => same(x, s.next(c))); },
});

define({
  name: 'value-reject', kind: 'filter', family: 'filters', params: ['value'],
  summary: 'Rejects values equal to VALUE (which may change over time).',
  impl: (a) => { const s = toSource(a.value!); return fn('value-reject', (x, c) => !same(x, s.next(c))); },
});

define({
  name: 'shotgun', aliases: ['shot-gun'], kind: 'filter', family: 'filters', params: ['percentage'],
  summary: 'Removes PERCENTAGE percent of the values at random.',
  impl: (a) => { const p = toSource(a.percentage!); return fn('shotgun', (_x, c) => c.rng.uniform(0, 100) >= pull(p, c, 'percentage').v); },
});

define({
  name: 'reject-stockpile-filter', kind: 'filter', family: 'filters', params: ['stockpile'],
  summary: 'Rejects values found in the list or stockpile.',
  impl: (a, ctx) => { const s = needSequence(resolveObject(a.stockpile!, ctx), 'stockpile'); return fn('reject-stockpile-filter', (x) => !s.some((v) => same(v, x))); },
});

// ---------- section filters ----------

const channels = (v: Value, c: Ctx) => (sequenceOf(v) ?? [v]).map((x) => Math.round(toNum(x, c, 'channel').v));

define({
  name: 'select-channel', kind: 'filter', family: 'filters', params: ['channel'],
  summary: 'Keeps only the events on the given channel(s).',
  impl: (a, ctx) => { const chs = channels(a.channel!, ctx); return sectionFilter({ name: 'select-channel', keep: (s) => s.evs.map((e) => chs.includes(e.ch)) }); },
});

define({
  name: 'reject-channel', kind: 'filter', family: 'filters', params: ['channel'],
  summary: 'Removes the events on the given channel(s).',
  impl: (a, ctx) => { const chs = channels(a.channel!, ctx); return sectionFilter({ name: 'reject-channel', keep: (s) => s.evs.map((e) => !chs.includes(e.ch)) }); },
});

define({
  name: 'note-pass-filter', kind: 'filter', family: 'filters',
  summary: 'Keeps the notes (sections here contain only notes, so everything passes).',
  impl: () => sectionFilter({ name: 'note-pass-filter', keep: (s) => s.evs.map(() => true) }),
});

/** Parameter/filter pairs, e.g. 'pitch (band-pass 65 75) 'rhythm (low-pass 100). */
function pairs(rest: Value[] | undefined, name: string): { p: Param; f: Value }[] {
  const r = rest ?? [];
  if (!r.length || r.length % 2) throw new AcError(`${name} needs pairs of a parameter and a filter, e.g. 'pitch (band-pass 65 75)`);
  const out: { p: Param; f: Value }[] = [];
  for (let i = 0; i < r.length; i += 2) out.push({ p: normParam(r[i]), f: r[i + 1] });
  return out;
}

const test = (s: Sec, i: number, p: Param, f: Value, c: Ctx, iois: number[]) => passes(f, getParam(s, i, p, iois), c);

define({
  name: 'filter-and', kind: 'filter', family: 'filters', rest: 'parameters-and-filters',
  summary: 'Passes an event when every parameter passes its filter.',
  impl: (a) => {
    const ps = pairs(a.rest, 'filter-and');
    return sectionFilter({ name: 'filter-and', keep: (s, c) => { const io = interOnsets(s); return s.evs.map((_, i) => ps.every(({ p, f }) => test(s, i, p, f, c, io))); } });
  },
});

define({
  name: 'filter-or', kind: 'filter', family: 'filters', rest: 'parameters-and-filters',
  summary: 'Passes an event when any parameter passes its filter.',
  impl: (a) => {
    const ps = pairs(a.rest, 'filter-or');
    return sectionFilter({ name: 'filter-or', keep: (s, c) => { const io = interOnsets(s); return s.evs.map((_, i) => ps.some(({ p, f }) => test(s, i, p, f, c, io))); } });
  },
});

define({
  name: 'filter-if', kind: 'filter', family: 'filters', params: ['if-parameter', 'if-filter', 'then-parameter', 'then-filter'],
  summary: 'Events whose IF-PARAMETER passes IF-FILTER must also pass THEN-FILTER; other events pass.',
  impl: (a) => {
    const ip = normParam(a['if-parameter']!), tp = normParam(a['then-parameter']!);
    const iff = a['if-filter']!, thf = a['then-filter']!;
    return sectionFilter({ name: 'filter-if', keep: (s, c) => { const io = interOnsets(s); return s.evs.map((_, i) => !test(s, i, ip, iff, c, io) || test(s, i, tp, thf, c, io)); } });
  },
});

/** Filters pitch intervals between notes sounding together and (with NEXT) between successive notes. */
function intervalFilter(name: string, intervals: number[], next: boolean) {
  return sectionFilter({
    name,
    keep: (s) => {
      const keep = s.evs.map(() => true);
      const kept: { start: number; pitch: number }[] = [];
      let prevStart = -Infinity, prevGroup: number[] = [], groupStart = -Infinity, group: number[] = [];
      s.evs.forEach((e, i) => {
        if (Array.isArray(e.pitch)) return;              // chords are not filtered
        // Successive intervals are measured from the last time point that kept a note.
        if (e.start !== groupStart) { if (group.length) { prevGroup = group; prevStart = groupStart; } group = []; groupStart = e.start; }
        const bad = (q: number) => intervals.includes(Math.abs(Math.round(e.pitch as number) - Math.round(q)));
        if (group.some(bad) || (next && prevStart > -Infinity && prevGroup.some(bad))) { keep[i] = false; return; }
        group.push(e.pitch as number);
        kept.push({ start: e.start, pitch: e.pitch as number });
      });
      return keep;
    },
  });
}

define({
  name: 'pitch-interval-filter', kind: 'filter', family: 'filters', keys: { intervals: int(0), next: { t: 'true' } },
  summary: 'Removes notes making the given intervals with notes sounding together (and, with :next t, with the notes before).',
  impl: (a, ctx) => {
    const ivs = (sequenceOf(a.intervals!) ?? [a.intervals!]).map((v) => Math.abs(Math.round(toNum(v, ctx, 'interval').v)));
    return intervalFilter('pitch-interval-filter', ivs, given(a.next));
  },
});

define({
  name: 'pitch-repetition-filter', kind: 'filter', family: 'filters',
  summary: 'Removes repeated pitches, both together and in succession.',
  impl: () => intervalFilter('pitch-repetition-filter', [0], true),
});

// ---------- sieves ----------

define({
  name: 'sieve', aliases: ['sv'], kind: 'tool', family: 'lists', params: ['mod', 'start', 'lower', 'higher'],
  summary: 'The integers START + k*MOD that lie between LOWER and HIGHER (a sieve segment).',
  impl: (a, ctx) => {
    const m = Math.round(once(a.mod!, ctx, 'mod').v), st = Math.round(once(a.start!, ctx, 'start').v);
    const lo = once(a.lower!, ctx, 'lower').v, hi = once(a.higher!, ctx, 'higher').v;
    if (m <= 0) throw new AcError('mod should be a positive integer');
    const out: Value[] = [];
    let k = st + Math.ceil((lo - st) / m) * m;
    for (; k <= hi && out.length < 100000; k += m) out.push(int(k));
    return list(out);
  },
});

const sieveSet = (vs: Value[] | undefined, c: Ctx) => (vs ?? []).map((v) => new Set(needSequence(resolveObject(v, c), 'sieve').map((x) => toNum(x, c, 'sieve value').v)));

define({
  name: 'sieve-union', aliases: ['su'], kind: 'tool', family: 'lists', rest: 'sieves',
  summary: 'The union of sieve segments, in ascending order.',
  impl: (a, ctx) => { const u = new Set<number>(); for (const s of sieveSet(a.rest, ctx)) for (const x of s) u.add(x); return list([...u].sort((x, y) => x - y).map(int)); },
});

define({
  name: 'sieve-intersection', aliases: ['si'], kind: 'tool', family: 'lists', rest: 'sieves',
  summary: 'The values common to all the sieve segments, in ascending order.',
  impl: (a, ctx) => {
    const ss = sieveSet(a.rest, ctx);
    if (!ss.length) return list([]);
    return list([...ss[0]].filter((x) => ss.every((s) => s.has(x))).sort((x, y) => x - y).map(int));
  },
});

define({
  name: 'sieve-filter', kind: 'filter', family: 'filters', params: ['sieve'], keys: { 'start-time': undefined },
  summary: 'Keeps the events whose position (1 = first) is in the sieve, or with :start-time t whose start time (ms) is.',
  impl: (a, ctx) => {
    const set = new Set(needSequence(resolveObject(a.sieve!, ctx), 'sieve').map((x) => toNum(x, ctx, 'sieve value').v));
    const byTime = given(a['start-time']);
    return sectionFilter({ name: 'sieve-filter', keep: (s) => s.evs.map((e, i) => (byTime ? [...set].some((t) => Math.abs(t - e.start) < 0.5) : set.has(i + 1))) });
  },
});

void closure; void once;
