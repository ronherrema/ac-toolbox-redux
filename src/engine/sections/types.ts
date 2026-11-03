export interface Note {
  /** ms from the start of the section */
  start: number;
  /** ms */
  dur: number;
  /** MIDI note number, or an array for a chord; fractions are microtones */
  pitch: number | number[];
  vel: number;
  /** 1-16 */
  ch: number;
}

export interface SectionOutput {
  notes: Note[];
  /** ms, including trailing rests */
  duration: number;
  /** number of events generated, rests included */
  count: number;
  /** the clock unit used, in ms (for the export tempo) */
  clock?: number;
}

export const pitchesOf = (n: Note): number[] => (Array.isArray(n.pitch) ? n.pitch : [n.pitch]);
