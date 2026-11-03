// A section's notes as note-on/note-off events in ms: chords split, pitches and
// velocities rounded, overlapping notes on the same key resolved.

import { pitchesOf, type Note } from '../sections/types.js';

export interface MidiEvent {
  /** ms */
  time: number;
  kind: 'on' | 'off';
  ch: number;   // 1-16
  key: number;  // 0-127
  vel: number;  // 1-127 for on, 0 for off
}

export interface EventOptions {
  /** ms subtracted from every duration (the original's midi-articulation); default 0 */
  articulation?: number;
}

export interface EventList { events: MidiEvent[]; warnings: string[] }

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function toEvents(notes: Note[], opts: EventOptions = {}): EventList {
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
  for (const r of raw) {
    const id = `${r.ch}:${r.key}`;
    const prev = sounding.get(id);
    if (prev && prev.off > r.on) {
      if (prev.on === r.on) { prev.off = Math.max(prev.off, r.off); prev.vel = Math.max(prev.vel, r.vel); continue; }
      prev.off = r.on;
    }
    sounding.set(id, r);
    kept.push(r);
  }
  const events: MidiEvent[] = [];
  for (const r of kept) {
    events.push({ time: r.on, kind: 'on', ch: r.ch, key: r.key, vel: r.vel });
    events.push({ time: r.off, kind: 'off', ch: r.ch, key: r.key, vel: 0 });
  }
  // Note-offs before note-ons at the same time.
  events.sort((a, b) => a.time - b.time || (a.kind === b.kind ? 0 : a.kind === 'off' ? -1 : 1));
  return { events, warnings };
}
