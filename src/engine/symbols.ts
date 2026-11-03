// Predefined symbols: pitch names and dynamics.

export interface Prefs {
  /** Octave number of middle C (MIDI 60): 4 (default, c4 = 60) or 3 (c3 = 60). */
  middleC: 3 | 4;
  /** ms subtracted from every note on playback (midi-articulation); default 0 */
  articulation?: number;
}

export const defaultPrefs = (): Prefs => ({ middleC: 4 });

const PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const PITCH_RE = /^([a-g])(#|f)?(-?\d+)$/;

/**
 * MIDI number for a pitch symbol such as c4, c#4, ef4, df4, c-1, g9.
 * Sharps are written #, flats f. Returns undefined if the name is not a
 * pitch or falls outside 0-127.
 */
export function pitchValue(name: string, prefs: Prefs): number | undefined {
  const m = PITCH_RE.exec(name);
  if (!m) return undefined;
  const acc = m[2] === '#' ? 1 : m[2] === 'f' ? -1 : 0;
  const octave = parseInt(m[3], 10);
  const midi = 12 * (octave + 1 + (4 - prefs.middleC)) + PC[m[1]] + acc;
  return midi >= 0 && midi <= 127 ? midi : undefined;
}

/**
 * Velocities for dynamic symbols. The manual gives only mf = 64; the others
 * are spaced in equal steps below mf and above it up to 127.
 */
export const DYNAMICS: Record<string, number> = {
  ppp: 20, pp: 31, p: 42, mp: 53, mf: 64, f: 85, ff: 106, fff: 127,
};

/** Value of a predefined numeric symbol, or undefined. */
export function builtinNumber(name: string, prefs: Prefs): number | undefined {
  if (name in DYNAMICS) return DYNAMICS[name];
  return pitchValue(name, prefs);
}

const NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

/** Note name for a MIDI number, e.g. 61 -> c#4. Fractions are rounded. */
export function noteName(midi: number, prefs: Prefs): string {
  const n = Math.round(midi);
  const octave = Math.floor(n / 12) - 1 - (4 - prefs.middleC);
  return NAMES[((n % 12) + 12) % 12] + octave;
}
