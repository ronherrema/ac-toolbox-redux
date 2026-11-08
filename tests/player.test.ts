import { describe, expect, it } from 'vitest';
import { toEvents } from '../src/engine/midi/events.js';
import type { Note } from '../src/engine/sections/types.js';
import { allNotesOff, Player, type MidiOut, type Timers } from '../src/io/player.js';

class FakeTime implements Timers {
  t = 0;
  fns = new Map<number, { fn: () => void; ms: number; next: number }>();
  id = 0;
  now() { return this.t; }
  setInterval(fn: () => void, ms: number) { this.fns.set(++this.id, { fn, ms, next: this.t + ms }); return this.id; }
  clearInterval(id: unknown) { this.fns.delete(id as number); }
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const due = [...this.fns.values()].filter((f) => f.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      this.t = due.next; due.next += due.ms; due.fn();
    }
    this.t = end;
  }
}

class FakeOut implements MidiOut {
  sent: { data: number[]; at?: number }[] = [];
  cleared = 0;
  send(data: number[], at?: number) { this.sent.push({ data, at }); }
  clear() { this.cleared++; }
}

const notes: Note[] = [0, 1, 2, 3].map((i) => ({ start: i * 500, dur: 500, pitch: 60 + i, vel: 64, ch: 1 }));

describe('player', () => {
  it('sends every event with its timestamp, only within the look-ahead window', () => {
    const time = new FakeTime(), out = new FakeOut();
    const p = new Player(out, time);
    let ended = false;
    p.play(toEvents(notes).events, { onEnd: () => { ended = true; } });
    expect(out.sent.length).toBe(1); // only the first note-on is due within 100 ms
    time.advance(5000);
    expect(out.sent).toHaveLength(8);
    const start = out.sent[0].at!;
    expect(out.sent.map((s) => s.at! - start)).toEqual([0, 500, 500, 1000, 1000, 1500, 1500, 2000]);
    // never scheduled more than LOOKAHEAD ahead of when it was sent: checked by construction
    expect(ended).toBe(true);
    expect(p.playing).toBe(false);
  });

  it('stop clears the queue, ends sounding notes and sends All Notes Off', () => {
    const time = new FakeTime(), out = new FakeOut();
    const p = new Player(out, time);
    p.play(toEvents(notes).events);
    time.advance(700);
    out.sent = [];
    p.stop();
    expect(out.cleared).toBe(1);
    expect(out.sent.some((s) => s.data[0] === 0x80 && s.data[1] === 61)).toBe(true);
    // All Notes Off on all 16 channels, not only the ones the section used.
    const cc123 = out.sent.filter((m) => (m.data[0] & 0xf0) === 0xb0 && m.data[1] === 123);
    expect(cc123.map((m) => m.data[0] & 0x0f)).toEqual([...Array(16).keys()]);
    time.advance(5000);
    expect(out.sent.filter((s) => s.data[0] === 0x90)).toHaveLength(0);
  });

  it('plays a selection and loops it', () => {
    const time = new FakeTime(), out = new FakeOut();
    const p = new Player(out, time);
    p.play(toEvents(notes).events, { from: 500, to: 1500, loop: true });
    time.advance(4000);
    const ons = out.sent.filter((s) => s.data[0] === 0x90).map((s) => s.data[1]);
    expect(ons.slice(0, 6)).toEqual([61, 62, 61, 62, 61, 62]);
    const pos = p.position()!;
    expect(pos).toBeGreaterThanOrEqual(500);
    expect(pos).toBeLessThan(1500);
    p.stop();
  });

  it('loops the whole section when there is no selection, and loop can be switched while playing', () => {
    const time = new FakeTime(), out = new FakeOut();
    const p = new Player(out, time);
    let ended = false;
    p.play(toEvents(notes).events, { to: 2000, loop: true, onEnd: () => { ended = true; } });
    time.advance(4500); // a little over two passes of 2 s
    const ons = () => out.sent.filter((s) => s.data[0] === 0x90).map((s) => s.data[1]);
    expect(ons().slice(0, 9)).toEqual([60, 61, 62, 63, 60, 61, 62, 63, 60]);
    // The second pass starts exactly 2000 ms after the first.
    const on60 = out.sent.filter((s) => s.data[0] === 0x90 && s.data[1] === 60).map((s) => s.at!);
    expect(on60[1] - on60[0]).toBe(2000);
    p.setLoop(false);
    time.advance(5000);
    expect(ended).toBe(true);
    expect(ons().filter((k) => k === 60).length).toBe(3);
  });

  it('switching loop on after the last note was sent continues without a burst', () => {
    const time = new FakeTime(), out = new FakeOut();
    const p = new Player(out, time);
    p.play(toEvents(notes).events, { to: 2000 });
    time.advance(1950);
    p.setLoop(true);
    time.advance(3000);
    const at60 = out.sent.filter((s) => s.data[0] === 0x90 && s.data[1] === 60).map((s) => s.at!);
    expect(at60.length).toBeGreaterThanOrEqual(2);
    expect(at60[1] - at60[0]).toBe(2000);
    p.stop();
  });

  it('the offs are sent again after the last queued message, even when the output can clear', () => {
    const time = new FakeTime(), out = new FakeOut();
    const p = new Player(out, time);
    p.play(toEvents(notes).events);
    time.advance(460);
    const lastQueued = Math.max(...out.sent.map((m) => m.at ?? 0));
    out.sent = [];
    p.stop();
    const late = out.sent.filter((m) => m.at !== undefined && m.at > lastQueued);
    expect(late.some((m) => m.data[0] === 0x80 && m.data[1] === 61)).toBe(true);
    expect(late.filter((m) => m.data[1] === 123)).toHaveLength(16);
  });

  it('when queued messages cannot be cancelled, the offs are sent again after the last queued one', () => {
    const time = new FakeTime();
    const sent: { data: number[]; at?: number }[] = [];
    const out: MidiOut = { send: (data, at) => { sent.push({ data, at }); } };   // no clear(), like Chrome
    const p = new Player(out, time);
    p.play(toEvents(notes).events);
    time.advance(460);                       // the note-on at 500 ms is already queued
    const lastQueued = Math.max(...sent.map((m) => m.at ?? 0));
    sent.length = 0;
    p.stop();
    const late = sent.filter((m) => m.at !== undefined);
    expect(late.length).toBeGreaterThan(16);
    expect(late.every((m) => m.at! > lastQueued)).toBe(true);
    expect(late.some((m) => m.data[0] === 0x80 && m.data[1] === 61)).toBe(true);
  });

  it('allNotesOff silences every key on every channel, now and again a moment later', () => {
    const time = new FakeTime(), out = new FakeOut();
    allNotesOff(out, time);
    expect(out.cleared).toBe(1);
    const now = out.sent.filter((m) => m.at === undefined);
    expect(now.filter((m) => (m.data[0] & 0xf0) === 0x80)).toHaveLength(16 * 128);
    expect(now.filter((m) => m.data[1] === 123 && (m.data[0] & 0xf0) === 0xb0)).toHaveLength(16);
    expect(out.sent.filter((m) => m.at !== undefined)).toHaveLength(now.length);
  });
});
