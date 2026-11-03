// The function table. Every library function is declared once here, with its
// signature, so argument binding, error messages and help share one source.

import type { Ctx } from './context.js';
import { AcError } from './errors.js';
import { type Value, type FnV, print, typeName } from './values.js';

export type FnKind = 'generator' | 'tool' | 'transformer' | 'filter' | 'lisp';

export type Family =
  | 'random' | 'series' | 'lines' | 'masks' | 'chaos' | 'pitch' | 'chords'
  | 'rhythm' | 'arithmetic' | 'lists' | 'transformers' | 'filters'
  | 'controllers' | 'inspection' | 'lisp';

/** Bound arguments: required and optional by name, keys by name, rest as a list. */
export type Args = Record<string, Value | undefined> & { rest?: Value[] };

export interface FnDef {
  name: string;
  aliases?: string[];
  kind: FnKind;
  family: Family;
  /** Required positional parameters. */
  params?: string[];
  /** &optional parameters (default nil unless given). */
  optional?: (string | [string, Value])[];
  /** &rest parameter name. Cannot be combined with keys. */
  rest?: string;
  /** &key parameters and their defaults (undefined = nil). */
  keys?: Record<string, Value | undefined>;
  /** One-line summary, written fresh for this project. */
  summary?: string;
  impl: (a: Args, ctx: Ctx) => Value;
}

const table = new Map<string, FnDef>();

export function define(def: FnDef): FnDef {
  for (const n of [def.name, ...(def.aliases ?? [])]) {
    const key = n.toLowerCase();
    if (table.has(key)) throw new Error(`Duplicate definition: ${key}`);
    table.set(key, def);
  }
  return def;
}

export function lookupFn(name: string): FnDef | undefined {
  return table.get(name.toLowerCase());
}

export function allDefs(): FnDef[] {
  return [...new Set(table.values())];
}

export function allNames(): string[] {
  return [...table.keys()];
}

/** The signature as the toolbox prints it, e.g. (walk starting-point next-step &optional lower upper). */
export function signature(def: FnDef): string {
  const parts = [def.name, ...(def.params ?? [])];
  if (def.optional?.length) parts.push('&optional', ...def.optional.map((o) => (typeof o === 'string' ? o : o[0])));
  if (def.rest) parts.push(def.rest + ' ...');
  if (def.keys && Object.keys(def.keys).length) parts.push('&key', ...Object.keys(def.keys));
  return '(' + parts.join(' ') + ')';
}

/** Bind evaluated arguments to a definition's parameters. */
export function bindArgs(def: FnDef, args: Value[]): Args {
  const out: Args = {};
  const req = def.params ?? [];
  const opt = def.optional ?? [];
  if (args.length < req.length) {
    throw new AcError(
      `needs ${req.length} argument${req.length === 1 ? '' : 's'} but got ${args.length}. Usage: ${signature(def)}`,
    );
  }
  let i = 0;
  for (const p of req) out[p] = args[i++];
  for (const o of opt) {
    const [name, dflt] = typeof o === 'string' ? [o, undefined] : o;
    // A keyword where an optional would go starts the keyword section.
    if (i < args.length && !(def.keys && args[i].t === 'kw')) out[name] = args[i++];
    else out[name] = dflt;
  }
  if (def.rest) {
    out.rest = args.slice(i);
    return out;
  }
  if (def.keys) {
    for (const [k, d] of Object.entries(def.keys)) out[k] = d;
    while (i < args.length) {
      const k = args[i];
      if (k.t !== 'kw') throw new AcError(`too many arguments (unexpected ${print(k)}). Usage: ${signature(def)}`);
      if (!(k.name in def.keys)) {
        throw new AcError(`unknown keyword :${k.name}. Usage: ${signature(def)}`);
      }
      if (i + 1 >= args.length) throw new AcError(`keyword :${k.name} needs a value`);
      out[k.name] = args[i + 1];
      i += 2;
    }
    return out;
  }
  if (i < args.length) {
    throw new AcError(`too many arguments (${args.length}). Usage: ${signature(def)}`);
  }
  return out;
}

/** A library function as a first-class value (for #'f and passing functions around). */
export function fnValue(def: FnDef, ctxCall: (def: FnDef, args: Value[], ctx: Ctx) => Value): FnV {
  return { t: 'fn', name: def.name, call: (args, ctx) => ctxCall(def, args, ctx) };
}

export function describeType(v: Value): string {
  return `${typeName(v)} ${print(v)}`;
}
