// The value-source protocol: anything a field or a time-varying argument can
// pull its next value from.

import type { Ctx } from './context.js';
import { AcError } from './errors.js';
import { builtinNumber, rhythmValue } from './symbols.js';
import { type ClosureV, type Value, typeName, print } from './values.js';

export interface Source {
  /** One value per application. */
  next(ctx: Ctx): Value;
  /** Start again from the beginning (controllers, schemes). */
  reset?(): void;
}

export class Constant implements Source {
  constructor(readonly value: Value) {}
  next(): Value { return this.value; }
}

/** A list read in order, wrapping to the start. */
export class Cycle implements Source {
  private i = 0;
  constructor(readonly items: Value[]) {
    if (items.length === 0) throw new AcError('An empty list cannot supply values');
  }
  next(): Value {
    const v = this.items[this.i];
    this.i = (this.i + 1) % this.items.length;
    return v;
  }
  reset() { this.i = 0; }
}

/** Wraps a function so every pull calls it. */
export class FnSource implements Source {
  constructor(readonly fn: (ctx: Ctx) => Value) {}
  next(ctx: Ctx): Value { return this.fn(ctx); }
}

/** A generator's closure value. */
export function closure(name: string, next: (ctx: Ctx) => Value, reset?: () => void): ClosureV {
  const src: Source = reset ? { next, reset } : { next };
  return { t: 'closure', name, src };
}

/** The values of a list, stockpile or other collection object, or undefined. */
/** Set by sections/structure.ts: the notes of a section as note values (for -choice generators). */
export const sectionItems: { of?: (v: Value) => Value[] } = {};

export function sequenceOf(v: Value): Value[] | undefined {
  if (v.t === 'list') return v.items;
  if (v.t === 'nil') return [];
  if (v.t === 'obj') {
    if (v.kind === 'section' && sectionItems.of) return sectionItems.of(v);
    const d = v.data as { values?: Value[] };
    if (Array.isArray(d?.values)) return d.values;
  }
  return undefined;
}

/** Like sequenceOf, but an error if the value is not a collection. */
export function needSequence(v: Value, what: string): Value[] {
  const s = sequenceOf(v);
  if (!s) throw new AcError(`${what} should be a list or stockpile, got ${typeName(v)} ${print(v)}`);
  if (s.length === 0) throw new AcError(`${what} is empty`);
  return s;
}

/**
 * Coerce any input to a source, as the toolbox does for every field and
 * every argument that "may vary over time".
 */
export function toSource(v: Value): Source {
  switch (v.t) {
    case 'closure': return v.src;
    case 'list': return new Cycle(v.items);
    case 'fn': return new FnSource((ctx) => v.call([], ctx));
    case 'obj': {
      const d = v.data as { values?: Value[]; source?: Source };
      if (d?.source) return d.source;            // controllers
      if (Array.isArray(d?.values)) return new Cycle(d.values); // stockpiles
      return new Constant(v);
    }
    default: return new Constant(v);
  }
}

/** A number with its integer-ness, after resolving pitch and dynamic symbols. */
export interface Num { v: number; isInt: boolean }

export function toNum(x: Value, ctx: Ctx, what = 'value'): Num {
  if (x.t === 'int') return { v: x.v, isInt: true };
  if (x.t === 'float') return { v: x.v, isInt: false };
  if (x.t === 'sym') {
    const n = builtinNumber(x.name, ctx.env.prefs);
    if (n !== undefined) return { v: n, isInt: true };
    const r = rhythmValue(x.name);
    if (r !== undefined) return { v: r, isInt: Number.isInteger(r) };
  }
  throw new AcError(`${what} should be a number, got ${typeName(x)} ${print(x)}`);
}

/** Pull one value from a source and require a number. */
export function pullNum(src: Source, ctx: Ctx, what?: string): Num {
  return toNum(src.next(ctx), ctx, what);
}
