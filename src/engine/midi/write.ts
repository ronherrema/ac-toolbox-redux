// Standard MIDI File writer: format 0 or 1, 480 ticks per quarter note.

import type { Ctrl, Note } from '../sections/types.js';
import { toEvents, type MidiEvent } from './events.js';

export interface WriteOptions {
  format?: 0 | 1;
  /** quarter notes per minute; default 120 */
  bpm?: number;
  ppq?: number;
  name?: string;
  articulation?: number;
  /** controller values and program changes */
  ctrl?: Ctrl[];
}

export interface MidiFile { bytes: Uint8Array; warnings: string[] }

function vlq(n: number): number[] {
  n = Math.max(0, Math.round(n));
  const out = [n & 0x7f];
  n >>>= 7;
  while (n > 0) { out.unshift((n & 0x7f) | 0x80); n >>>= 7; }
  return out;
}

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const text = (s: string) => Array.from(new TextEncoder().encode(s));

type TickEvent = { tick: number; bytes: number[] };

function chunk(events: TickEvent[]): number[] {
  const body: number[] = [];
  let last = 0;
  for (const e of events) {
    body.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  body.push(0, 0xff, 0x2f, 0x00); // end of track
  return [...text('MTrk'), ...u32(body.length), ...body];
}

const meta = (type: number, data: number[]) => [0xff, type, ...vlq(data.length), ...data];

export function writeMidi(notes: Note[], opts: WriteOptions = {}): MidiFile {
  const format = opts.format ?? 1;
  const bpm = opts.bpm ?? 120;
  if (!(bpm > 0)) throw new Error('tempo must be positive');
  const ppq = opts.ppq ?? 480;
  const { events, warnings } = toEvents(notes, { articulation: opts.articulation }, opts.ctrl);
  const toTick = (ms: number) => Math.round((ms * ppq * bpm) / 60000);
  const usPerQuarter = Math.round(60_000_000 / bpm);

  const midiBytes = (e: MidiEvent) =>
    e.kind === 'on' ? [0x90 | (e.ch - 1), e.key, e.vel]
    : e.kind === 'cc' ? [0xb0 | (e.ch - 1), e.key, e.vel]
    : e.kind === 'pc' ? [0xc0 | (e.ch - 1), e.key]
    : [0x80 | (e.ch - 1), e.key, 0];
  // Ticks after rounding can make an off land before its on; keep offs >= ons.
  const tickEvents = (evs: MidiEvent[]): TickEvent[] => {
    const onTick = new Map<string, number>();
    const out = evs.map((e) => {
      const id = `${e.ch}:${e.key}`;
      let tick = toTick(e.time);
      if (e.kind === 'on') onTick.set(id, tick);
      else tick = Math.max(tick, (onTick.get(id) ?? 0) + 1);
      return { tick, bytes: midiBytes(e), off: e.kind === 'off' };
    });
    out.sort((a, b) => a.tick - b.tick || (a.off === b.off ? 0 : a.off ? -1 : 1));
    // (a stable sort: controllers and program changes stay before the note-ons at their tick)
    return out;
  };

  const header = [...text('MThd'), ...u32(6), ...u16(format), ...u16(0), ...u16(ppq)];
  const conductor: TickEvent[] = [
    { tick: 0, bytes: meta(0x03, text(opts.name ?? 'section')) },
    { tick: 0, bytes: meta(0x51, [(usPerQuarter >> 16) & 255, (usPerQuarter >> 8) & 255, usPerQuarter & 255]) },
  ];
  const tracks: number[][] = [];
  if (format === 0) {
    tracks.push(chunk([...conductor, ...tickEvents(events)]));
  } else {
    tracks.push(chunk(conductor));
    const channels = [...new Set(events.map((e) => e.ch))].sort((a, b) => a - b);
    for (const ch of channels) {
      tracks.push(chunk([
        { tick: 0, bytes: meta(0x03, text(`Channel ${ch}`)) },
        ...tickEvents(events.filter((e) => e.ch === ch)),
      ]));
    }
  }
  header.splice(10, 2, ...u16(tracks.length));
  const bytes = new Uint8Array([...header, ...tracks.flat()]);
  return { bytes, warnings };
}
