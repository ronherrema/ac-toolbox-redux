import type { Ctx } from '../context.js';
import { AcError } from '../errors.js';
import { toNum, toSource, type Num, type Source } from '../source.js';
import type { Value } from '../values.js';

export const given = (v: Value | undefined): v is Value => v !== undefined && v.t !== 'nil';

/** A number fixed when a generator is created; a generator argument is applied once. */
export function once(v: Value, ctx: Ctx, what: string): Num {
  if (v.t === 'closure') return toNum(v.src.next(ctx), ctx, what);
  return toNum(v, ctx, what);
}

/** A source for a numeric argument that may vary over time. */
export function numSource(v: Value): Source {
  return toSource(v);
}

/** Pull a number and require it to be finite. */
export function pull(src: Source, ctx: Ctx, what: string): Num {
  const n = toNum(src.next(ctx), ctx, what);
  if (!Number.isFinite(n.v)) throw new AcError(`${what} is not a finite number`);
  return n;
}

/** Positive integer count fixed at creation. */
export function count(v: Value, ctx: Ctx, what: string): number {
  const n = once(v, ctx, what);
  const r = Math.round(n.v);
  if (r < 0) throw new AcError(`${what} should not be negative, got ${n.v}`);
  return r;
}

export const DEFAULT_STOP = 1000;
