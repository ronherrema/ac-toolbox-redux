// Shapes (one line) and masks (two lines). Both are arrays of numbers in any
// range; they only gain meaning when converted to a range of values.

import { AcError } from './errors.js';
import type { ObjV, Value } from './values.js';

export interface ShapeData { points: number[] }
export interface MaskData { top: number[]; bottom: number[] }

/** Points used for the default shapes; matches the tutorial's printed conversions. */
export const DEFAULT_SHAPE_POINTS = 128;

const round = (x: number) => Math.floor(x + 0.5);

export function defaultShapes(): Record<string, number[]> {
  const n = DEFAULT_SHAPE_POINTS;
  const k = [...Array(n).keys()];
  return {
    // Points are i/n of the way along, like the sine (whose 128 points are one full period);
    // this reproduces the printed (convert-to-lookup-table line-shape 1 10 40 80).
    'line-shape': k.map((i) => round((100 * i) / n)),
    'sine-shape': k.map((i) => round(50 + 50 * Math.sin((2 * Math.PI * i) / n))),
    'expo-shape': k.map((i) => round((100 * (Math.exp((4 * i) / n) - 1)) / (Math.exp(4) - 1))),
  };
}

export const DEFAULT_SHAPE_NAMES = Object.keys(defaultShapes());

export function shapeObj(name: string, points: number[]): ObjV {
  return { t: 'obj', name, kind: 'shape', data: { points } satisfies ShapeData };
}
export function maskObj(name: string, top: number[], bottom: number[]): ObjV {
  return { t: 'obj', name, kind: 'mask', data: { top, bottom } satisfies MaskData };
}

export const isShape = (v: Value): v is ObjV => v.t === 'obj' && v.kind === 'shape';
export const isMask = (v: Value): v is ObjV => v.t === 'obj' && v.kind === 'mask';

/**
 * The index of the point read for value i of n: positions are spread evenly
 * from the first to the last point and rounded down.
 */
export function sampleIndex(i: number, n: number, len: number): number {
  if (n <= 1 || len <= 1) return 0;
  return Math.min(len - 1, Math.floor((i * (len - 1)) / (n - 1) + 1e-9));
}

/** Read n points evenly from an array (repeating points when n > length). */
export function resample(points: number[], n: number): number[] {
  if (points.length === 0) throw new AcError('The shape has no points');
  return Array.from({ length: n }, (_, i) => points[sampleIndex(i, n, points.length)]);
}

/** Make the two lines of a mask the same length (the longer length), so both can be read together. */
export function alignMask(m: MaskData): MaskData {
  const n = Math.max(m.top.length, m.bottom.length);
  return { top: resample(m.top, n), bottom: resample(m.bottom, n) };
}

/** Linear map from [a, b] to [c, d]; a flat line maps to the middle. */
export function scale(x: number, a: number, b: number, c: number, d: number): number {
  return a === b ? (c + d) / 2 : c + ((x - a) / (b - a)) * (d - c);
}

export function maskRange(m: MaskData): [number, number] {
  const all = [...m.top, ...m.bottom];
  return [Math.min(...all), Math.max(...all)];
}
