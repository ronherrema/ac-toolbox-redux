// A section's notes as note-on/note-off events in ms: chords split, pitches and
// velocities rounded, overlapping notes on the same key resolved.

import { pitchesOf, type Ctrl, type Note } from '../sections/types.js';

export interface MidiEvent {
  /** ms */
  time: number;
  /** note on/off, controller value, program change */
  kind: 'on' | 'off' | 'cc' | 'pc';
  ch: number;   // 1-16
  key: number;  // 0-127: the key, or the controller number (cc), or the program 0-127 (pc)
  vel: number;  // 1-127 for on, 0 for off, the value for cc
}

export interface EventOptions {
  /** ms subtracted from every duration (the original's midi-articulation); default 0 */
  articulation?: number;
  /**
   * For live playback: when a key is struck again on the same channel just as (or before)
   * the previous note on it ends, end that note this many ms before the new one starts.
   * Messages with the same timestamp can reach a synth out of order (Chromium on Linux), and
   * a note-off arriving just after the new note-on cuts the new note off. Default 0 (files).
   */
  repeatGapMs?: number;
}

/** The gap used for playback through Web MIDI. */
export const REPEAT_GAP_MS = 2;

export interface EventList { events: MidiEvent[]; warnings: string[] }

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function toEvents(notes: Note[], opts: EventOptions = {}, ctrl: Ctrl[] = []): EventList {
  const warnings: string[] = [];
  let skippedZero = 0, rounded = false;
  type Raw = { on: number; off: number; ch: number; key: number; vel: number };
  const raw: Raw[] = [];
  for (const n of notes) {
    const vel = Math.round(n.vel);
    if (vel <= 0) { skippedZero++; continue; }
    const off = n.start + Math.max(1, n.dur - (opts.articulation ?? 0));
    for (const p of pitchesOf(n)) {
      if (!Number.isInteger(p)) rounded = true;
      raw.push({ on: n.start, off, ch: n.ch, key: clamp(Math.round(p), 0, 127), vel: clamp(vel, 1, 127) });
    }
  }
  if (skippedZero) warnings.push(`${skippedZero} note${skippedZero === 1 ? '' : 's'} with velocity 0 skipped (MIDI reads velocity 0 as note-off)`);
  if (rounded) warnings.push('Microtonal pitches were rounded to the nearest semitone');

  // Same key on the same channel: end the sounding note where the new one starts,
  // and play a key only once if two notes start together.
  raw.sort((a, b) => a.on - b.on || a.ch - b.ch || a.key - b.key);
  const sounding = new Map<string, Raw>();
  const kept: Raw[] = [];
  const gap = Math.max(0, opts.repeatGapMs ?? 0);
  for (const r of raw) {
    const id = `${r.ch}:${r.key}`;
    const prev = sounding.get(id);
    if (prev && prev.on === r.on && prev.off > r.on) { prev.off = Math.max(prev.off, r.off); prev.vel = Math.max(prev.vel, r.vel); continue; }
    if (prev && prev.off > r.on - gap) {
      // End the earlier note before the new one starts (by GAP, keeping at least half of it).
      prev.off = gap ? Math.max(prev.on + (r.on - prev.on) / 2, r.on - gap) : r.on;
    }
    sounding.set(id, r);
    kept.push(r);
  }
  const events: MidiEvent[] = [];
  for (const r of kept) {
    events.push({ time: r.on, kind: 'on', ch: r.ch, key: r.key, vel: r.vel });
    events.push({ time: r.off, kind: 'off', ch: r.ch, key: r.key, vel: 0 });
  }
  for (const c of ctrl) {
    events.push(c.type === 'cc'
      ? { time: c.start, kind: 'cc', ch: c.ch, key: clamp(Math.round(c.number), 0, 127), vel: clamp(Math.round(c.value), 0, 127) }
      : { time: c.start, kind: 'pc', ch: c.ch, key: clamp(Math.round(c.value) - 1, 0, 127), vel: 0 });
  }
  // Note-offs first at the same time, then controllers and program changes, then note-ons.
  const rank = { off: 0, pc: 1, cc: 2, on: 3 } as const;
  events.sort((a, b) => a.time - b.time || rank[a.kind] - rank[b.kind]);
  return { events, warnings };
}
