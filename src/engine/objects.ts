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
import { sequenceOf, toSource } from './source.js';
import { type ObjV, type Value, print, typeName } from './values.js';
import { DEFAULT_SHAPE_NAMES, DEFAULT_SHAPE_POINTS, maskObj, shapeObj, type MaskData, type ShapeData } from './shapes.js';
import { toNum } from './source.js';

export type ObjectType = 'data-section' | 'stockpile' | 'shape' | 'mask';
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
};

export interface ObjectRecord {
  name: string;
  type: ObjectType;
  /** stockpiles, shapes and masks */
  mode?: ObjectMode;
  /** field name -> expression text */
  input: Record<string, string>;
  output?: SectionOutput | { values: Value[] } | ShapeData | MaskData;
  seed?: number;
  comment?: string;
  madeAt?: number;
  /** an object it uses was remade after it */
  stale?: boolean;
}

export const NAME_RE = /^[^\s()'";]+$/;

export function checkName(name: string, env: Environment) {
  if (!name || !NAME_RE.test(name)) throw new AcError('A name must be one word with no spaces, quotes or parentheses');
  const n = name.toLowerCase();
  if (DEFAULT_SHAPE_NAMES.includes(n)) throw new AcError(`${name} is a built-in shape and cannot be replaced`);
  if (env.getObject(n) === undefined && /^[a-g](#|f)?-?\d+$/.test(n)) {
    throw new AcError(`${name} is a pitch name and cannot be used as an object name`);
  }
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
  const sec = rec.output as SectionOutput;
  return { t: 'obj', name: rec.name, kind: 'section', data: { section: sec } };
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
  const output = rec.type === 'data-section' ? makeDataSection(rec.input as unknown as DataSectionInput, ctx)
    : rec.type === 'shape' ? makeShape(rec, ctx)
    : rec.type === 'mask' ? makeMask(rec, ctx)
    : makeStockpile(rec, ctx);
  const made: ObjectRecord = { ...rec, name: rec.name, output, seed, madeAt: Date.now(), stale: false };
  env.records.set(rec.name.toLowerCase(), made);
  env.setObject(publish(made));
  // Anything that used this object now holds outdated values.
  const staled: string[] = [];
  for (const [k, other] of env.records) {
    if (k === rec.name.toLowerCase() || !other.output) continue;
    if (referencedNames(other).has(rec.name.toLowerCase())) {
      env.records.set(k, { ...other, stale: true });
      staled.push(other.name);
    }
  }
  return { record: made, staled };
}

/** Save input only (top-down work); the object is not usable until made. */
export function specifyObject(env: Environment, rec: ObjectRecord) {
  checkName(rec.name, env);
  env.records.set(rec.name.toLowerCase(), { ...rec, output: undefined, seed: undefined, madeAt: undefined });
}

export function removeObject(env: Environment, name: string) {
  env.records.delete(name.toLowerCase());
  env.objects.delete(name.toLowerCase());
}

/** Rebuild the published values from saved records (after loading). */
export function republishAll(env: Environment) {
  env.clearObjects();
  for (const rec of env.records.values()) if (rec.output) env.setObject(publish(rec));
}

