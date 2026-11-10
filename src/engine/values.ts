// Typed values. Integers and floats are distinct because the toolbox's
// "integer in, integer out" rule depends on whether 60 or 60.0 was typed.

import type { Source } from './source.js';

export type Value =
  | IntV
  | FloatV
  | SymV
  | KwV
  | StrV
  | ListV
  | NilV
  | TrueV
  | ClosureV
  | FnV
  | ObjV;

export interface IntV { t: 'int'; v: number }
export interface FloatV { t: 'float'; v: number }
export interface SymV { t: 'sym'; name: string }
export interface KwV { t: 'kw'; name: string }
export interface StrV { t: 'str'; v: string }
export interface ListV { t: 'list'; items: Value[] }
export interface NilV { t: 'nil' }
export interface TrueV { t: 'true' }
/** What a generator call returns: a source to pull values from. */
export interface ClosureV { t: 'closure'; name: string; src: Source }
/** A callable: a library function or a lambda. */
export interface FnV { t: 'fn'; name: string; call: (args: Value[], ctx: import('./context.js').Ctx) => Value }
/** A named toolbox object (stockpile, shape, section...). */
export interface ObjV { t: 'obj'; name: string; kind: string; data: unknown }

export const NIL: NilV = { t: 'nil' };
export const T: TrueV = { t: 'true' };

export const int = (v: number): IntV => ({ t: 'int', v: Math.trunc(v) });
export const float = (v: number): FloatV => ({ t: 'float', v });
export const sym = (name: string): SymV => ({ t: 'sym', name: name.toLowerCase() });
export const kw = (name: string): KwV => ({ t: 'kw', name: name.toLowerCase() });
export const str = (v: string): StrV => ({ t: 'str', v });
export const list = (items: Value[]): ListV => ({ t: 'list', items });
export const bool = (b: boolean): Value => (b ? T : NIL);

/** A number value of the given integer-ness. */
export const num = (v: number, isInt: boolean): IntV | FloatV =>
  isInt ? int(Math.round(v)) : float(v);

export const isNum = (x: Value): x is IntV | FloatV => x.t === 'int' || x.t === 'float';
export const isList = (x: Value): x is ListV => x.t === 'list';
export const isNil = (x: Value): boolean => x.t === 'nil' || (x.t === 'list' && x.items.length === 0);
export const truthy = (x: Value): boolean => !isNil(x);

export function typeName(x: Value): string {
  switch (x.t) {
    case 'int': return 'integer';
    case 'float': return 'float';
    case 'sym': return 'symbol';
    case 'kw': return 'keyword';
    case 'str': return 'string';
    case 'list': return 'list';
    case 'nil': return 'nil';
    case 'true': return 't';
    case 'closure': return 'generator';
    case 'fn': return 'function';
    case 'obj': return x.kind;
  }
}

/** Print a float the way the toolbox's output windows do: up to 3 decimals, always with a point. */
export function fmtFloat(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const r = Math.round(v * 1000) / 1000;
  const s = r.toFixed(3).replace(/0+$/, '');
  return s.endsWith('.') ? s + '0' : s;
}

export function print(x: Value): string {
  switch (x.t) {
    case 'int': return String(x.v);
    case 'float': return fmtFloat(x.v);
    case 'sym': return x.name;
    case 'kw': return ':' + x.name;
    case 'str': return JSON.stringify(x.v);
    case 'list': {
      const h = x.items[0];
      if (x.items.length === 2 && h.t === 'sym' && h.name === 'quote') return "'" + print(x.items[1]);
      if (x.items.length === 2 && h.t === 'sym' && h.name === 'function') return "#'" + print(x.items[1]);
      return '(' + x.items.map(print).join(' ') + ')';
    }
    case 'nil': return 'nil';
    case 'true': return 't';
    case 'closure': return `#<generator ${x.name}>`;
    case 'fn': return `#<function ${x.name}>`;
    case 'obj': return x.kind === 'structure' ? x.name : `#<${x.kind} ${x.name}>`;
  }
}

/** Structural equality, as Lisp EQUAL (numbers compare by value and type). */
export function equal(a: Value, b: Value): boolean {
  if (isNil(a) && isNil(b)) return true;
  if (a.t !== b.t) {
    // 60 and 60.0 are EQL-different in Lisp but the toolbox compares pitches numerically;
    // callers that need numeric comparison use numEq.
    return false;
  }
  switch (a.t) {
    case 'int': case 'float': return a.v === (b as IntV).v;
    case 'sym': case 'kw': return a.name === (b as SymV).name;
    case 'str': return a.v === (b as StrV).v;
    case 'list': {
      const bi = (b as ListV).items;
      return a.items.length === bi.length && a.items.every((x, i) => equal(x, bi[i]));
    }
    default: return a === b;
  }
}
