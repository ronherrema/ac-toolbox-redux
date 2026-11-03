// The toolbox's numeric typing rule, in one place so every generator agrees:
// a result is an integer when all the inputs that bound it are integers,
// otherwise a float. :round quantises.

import type { Ctx } from './context.js';
import { AcError } from './errors.js';
import { toNum } from './source.js';
import { float, int, type Value, typeName, print } from './values.js';

/** Round x to a multiple of unit (unit > 0). */
export function roundTo(x: number, unit: number): number {
  if (!(unit > 0)) throw new AcError(`A rounding unit must be > 0, got ${unit}`);
  const r = Math.round(x / unit) * unit;
  // clean binary noise such as 60.50000000001
  return Math.round(r * 1e9) / 1e9;
}

/**
 * Build a result value.
 * - isInt: whether every bounding input was an integer
 * - round: the :round keyword value (nil/undefined, t, or a unit)
 */
export function numericResult(x: number, isInt: boolean, round?: Value, ctx?: Ctx): Value {
  if (round && round.t !== 'nil') {
    if (round.t === 'true') return int(Math.round(x));
    if (!ctx) throw new Error('numericResult: ctx needed for :round');
    const u = toNum(round, ctx, ':round');
    const r = roundTo(x, u.v);
    return isInt && u.isInt ? int(r) : float(r);
  }
  return isInt ? int(Math.round(x)) : float(x);
}

export function requireInt(x: Value, ctx: Ctx, what: string): number {
  const n = toNum(x, ctx, what);
  if (!n.isInt) {
    if (Number.isInteger(n.v)) return n.v;
    throw new AcError(`${what} should be an integer, got ${typeName(x)} ${print(x)}`);
  }
  return n.v;
}

/** Linear map of x from [a, b] to [c, d]. */
export function mapRange(x: number, a: number, b: number, c: number, d: number): number {
  if (a === b) return (c + d) / 2;
  return c + ((x - a) / (b - a)) * (d - c);
}
