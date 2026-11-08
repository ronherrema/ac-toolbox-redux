// Look-ahead scheduler: every 25 ms, sends the events due in the next 100 ms
// with timestamps, so timing stays tight even when the page is busy.
// Works with anything that has send(data, timestamp): a Web MIDI output, or a
// test double.

import type { MidiEvent } from '../engine/midi/events.js';

export interface MidiOut {
  send(data: number[], timestamp?: number): void;
  /** Drops messages already queued with future timestamps (Web MIDI, Chrome). */
  clear?(): void;
}

export interface Timers {
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

const browserTimers: Timers = {
  now: () => performance.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

export interface PlayOptions {
  /** play from this time (ms) */
  from?: number;
  /** stop (or loop back) at this time (ms) */
  to?: number;
  loop?: boolean;
  onEnd?: () => void;
}

export const LOOKAHEAD_MS = 100;
export const TICK_MS = 25;
const START_DELAY_MS = 30;

export class Player {
  private timer: unknown;
  private startAt = 0;
  private idx = 0;
  private events: MidiEvent[] = [];
  private from = 0;
  private to = Infinity;
  private loop = false;
  private onEnd?: () => void;
  /** key "ch:key" -> scheduled off time (absolute) of notes that are on */
  private sounding = new Map<string, number>();
  private channels = new Set<number>();

  constructor(private out: MidiOut, private timers: Timers = browserTimers) {}

  get playing() { return this.timer !== undefined; }

  /** Current position in ms within the section, or undefined when stopped. */
  position(): number | undefined {
    if (!this.playing) return undefined;
    let p = this.timers.now() - this.startAt;
    // The scheduler moves startAt to the next pass a little early (look-ahead):
    // until that pass begins, the position is still in the previous one.
    if (p < this.from && this.canLoop() && this.passes > 0) p += this.to - this.from;
    if (p < this.from) return this.from;
    return this.loop && this.canLoop() ? this.from + ((p - this.from) % (this.to - this.from)) : p;
  }

  private passes = 0;
  private canLoop() { return this.to !== Infinity && this.to > this.from; }

  /** Turn looping on or off while playing; it takes effect at the end of the current pass. */
  setLoop(loop: boolean) {
    this.loop = loop && this.canLoop();
  }

  play(events: MidiEvent[], opts: PlayOptions = {}) {
    this.stop();
    this.from = opts.from ?? 0;
    this.to = opts.to ?? Infinity;
    this.loop = !!opts.loop && this.canLoop();
    this.passes = 0;
    this.onEnd = opts.onEnd;
    // Notes that start inside the window; their offs may fall after it.
    const ons = events.filter((e) => e.kind === 'on' && e.time >= this.from && e.time < this.to);
    const keep = new Set<MidiEvent>(ons);
    const offFor = new Map<string, MidiEvent[]>();
    for (const e of events) if (e.kind === 'off') {
      const id = `${e.ch}:${e.key}`;
      (offFor.get(id) ?? offFor.set(id, []).get(id)!).push(e);
    }
    for (const on of ons) {
      const off = offFor.get(`${on.ch}:${on.key}`)?.find((o) => o.time >= on.time && !keep.has(o));
      if (off) keep.add(off);
    }
    this.events = events.filter((e) => keep.has(e));
    for (const e of this.events) this.channels.add(e.ch);
    this.idx = 0;
    this.startAt = this.timers.now() + START_DELAY_MS - this.from;
    this.tick();
    this.timer = this.timers.setInterval(() => this.tick(), TICK_MS);
  }

  private tick() {
    const now = this.timers.now();
    const horizon = now + LOOKAHEAD_MS;
    for (;;) {
      if (this.idx >= this.events.length) {
        if (this.loop) {
          // Next pass starts when this pass's window ends (or now, if looping was
          // switched on after that moment had passed).
          this.startAt = Math.max(this.startAt + this.to - this.from, now - this.from);
          this.idx = 0;
          this.passes++;
          if (this.startAt + this.from > horizon) return;
          continue;
        }
        const end = this.startAt + Math.max(this.lastTime(), this.from);
        if (now >= end) this.finish();
        return;
      }
      const e = this.events[this.idx];
      const at = this.startAt + e.time;
      if (at > horizon) return;
      this.idx++;
      const id = `${e.ch}:${e.key}`;
      if (e.kind === 'on') {
        this.out.send([0x90 | (e.ch - 1), e.key, e.vel], at);
        this.sounding.set(id, Infinity);
      } else {
        this.out.send([0x80 | (e.ch - 1), e.key, 0], at);
        this.sounding.set(id, at);
      }
    }
  }

  private lastTime() {
    return this.events.length ? this.events[this.events.length - 1].time : 0;
  }

  private finish() {
    this.timers.clearInterval(this.timer);
    this.timer = undefined;
    this.sounding.clear();
    const cb = this.onEnd;
    this.onEnd = undefined;
    cb?.();
  }

  /** Stop now: drop queued messages, end sounding notes, All Notes Off. */
  stop() {
    if (this.timer === undefined) return;
    this.timers.clearInterval(this.timer);
    this.timer = undefined;
    this.out.clear?.();
    const now = this.timers.now();
    for (const [id, offAt] of this.sounding) {
      if (offAt > now - 1 || this.out.clear) {
        const [ch, key] = id.split(':').map(Number);
        this.out.send([0x80 | (ch - 1), key, 0]);
      }
    }
    for (const ch of this.channels) this.out.send([0xb0 | (ch - 1), 123, 0]);
    this.sounding.clear();
    this.channels.clear();
    this.onEnd = undefined;
  }
}
