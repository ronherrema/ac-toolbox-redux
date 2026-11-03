import { describe, expect, it } from 'vitest';
import { Ctx, Environment, makeDataSection } from '../src/engine/index.js';
import { toEvents } from '../src/engine/midi/events.js';
import { readMidi } from '../src/engine/midi/read.js';
import { writeMidi } from '../src/engine/midi/write.js';
import type { Note } from '../src/engine/sections/types.js';

const n = (start: number, dur: number, pitch: number | number[], vel = 64, ch = 1): Note => ({ start, dur, pitch, vel, ch });
const ascii = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

describe('MIDI file writer', () => {
  it('writes a valid format 1 header with a conductor track and one track per channel', () => {
    const { bytes } = writeMidi([n(0, 500, 60, 64, 1), n(0, 500, 64, 64, 2)], { bpm: 120 });
    expect(ascii(bytes, 0)).toBe('MThd');
    expect([...bytes.subarray(8, 14)]).toEqual([0, 1, 0, 3, 1, 0xe0]); // format 1, 3 tracks, 480 ppq
    expect(readMidi(bytes).tracks).toBe(3);
  });

  it('format 0 uses one track', () => {
    const { bytes } = writeMidi([n(0, 500, 60, 64, 1), n(0, 500, 64, 64, 2)], { format: 0 });
    const r = readMidi(bytes);
    expect(r.format).toBe(0);
    expect(r.tracks).toBe(1);
    expect(r.notes).toHaveLength(2);
  });

  it('round-trips a generated section at several tempos, formats and channels', () => {
    const env = new Environment();
    const sec = makeDataSection({
      clock: '150', number: '200', rhythm: "(plus-min (rv 1 4) 0.2)", pitch: '(walk c4 (rv -5 5) c2 c6)',
      velocity: '(rv 30 100)', channel: '(rv 1 4)',
    }, new Ctx(env, 7));
    for (const bpm of [60, 120, 400]) {
      for (const format of [0, 1] as const) {
        const back = readMidi(writeMidi(sec.notes, { bpm, format }).bytes).notes;
        expect(back).toHaveLength(sec.notes.length);
        const tick = 60000 / bpm / 480;
        back.forEach((b, i) => {
          const o = [...sec.notes].sort((x, y) => x.start - y.start || (x.pitch as number) - (y.pitch as number))[i];
          expect(Math.abs(b.start - o.start)).toBeLessThanOrEqual(tick);
          expect(Math.abs(b.dur - o.dur)).toBeLessThanOrEqual(2 * tick);
          expect(b.pitch).toBe(o.pitch);
          expect(b.vel).toBe(o.vel);
          expect(b.ch).toBe(o.ch);
        });
      }
    }
  });

  it('splits chords, rounds microtones and warns', () => {
    const { bytes, warnings } = writeMidi([n(0, 100, [60, 64.5, 67])]);
    expect(readMidi(bytes).notes.map((x) => x.pitch)).toEqual([60, 65, 67]);
    expect(warnings.join()).toMatch(/rounded/);
  });

  it('skips velocity 0 notes with a warning', () => {
    const { bytes, warnings } = writeMidi([n(0, 100, 60, 0), n(100, 100, 62, 50)]);
    expect(readMidi(bytes).notes).toHaveLength(1);
    expect(warnings.join()).toMatch(/velocity 0/);
  });

  it('writes the tempo and section name', () => {
    const { bytes } = writeMidi([n(0, 1000, 60)], { bpm: 60, name: 'section1' });
    const r = readMidi(bytes);
    expect(r.name).toBe('section1');
    expect(r.notes[0].dur).toBeCloseTo(1000, 5);
  });
});

describe('note events', () => {
  it('puts note-offs before note-ons at the same time', () => {
    const { events } = toEvents([n(0, 100, 60), n(100, 100, 60)]);
    expect(events.map((e) => `${e.time}${e.kind}`)).toEqual(['0on', '100off', '100on', '200off']);
  });
  it('ends a sounding note when the same key starts again', () => {
    const { events } = toEvents([n(0, 500, 60), n(200, 100, 60)]);
    expect(events.map((e) => `${e.time}${e.kind}`)).toEqual(['0on', '200off', '200on', '300off']);
  });
  it('plays a doubled key once', () => {
    const { events } = toEvents([n(0, 100, [60, 60])]);
    expect(events).toHaveLength(2);
  });
  it('articulation shortens notes', () => {
    const { events } = toEvents([n(0, 100, 60)], { articulation: 5 });
    expect(events[1].time).toBe(95);
  });
});
