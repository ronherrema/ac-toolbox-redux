// Object records: each keeps its input (field texts) and output (values), so it
// can be inspected, remade or varied. Making an object publishes its output
// into the environment under its name, where expressions can use it.

import { Ctx, type Environment } from './context.js';
import { AcError } from './errors.js';
import { evaluate } from './eval.js';
import { readAll, readOne } from './reader.js';
import { Rng } from './rng.js';
import { makeDataSection, type DataSectionInput } from './sections/data.js';
import type { SectionOutput } from './sections/types.js';
import { sequenceOf, toSource, type Source } from './source.js';
import { combine, inSequence, type Placed } from './sections/combine.js';
import { makeDensityCurveSection, makeDensitySection, type DensityCurveInput, type DensitySectionInput } from './sections/density.js';
import { runCode } from './code.js';
import { readMidi } from './midi/read.js';
import { type ObjV, type Value, print, typeName } from './values.js';
import { DEFAULT_SHAPE_NAMES, DEFAULT_SHAPE_POINTS, maskObj, shapeObj, type MaskData, type ShapeData } from './shapes.js';
import { toNum } from './source.js';
import { passes, filterSection, filterValues, normParam, transformSection, transformValues, type Param, type TransformFields } from './transform.js';
import { resolveObject } from './lib/masks.js';
import { DYNAMICS } from './symbols.js';
import { DEFAULT_OBJECT_NAMES } from './context.js';
import { checkStream } from './sections/stream.js';
import { makeSound, parseRules, rulesObj, type Rules, type SoundOutput } from './lib/rules.js';
import { makeMidiData, makeMidiDensity, makeMidiValue, isCtrlSpec, transformCtrl, filterCtrl } from './sections/midiobjects.js';
import { makeNoteSection, makeStructuredSection, sectionEditor, type NoteSectionInput, type StructuredInput } from './sections/structure.js';

export type ObjectType = 'data-section' | 'stockpile' | 'shape' | 'mask'
  | 'sequential-section' | 'parallel-section' | 'timed-section'
  | 'generate-sequential' | 'generate-parallel'
  | 'controller' | 'scheme'
  | 'transform' | 'filter' | 'derived'
  | 'density-section' | 'density-curve-section' | 'code' | 'imported'
  | 'note-section' | 'structured-section'
  | 'controller-value' | 'controller-data' | 'controller-density' | 'program-change' | 'program-data' | 'program-density'
  | 'data-stream' | 'note-stream' | 'controller-stream' | 'program-stream' | 'parallel-stream' | 'generate-parallel-stream'
  | 'rule-stockpile' | 'community' | 'generate-community' | 'sound-file';

/** Object types whose output is a section (notes), playable and exportable. */
export const SECTION_TYPES: ObjectType[] = [
  'data-section', 'density-section', 'density-curve-section', 'imported', 'note-section', 'structured-section', 'community', 'generate-community',
  'controller-value', 'controller-data', 'controller-density', 'program-change', 'program-data', 'program-density',
  'sequential-section', 'parallel-section', 'timed-section', 'generate-sequential', 'generate-parallel',
];
export const isSectionType = (t: ObjectType) => SECTION_TYPES.includes(t);

/** Whether a record is (or, unmade, could be) a section: transforms, filters and derived objects take the type of what they make. */
export function isSectionRecord(rec: ObjectRecord): boolean {
  if (rec.output) return Array.isArray((rec.output as SectionOutput).notes);
  return isSectionType(rec.type) || rec.type === 'transform' || rec.type === 'filter' || rec.type === 'derived';
}
export type StockpileMode = 'specify' | 'generate' | 'construct';
/** draw keeps its numbers in the same fields as specify; the UI edits them on a canvas. */
export type LineMode = 'draw' | 'specify' | 'generate';
export type ObjectMode = StockpileMode | LineMode;

/** The input fields of each object type and mode. */
export const OBJECT_FIELDS: Record<ObjectType, Partial<Record<ObjectMode | 'default', string[]>>> = {
  'data-section': { default: ['clock', 'number', 'rhythm', 'pitch', 'velocity', 'channel', 'delay'] },
  stockpile: { specify: ['values'], generate: ['number', 'generator'], construct: ['expression'] },
  shape: { draw: ['values'], specify: ['values'], generate: ['number', 'generator'] },
  mask: { draw: ['top', 'bottom'], specify: ['top', 'bottom'], generate: ['number', 'top', 'bottom'] },
  'sequential-section': { default: ['sections'] },
  'parallel-section': { default: ['sections'] },
  'timed-section': { default: ['sections'] },
  'generate-sequential': { default: ['number', 'offset', 'sections', 'remake'] },
  'generate-parallel': { default: ['number', 'offset', 'sections', 'remake'] },
  controller: { default: ['values'] },
  scheme: { default: ['objects'] },
  transform: { default: ['source', 'pitch', 'tempo', 'attacks', 'duration', 'velocity', 'channel', 'whatever'] },
  filter: { default: ['source', 'filter', 'parameter', 'gaps'] },
  derived: { default: ['expression'] },
  'density-section': { default: ['time', 'number', 'attack', 'duration', 'pitch', 'velocity', 'channel'] },
  'density-curve-section': { default: ['time', 'shape', 'minimum', 'maximum', 'unit', 'duration', 'pitch', 'velocity', 'channel'] },
  code: { default: ['language', 'code'] },
  imported: { default: ['file'] },
  'note-section': { default: ['clock', 'number', 'notes', 'delay'] },
  'structured-section': { default: ['clock', 'structure'] },
  'controller-value': { default: ['value', 'controller', 'channel'] },
  'controller-data': { default: ['clock', 'number', 'rhythm', 'value', 'controller', 'channel', 'reset'] },
  'controller-density': { default: ['time', 'number', 'attack', 'value', 'controller', 'channel', 'reset'] },
  'program-change': { default: ['program', 'channel'] },
  'program-data': { default: ['clock', 'number', 'rhythm', 'program', 'channel'] },
  'program-density': { default: ['time', 'number', 'attack', 'program', 'channel'] },
  'data-stream': { default: ['clock', 'rhythm', 'pitch', 'velocity', 'channel'] },
  'note-stream': { default: ['clock', 'notes'] },
  'controller-stream': { default: ['clock', 'rhythm', 'value', 'controller', 'channel'] },
  'program-stream': { default: ['clock', 'rhythm', 'program', 'channel'] },
  'parallel-stream': { default: ['streams'] },
  'generate-parallel-stream': { default: ['number', 'stream'] },
  'rule-stockpile': { default: ['rules'] },
  community: { default: ['objects'] },
  'generate-community': { default: ['number', 'expression'] },
  'sound-file': { default: ['expression', 'number', 'minimum', 'maximum'] },
};

export interface CodeOutput { functions: string[] }

export interface ControllerOutput { history: Value[] }
export interface SchemeOutput { objects: string[] }
export type ObjectOutput = SectionOutput | { values: Value[] } | ShapeData | MaskData | ControllerOutput | SchemeOutput | CodeOutput | StreamOutput | Rules | SoundOutput;
export interface StreamOutput { stream: string }
export type { Rules, SoundOutput } from './lib/rules.js';

export interface ObjectRecord {
  name: string;
  type: ObjectType;
  /** stockpiles, shapes and masks */
  mode?: ObjectMode;
  /** field name -> expression text */
  input: Record<string, string>;
  output?: ObjectOutput;
  seed?: number;
  comment?: string;
  madeAt?: number;
  /** an object it uses was remade after it */
  stale?: boolean;
  /** the output was changed by hand (event editing) or by clean-up-blanks */
  edited?: boolean;
}

export const NAME_RE = /^[^\s()'";]+$/;

export function checkName(name: string, env: Environment) {
  if (!name || !NAME_RE.test(name)) throw new AcError('A name must be one word with no spaces, quotes or parentheses');
  const n = name.toLowerCase();
  if (DEFAULT_SHAPE_NAMES.includes(n)) throw new AcError(`${name} is a built-in shape and cannot be replaced`);
  if (DEFAULT_OBJECT_NAMES.has(n)) throw new AcError(`${name} is a default object and cannot be replaced`);
  if (env.getObject(n) === undefined && /^[a-g](#|f)?-?\d+$/.test(n)) {
    throw new AcError(`${name} is a pitch name and cannot be used as an object name`);
  }
  if (n in DYNAMICS) throw new AcError(`${name} is a dynamic (velocity ${DYNAMICS[n]}) and cannot be used as an object name`);
}

/** Names of symbols mentioned anywhere in a record's input (to track dependencies). */
export function referencedNames(rec: ObjectRecord): Set<string> {
  const out = new Set<string>();
  const walk = (v: Value) => {
    if (v.t === 'sym') out.add(v.name);
    else if (v.t === 'list') v.items.forEach(walk);
  };
  for (const text of Object.values(rec.input)) {
    try { readAll(text).forEach(walk); } catch { /* unreadable input has no dependencies */ }
  }
  return out;
}

/** The environment value an object's output publishes. */
function publish(rec: ObjectRecord): ObjV {
  if (rec.type === 'shape') return shapeObj(rec.name, (rec.output as ShapeData).points);
  if (rec.type === 'mask') { const m = rec.output as MaskData; return maskObj(rec.name, m.top, m.bottom); }
  if (rec.type === 'stockpile') {
    return { t: 'obj', name: rec.name, kind: 'stockpile', data: { values: (rec.output as { values: Value[] }).values } };
  }
  if (rec.type === 'controller') {
    const st = controllerState(rec);
    return { t: 'obj', name: rec.name, kind: 'controller', data: { source: st.source, state: st } };
  }
  if (rec.type === 'scheme') return { t: 'obj', name: rec.name, kind: 'scheme', data: rec.output };
  if (rec.type === 'code') return { t: 'obj', name: rec.name, kind: 'code', data: rec.output };
  if ((rec.output as StreamOutput).stream) return { t: 'obj', name: rec.name, kind: 'stream', data: rec.output };
  if (rec.type === 'rule-stockpile') return rulesObj(rec.name, rec.output as Rules);
  if (rec.type === 'sound-file') return { t: 'obj', name: rec.name, kind: 'sound', data: rec.output };
  // Transforms, filters and derived objects are whatever kind of thing they made.
  const o = rec.output as { values?: Value[]; points?: number[]; top?: number[]; bottom?: number[] };
  if (o.values) return { t: 'obj', name: rec.name, kind: 'stockpile', data: { values: o.values } };
  if (o.points) return shapeObj(rec.name, o.points);
  if (o.top && o.bottom) return maskObj(rec.name, o.top, o.bottom);
  const sec = rec.output as SectionOutput;
  return { t: 'obj', name: rec.name, kind: 'section', data: { section: sec } };
}

// ---------- controllers ----------

/** How many values a controller keeps for its history window. */
export const HISTORY_LIMIT = 1000;

export interface ControllerState {
  source: Source;
  /** every value produced so far (for sync), up to a large limit */
  all: Value[];
  /** the recent values shown as history (shared with the record's output) */
  history: Value[];
}

const controllerStates = new WeakMap<ObjectRecord, ControllerState>();
let pendingState: ControllerState | undefined;

function controllerState(rec: ObjectRecord): ControllerState {
  const st = controllerStates.get(rec) ?? pendingState;
  if (!st) throw new AcError(`controller ${rec.name} has not been made`);
  controllerStates.set(rec, st);
  return st;
}

/** A controller around any value source: it remembers what it produced. */
export function newController(inner: Source, history: Value[] = []): ControllerState {
  const st: ControllerState = { all: [], history, source: undefined as unknown as Source };
  st.source = {
    next: (c: Ctx) => {
      const v = inner.next(c);
      if (st.all.length < 100000) st.all.push(v);
      if (st.history.length >= HISTORY_LIMIT) st.history.length = 0;   // as the original: erased and started again
      st.history.push(v);
      return v;
    },
  };
  return st;
}

function makeController(rec: ObjectRecord, ctx: Ctx): ControllerOutput {
  const v = tag('values', () => evaluate(readOne(fieldText(rec, 'values')), ctx));
  const history: Value[] = [];
  pendingState = newController(toSource(v), history);
  return { history };
}

// ---------- combined sections ----------

/** The made section an object name refers to. */
export function sectionOf(env: Environment, name: string, field = 'sections'): SectionOutput {
  const rec = env.records.get(name.toLowerCase());
  const fail = (m: string) => { const e = new AcError(m); e.field = field; return e; };
  if (!rec) throw fail(`${name} is not an object: make the section first`);
  if (!rec.output && isSectionRecord(rec)) throw fail(`${name} is specified but not made yet`);
  if (!isSectionRecord(rec)) throw fail(`${name} is a ${rec.type}, not a section`);
  return rec.output as SectionOutput;
}

/** Names and numbers typed one after another, e.g. "s1 s2 3 s1". */
function namesAndNumbers(rec: ObjectRecord, f: string): (string | number)[] {
  return tag(f, () => readAll(fieldText(rec, f)).map((v) => {
    if (v.t === 'sym') return v.name;
    if (v.t === 'int' || v.t === 'float') return v.v;
    throw new AcError(`expected section names and numbers (seconds), got ${print(v)}`);
  }));
}

function makeSequential(rec: ObjectRecord, env: Environment): SectionOutput {
  const items: { section: SectionOutput; gapAfter: number }[] = [];
  for (const x of namesAndNumbers(rec, 'sections')) {
    if (typeof x === 'number') {
      if (!items.length) throw tag('sections', () => { throw new AcError('start with a section name; a number is the gap (seconds) after the section before it'); });
      items[items.length - 1].gapAfter += x * 1000;
    } else items.push({ section: sectionOf(env, x), gapAfter: 0 });
  }
  if (!items.length) throw tag('sections', () => { throw new AcError('name at least one section'); });
  return inSequence(items);
}

function makeParallel(rec: ObjectRecord, env: Environment): SectionOutput {
  const placed: Placed[] = [];
  let offset = 0;
  for (const x of namesAndNumbers(rec, 'sections')) {
    // A number delays only the section after it (seconds from the start).
    if (typeof x === 'number') offset = x * 1000;
    else { placed.push({ section: sectionOf(env, x), at: offset }); offset = 0; }
  }
  if (!placed.length) throw tag('sections', () => { throw new AcError('name at least one section'); });
  return combine(placed);
}

function makeTimed(rec: ObjectRecord, env: Environment): SectionOutput {
  const xs = namesAndNumbers(rec, 'sections');
  const placed: Placed[] = [];
  for (let i = 0; i < xs.length; i += 2) {
    const [t, name] = [xs[i], xs[i + 1]];
    if (typeof t !== 'number' || typeof name !== 'string') {
      throw tag('sections', () => { throw new AcError('give a start time (seconds) then a section name, e.g. 0 s1 2.5 s2'); });
    }
    placed.push({ section: sectionOf(env, name), at: t * 1000 });
  }
  if (!placed.length) throw tag('sections', () => { throw new AcError('give at least one start time and section'); });
  return combine(placed);
}

/** Remake objects (or apply schemes) by name, in order. */
export function remakeNames(env: Environment, names: string[], ctx: Ctx, field?: string) {
  for (const n of names) {
    const rec = env.records.get(n.toLowerCase());
    if (!rec) { const e = new AcError(`${n} is not an object`); e.field = field; throw e; }
    if (rec.type === 'scheme') applyScheme(env, rec.name, ctx.rng.u32());
    else makeObject(env, rec, ctx.rng.u32());
  }
}

function nameOfValue(v: Value): string {
  if (v.t === 'sym') return v.name;
  if (v.t === 'obj') return v.name;
  if (v.t === 'str') return v.v;
  throw new AcError(`expected a section name, got ${typeName(v)} ${print(v)}`);
}

function makeGenerated(rec: ObjectRecord, env: Environment, ctx: Ctx, parallel: boolean): SectionOutput {
  const n = countField(rec, 'number', ctx);
  const offset = tag('offset', () => toSource(evaluate(readOne(rec.input.offset?.trim() || '0'), ctx)));
  const chooser = tag('sections', () => toSource(evaluate(readOne(fieldText(rec, 'sections')), ctx)));
  const remake = tag('remake', () => readAll(rec.input.remake ?? '').filter((v) => v.t !== 'nil').map(nameOfValue));
  const variants: SectionOutput[] = [];
  const offsets: number[] = [];
  for (let i = 0; i < n; i++) {
    remakeNames(env, remake, ctx, 'remake');
    const name = tag('sections', () => nameOfValue(chooser.next(ctx)));
    const member = env.records.get(name.toLowerCase());
    if (!member || !isSectionRecord(member)) throw tag('sections', () => { throw new AcError(`${name} is not a section`); });
    if (member.name.toLowerCase() === rec.name.toLowerCase()) throw tag('sections', () => { throw new AcError('a generated section cannot vary itself'); });
    variants.push(tag('sections', () => variantOutput(env, member, ctx.rng.u32()) as SectionOutput));
    // The first variant starts at 0; the offset applies to the ones after it.
    offsets.push(i === 0 ? 0 : tag('offset', () => toNum(offset.next(ctx), ctx, 'offset').v * 1000));
  }
  if (parallel) return combine(variants.map((section, i) => ({ section, at: offsets[i] })));
  return inSequence(variants.map((section, i) => ({ section, gapAfter: offsets[i + 1] ?? 0 })));
}

// ---------- communities ----------

/** A community: sections (or communities) joined in name only; it plays them together. */
function makeCommunity(rec: ObjectRecord, env: Environment): SectionOutput {
  const names = tag('objects', () => readAll(fieldText(rec, 'objects')).map(nameOfValue));
  if (!names.length) throw tag('objects', () => { throw new AcError('name the sections of the community'); });
  const members = names.map((n) => tag('objects', () => sectionOf(env, n, 'objects')));
  return { ...combine(members.map((section) => ({ section, at: 0 }))), members: names };
}

/** NUMBER members, each a section from EXPRESSION (e.g. (remake&vary pitch1 rhythm1 s1)). */
function makeGeneratedCommunity(rec: ObjectRecord, ctx: Ctx): SectionOutput {
  const n = countField(rec, 'number', ctx);
  const src = tag('expression', () => toSource(evaluate(readOne(fieldText(rec, 'expression')), ctx)));
  const members = Array.from({ length: n }, (_, i) => tag('expression', () => {
    const v = resolveObject(src.next(ctx), ctx);
    if (v.t !== 'obj' || v.kind !== 'section') throw new AcError(`member ${i + 1} is not a section: ${print(v)}`);
    return (v.data as { section: SectionOutput }).section;
  }));
  return { ...combine(members.map((section) => ({ section, at: 0 }))), members: members.map((_, i) => `${rec.name} ${i + 1}`) };
}

// ---------- schemes ----------

function makeScheme(rec: ObjectRecord): SchemeOutput {
  return tag('objects', () => {
    const objects = readAll(fieldText(rec, 'objects')).map(nameOfValue);
    if (!objects.length) throw new AcError('list the objects to make, in order');
    return { objects };
  });
}

/** Make every object of a scheme, in its order. Returns the names made. */
export function applyScheme(env: Environment, name: string, seed: number = Rng.freshSeed(), depth = 0): string[] {
  const rec = env.records.get(name.toLowerCase());
  if (!rec || rec.type !== 'scheme') throw new AcError(`${name} is not a scheme`);
  if (depth > 20) throw new AcError('schemes include each other in a loop');
  const objects = rec.output ? (rec.output as SchemeOutput).objects : makeScheme(rec).objects;
  const rng = new Rng(seed);
  const made: string[] = [];
  for (const n of objects) {
    const r = env.records.get(n.toLowerCase());
    if (!r) throw new AcError(`scheme ${rec.name}: ${n} is not an object (specify it first)`);
    if (r.type === 'scheme') made.push(...applyScheme(env, r.name, rng.u32(), depth + 1));
    else { makeObject(env, r, rng.u32()); made.push(r.name); }
  }
  return made;
}

// ---------- variants ----------

/** The output an object's input gives with a new seed, without storing it. */
export function variantOutput(env: Environment, rec: ObjectRecord, seed: number = Rng.freshSeed()): ObjectOutput {
  if (rec.type === 'controller' || rec.type === 'scheme') throw new AcError(`a ${rec.type} has no variants`);
  return computeOutput(env, rec, new Ctx(env, seed));
}

/** The environment value of a variant, for vary and remake&vary. */
export function variantValue(env: Environment, rec: ObjectRecord, seed?: number): ObjV {
  const out = variantOutput(env, rec, seed);
  const tmp: ObjectRecord = { ...rec, name: `${rec.name}-variant`, output: out };
  return publish(tmp);
}

function computeOutput(env: Environment, rec: ObjectRecord, ctx: Ctx): ObjectOutput {
  switch (rec.type) {
    case 'data-section': return makeDataSection(rec.input as unknown as DataSectionInput, ctx);
    case 'shape': return makeShape(rec, ctx);
    case 'mask': return makeMask(rec, ctx);
    case 'stockpile': return makeStockpile(rec, ctx);
    case 'sequential-section': return makeSequential(rec, env);
    case 'parallel-section': return makeParallel(rec, env);
    case 'timed-section': return makeTimed(rec, env);
    case 'generate-sequential': return makeGenerated(rec, env, ctx, false);
    case 'generate-parallel': return makeGenerated(rec, env, ctx, true);
    case 'controller': return makeController(rec, ctx);
    case 'scheme': return makeScheme(rec);
    case 'transform': return makeTransform(rec, ctx);
    case 'filter': return makeFilter(rec, ctx);
    case 'derived': return makeDerived(rec, ctx);
    case 'density-section': return makeDensitySection(rec.input as unknown as DensitySectionInput, ctx);
    case 'density-curve-section': return makeDensityCurveSection(rec.input as unknown as DensityCurveInput, ctx);
    case 'note-section': return makeNoteSection(rec.input as unknown as NoteSectionInput, ctx);
    case 'structured-section': return makeStructuredSection(rec.input as unknown as StructuredInput, ctx);
    case 'data-stream': case 'note-stream': case 'controller-stream': case 'program-stream':
    case 'parallel-stream': case 'generate-parallel-stream':
      return checkStream(env, rec, ctx);
    case 'rule-stockpile': return tag('rules', () => parseRules(fieldText(rec, 'rules')));
    case 'sound-file': return makeSound(rec.input, env, ctx);
    case 'community': return makeCommunity(rec, env);
    case 'generate-community': return makeGeneratedCommunity(rec, ctx);
    case 'controller-value': return makeMidiValue('cc', rec.input, ctx);
    case 'controller-data': return makeMidiData('cc', rec.input, ctx);
    case 'controller-density': return makeMidiDensity('cc', rec.input, ctx);
    case 'program-change': return makeMidiValue('pc', rec.input, ctx);
    case 'program-data': return makeMidiData('pc', rec.input, ctx);
    case 'program-density': return makeMidiDensity('pc', rec.input, ctx);
    case 'code': return tag('code', () => ({
      functions: runCode((rec.input.language === 'javascript' ? 'javascript' : 'lisp'), rec.input.code ?? '', codeFunctions(env, rec.name), env, ctx),
    }));
    case 'imported':
      if (rec.output) return rec.output;
      throw new AcError(`${rec.name} was imported from a MIDI file; import the file again to restore it`);
  }
}

/** The functions a code object defined when it was last made. */
function codeFunctions(env: Environment, name: string): string[] {
  const out = env.records.get(name.toLowerCase())?.output as CodeOutput | undefined;
  return out?.functions ?? [];
}

/** A section from the notes of a MIDI file (notes starting and ending together on one channel become chords). */
export function importMidi(env: Environment, name: string, data: Uint8Array, file: string): MakeResult {
  checkName(name, env);
  const r = readMidi(data);
  if (!r.notes.length) throw new AcError(`${file} contains no notes`);
  const notes: SectionOutput['notes'] = [];
  for (const n of r.notes) {
    const prev = notes[notes.length - 1];
    if (prev && prev.start === n.start && prev.dur === n.dur && prev.ch === n.ch && prev.vel === n.vel) {
      prev.pitch = [...(Array.isArray(prev.pitch) ? prev.pitch : [prev.pitch]), n.pitch as number];
    } else notes.push({ ...n });
  }
  const end = notes.reduce((m, x) => Math.max(m, x.start + x.dur), 0);
  // The clock is the length of a quarter note, so extracted rhythms come out in quarters.
  const output: SectionOutput = { notes, duration: end, count: notes.length, clock: r.tempo / 1000 };
  const rec: ObjectRecord = { name, type: 'imported', input: { file }, output, seed: 0, madeAt: Date.now(), stale: false };
  env.records.set(name.toLowerCase(), rec);
  env.setObject(publish(rec));
  return { record: rec, staled: markDependantsStale(env, name) };
}

// ---------- transform, filter and derived objects ----------

/** The made object a SOURCE field names (a section, stockpile or list). */
function sourceValue(rec: ObjectRecord, ctx: Ctx): Value {
  return tag('source', () => {
    const v = resolveObject(evaluate(readOne(fieldText(rec, 'source')), ctx), ctx);
    if (v.t === 'obj' && v.kind === 'section') return v;
    if (v.t === 'obj' && v.kind === 'stockpile') return v;
    if (sequenceOf(v)) return v;
    throw new AcError(`the source should be a made section or stockpile, got ${typeName(v)} ${print(v)}`);
  });
}

const TRANSFORM_FIELDS: [string, Param][] = [
  ['pitch', 'pitch'], ['tempo', 'tempo'], ['attacks', 'attack'], ['duration', 'duration'],
  ['velocity', 'velocity'], ['channel', 'channel'], ['whatever', 'whatever'],
];

function makeTransform(rec: ObjectRecord, ctx: Ctx): ObjectOutput {
  const src = sourceValue(rec, ctx);
  const fields: TransformFields = {};
  for (const [f, p] of TRANSFORM_FIELDS) {
    const text = rec.input[f]?.trim();
    if (text) fields[p] = tag(f, () => evaluate(readOne(text), ctx));
  }
  if (!Object.keys(fields).length) throw new AcError('give a transformer in at least one field, e.g. pitch (transpose 12)');
  if (src.t === 'obj' && src.kind === 'section') {
    let sec = (src.data as { section: SectionOutput }).section;
    // (controller-transform 'value ...) in WHATEVER changes the controller messages only.
    if (isCtrlSpec(fields.whatever, 'ctrl-transform')) { sec = tag('whatever', () => transformCtrl(sec, fields.whatever as ObjV, ctx)); delete fields.whatever; }
    return Object.keys(fields).length ? transformSection(sec, fields, ctx) : sec;
  }
  return { values: tag('whatever', () => transformValues(sequenceOf(src) ?? [], fields, ctx)) };
}

const truthyText = (t: string | undefined) => !!t && !/^\s*(nil|false|no|0)?\s*$/i.test(t);

function makeFilter(rec: ObjectRecord, ctx: Ctx): ObjectOutput {
  const src = sourceValue(rec, ctx);
  const filter = tag('filter', () => evaluate(readOne(fieldText(rec, 'filter')), ctx));
  const param = tag('parameter', () => normParam(readOne(rec.input.parameter?.trim() || 'whatever')));
  const gaps = rec.input.gaps === undefined ? true : truthyText(rec.input.gaps);
  if (src.t === 'obj' && src.kind === 'section') {
    if (isCtrlSpec(filter, 'ctrl-filter')) return tag('filter', () => filterCtrl((src.data as { section: SectionOutput }).section, filter, ctx, passes));
    return tag('filter', () => filterSection((src.data as { section: SectionOutput }).section, filter, param, gaps, ctx));
  }
  return { values: tag('filter', () => filterValues(sequenceOf(src) ?? [], filter, ctx)) };
}

function makeDerived(rec: ObjectRecord, ctx: Ctx): ObjectOutput {
  const v = tag('expression', () => evaluate(readOne(fieldText(rec, 'expression')), ctx));
  if (v.t === 'obj' && v.kind === 'section') return (v.data as { section: SectionOutput }).section;
  if (v.t === 'obj' && v.kind === 'stockpile') return { values: (v.data as { values: Value[] }).values };
  if (v.t === 'obj' && v.kind === 'shape') return { points: (v.data as ShapeData).points };
  if (v.t === 'obj' && v.kind === 'mask') { const m = v.data as MaskData; return { top: m.top, bottom: m.bottom }; }
  const seq = sequenceOf(v);
  if (seq) return { values: seq };
  throw tag('expression', () => { throw new AcError(`the expression should give a section, stockpile, shape, mask or list, got ${typeName(v)} ${print(v)}`); });
}

function fieldText(rec: ObjectRecord, f: string): string {
  const text = rec.input[f];
  if (!text || !text.trim()) {
    const e = new AcError(`${f} is empty`);
    e.field = f;
    throw e;
  }
  return text;
}

function tag<T>(f: string, fn: () => T): T {
  try { return fn(); } catch (e) { if (e instanceof AcError && !e.field) e.field = f; throw e; }
}

/** A count field: a number, or one value from a generator. */
function countField(rec: ObjectRecord, f: string, ctx: Ctx): number {
  return tag(f, () => {
    const v = evaluate(readOne(fieldText(rec, f)), ctx);
    const x = v.t === 'closure' ? v.src.next(ctx) : v;
    if (x.t !== 'int' && x.t !== 'float') throw new AcError(`${f} should be a count, got ${typeName(x)} ${print(x)}`);
    const n = Math.round(x.v);
    if (n < 1) throw new AcError(`${f} must be at least 1`);
    return n;
  });
}

/** Numbers typed one after another (an optional quote and parentheses are accepted). */
function numberList(rec: ObjectRecord, f: string, ctx: Ctx): number[] {
  return tag(f, () => {
    let forms = readAll(fieldText(rec, f));
    if (forms.length === 1 && forms[0].t === 'list') {
      const l = forms[0];
      forms = l.items[0]?.t === 'sym' && l.items[0].name === 'quote' && l.items[1]?.t === 'list' ? l.items[1].items : l.items;
    }
    const nums = forms.map((v) => toNum(v, ctx, f).v);
    if (nums.length === 0) throw new AcError(`${f} needs at least one number`);
    return nums;
  });
}

/** N numbers pulled from a generator field. */
function generatedNumbers(rec: ObjectRecord, f: string, n: number, ctx: Ctx): number[] {
  return tag(f, () => {
    const src = toSource(evaluate(readOne(fieldText(rec, f)), ctx));
    return Array.from({ length: n }, () => toNum(src.next(ctx), ctx, f).v);
  });
}

/**
 * Specified and drawn points are the corners of a line: they are joined by straight
 * segments into DEFAULT_SHAPE_POINTS points, like the default shapes, so a mask given as
 * '(50 100 50) widens and narrows smoothly rather than in three steps.
 */
function breakpoints(pts: number[]): number[] {
  const n = DEFAULT_SHAPE_POINTS;
  if (pts.length >= n || pts.length < 2) return pts;
  return Array.from({ length: n }, (_, i) => {
    const x = (i * (pts.length - 1)) / (n - 1);
    const k = Math.min(pts.length - 2, Math.floor(x));
    return pts[k] + (pts[k + 1] - pts[k]) * (x - k);
  });
}

function makeShape(rec: ObjectRecord, ctx: Ctx): ShapeData {
  if (rec.mode === 'generate') {
    const n = countField(rec, 'number', ctx);
    ctx.fromNumber = n;
    return { points: generatedNumbers(rec, 'generator', n, ctx) };
  }
  return { points: breakpoints(numberList(rec, 'values', ctx)) };
}

function makeMask(rec: ObjectRecord, ctx: Ctx): MaskData {
  if (rec.mode === 'generate') {
    const n = countField(rec, 'number', ctx);
    ctx.fromNumber = n;
    return { top: generatedNumbers(rec, 'top', n, ctx), bottom: generatedNumbers(rec, 'bottom', n, ctx) };
  }
  return { top: breakpoints(numberList(rec, 'top', ctx)), bottom: breakpoints(numberList(rec, 'bottom', ctx)) };
}

function makeStockpile(rec: ObjectRecord, ctx: Ctx): { values: Value[] } {
  const mode = rec.mode ?? 'specify';
  const field = (f: string) => fieldText(rec, f);
  if (mode === 'specify') {
    // Values separated by spaces, no quote: c3 c#3 64 (60 64 67)
    return tag('values', () => ({ values: readAll(field('values')).map((v) => (v.t === 'list' && v.items[0]?.t === 'sym' && v.items[0].name === 'quote' ? v.items[1] : v)) }));
  }
  if (mode === 'generate') {
    const n = tag('number', () => {
      const v = evaluate(readOne(field('number')), ctx);
      const x = v.t === 'closure' ? v.src.next(ctx) : v;
      if (x.t !== 'int' && x.t !== 'float') throw new AcError(`number should be a count, got ${typeName(x)} ${print(x)}`);
      return Math.round(x.v);
    });
    ctx.fromNumber = n;
    return tag('generator', () => {
      const src = toSource(evaluate(readOne(field('generator')), ctx));
      const values: Value[] = [];
      for (let i = 0; i < n; i++) values.push(src.next(ctx));
      return { values };
    });
  }
  // construct: an expression that returns a list
  return tag('expression', () => {
    const v = evaluate(readOne(field('expression')), ctx);
    const s = sequenceOf(v);
    if (!s) throw new AcError(`a constructed stockpile needs an expression that returns a list, got ${typeName(v)} ${print(v)}`);
    return { values: [...s] };
  });
}

export interface MakeResult { record: ObjectRecord; staled: string[] }

/** Make (or remake) an object; publishes it and marks dependants stale. */
export function makeObject(env: Environment, rec: ObjectRecord, seed: number = Rng.freshSeed()): MakeResult {
  checkName(rec.name, env);
  const ctx = new Ctx(env, seed);
  pendingState = undefined;
  const output = computeOutput(env, rec, ctx);
  const made: ObjectRecord = { ...rec, name: rec.name, output, seed, madeAt: Date.now(), stale: false, edited: false };
  env.records.set(rec.name.toLowerCase(), made);
  env.setObject(publish(made));
  pendingState = undefined;
  // Objects using a code object's functions now hold outdated values too.
  const fns = rec.type === 'code' ? (output as CodeOutput).functions : [];
  const staled = [rec.name, ...fns].flatMap((n) => markDependantsStale(env, n));
  return { record: made, staled: [...new Set(staled)] };
}

/** Anything that used this object now holds outdated values. */
function markDependantsStale(env: Environment, name: string): string[] {
  const staled: string[] = [];
  const key = name.toLowerCase();
  for (const [k, other] of env.records) {
    // A scheme only lists names to make, so it never holds outdated values.
    if (k === key || !other.output || other.type === 'scheme') continue;
    if (referencedNames(other).has(key)) {
      env.records.set(k, { ...other, stale: true });
      staled.push(other.name);
    }
  }
  return staled;
}

/**
 * Replace a made section's notes by hand (the event table). The record is marked
 * edited: making it again from its input would lose the edits.
 */
export function editSection(env: Environment, name: string, notes: SectionOutput['notes']): MakeResult {
  const rec = env.records.get(name.toLowerCase());
  if (!rec?.output || !Array.isArray((rec.output as SectionOutput).notes)) throw new AcError(`${name} is not a made section`);
  const old = rec.output as SectionOutput;
  for (const n of notes) {
    const ps = Array.isArray(n.pitch) ? n.pitch : [n.pitch];
    if (ps.some((p) => !Number.isFinite(p) || p < 0 || p > 127)) throw new AcError('pitches should be 0-127');
    if (!(n.vel >= 0 && n.vel <= 127)) throw new AcError('velocity should be 0-127');
    if (!(n.ch >= 1 && n.ch <= 16)) throw new AcError('channel should be 1-16');
    if (!(n.start >= 0) || !(n.dur >= 0)) throw new AcError('start and duration should be 0 or more');
  }
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.ch - b.ch);
  const end = sorted.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  const output: SectionOutput = { ...old, notes: sorted, count: sorted.length, duration: Math.max(old.duration, end) };
  const edited: ObjectRecord = { ...rec, output, edited: true };
  env.records.set(rec.name.toLowerCase(), edited);
  env.setObject(publish(edited));
  return { record: edited, staled: markDependantsStale(env, rec.name) };
}

/** Save input only (top-down work); the object is not usable until made. */
export function specifyObject(env: Environment, rec: ObjectRecord) {
  checkName(rec.name, env);
  env.records.set(rec.name.toLowerCase(), { ...rec, output: undefined, seed: undefined, madeAt: undefined });
}

export function removeObject(env: Environment, name: string) {
  for (const f of codeFunctions(env, name)) env.userFns.delete(f);
  env.records.delete(name.toLowerCase());
  env.objects.delete(name.toLowerCase());
}

/** Rebuild the published values from saved records (after loading). */
export function republishAll(env: Environment) {
  env.clearObjects();
  // Code objects first: their functions may be needed by everything else.
  for (const rec of env.records.values()) {
    if (rec.type !== 'code' || !rec.output) continue;
    try { runCode(rec.input.language === 'javascript' ? 'javascript' : 'lisp', rec.input.code ?? '', [], env, new Ctx(env, rec.seed)); env.setObject(publish(rec)); }
    catch { /* shown as an error when the code object is made again */ }
  }
  const controllers: ObjectRecord[] = [];
  for (const rec of env.records.values()) {
    if (!rec.output || rec.type === 'code') continue;
    if (rec.type === 'controller') controllers.push(rec); else env.setObject(publish(rec));
  }
  // A controller's memory is not saved: it starts again, keeping its history display.
  // Controllers can use other controllers (sync), so retry until nothing more resolves.
  let left = controllers;
  for (let pass = 0; pass < 5 && left.length; pass++) {
    const next: ObjectRecord[] = [];
    for (const rec of left) {
      try {
        const v = evaluate(readOne(rec.input.values ?? ''), new Ctx(env, rec.seed));
        pendingState = newController(toSource(v), (rec.output as ControllerOutput).history ?? []);
        env.setObject(publish(rec));
      } catch { next.push(rec); }
      pendingState = undefined;
    }
    left = next;
  }
}

// adjust-internal-representation changes a made section the way the event table does.
sectionEditor.edit = (env, name, notes) => {
  if (!env.records.has(name.toLowerCase())) throw new AcError(`${name} is not a made section of the project`);
  editSection(env, name, notes);
};
