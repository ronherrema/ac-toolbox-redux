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

/** A MIDI controller value (cc) or program change (pc) at a time in the section. */
export interface Ctrl {
  /** ms from the start of the section */
  start: number;
  type: 'cc' | 'pc';
  /** controller number 0-127 (cc); unused for pc */
  number: number;
  /** controller value 0-127, or program 1-128 */
  value: number;
  /** 1-16 */
  ch: number;
}

export interface SectionOutput {
  /** controller values and program changes (MIDI objects, and sections combined with them) */
  ctrl?: Ctrl[];
  notes: Note[];
  /** ms, including trailing rests */
  duration: number;
  /** number of events generated, rests included */
  count: number;
  /** a community: the names of its members (played together) */
  members?: string[];
  /** the clock unit used, in ms (for the export tempo) */
  clock?: number;
}

export const pitchesOf = (n: Note): number[] => (Array.isArray(n.pitch) ? n.pitch : [n.pitch]);
