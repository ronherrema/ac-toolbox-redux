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

export const browserTimers: Timers = {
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
export const START_DELAY_MS = 30;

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
  /** timestamp of the latest message sent (absolute) */
  private lastAt = 0;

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
    if (this.playing) this.stop();
    this.from = opts.from ?? 0;
    this.to = opts.to ?? Infinity;
    this.loop = !!opts.loop && this.canLoop();
    this.passes = 0;
    this.onEnd = opts.onEnd;
    // Notes that start inside the window; their offs may fall after it.
    const ons = events.filter((e) => e.kind === 'on' && e.time >= this.from && e.time < this.to);
    const keep = new Set<MidiEvent>(ons);
    for (const e of events) if ((e.kind === 'cc' || e.kind === 'pc') && e.time >= this.from && e.time < Math.max(this.to, this.from + 1)) keep.add(e);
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
      this.lastAt = Math.max(this.lastAt, at);
      const id = `${e.ch}:${e.key}`;
      if (e.kind === 'cc') this.out.send([0xb0 | (e.ch - 1), e.key, e.vel], at);
      else if (e.kind === 'pc') this.out.send([0xc0 | (e.ch - 1), e.key], at);
      else if (e.kind === 'on') {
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

  /**
   * Stop now: drop queued messages, end sounding notes and send All Notes Off on
   * every channel. Notes queued for the next LOOKAHEAD_MS may still be sent even if
   * the queue is cleared, so the offs are sent again just after the last queued one.
   */
  stop() {
    const wasPlaying = this.timer !== undefined;
    if (wasPlaying) this.timers.clearInterval(this.timer);
    this.timer = undefined;
    this.out.clear?.();
    const now = this.timers.now();
    const later = this.lastAt > now ? this.lastAt + 1 : undefined;
    const offs: number[][] = [];
    for (const id of this.sounding.keys()) {
      const [ch, key] = id.split(':').map(Number);
      offs.push([0x80 | (ch - 1), key, 0]);
    }
    for (let ch = 0; ch < 16; ch++) offs.push([0xb0 | ch, 123, 0]);
    for (const m of offs) this.out.send(m);
    // Always, even when the output says it can clear its queue: on Linux, Chrome
    // offers clear() but notes already handed on to the system still sound.
    if (later !== undefined) for (const m of offs) this.out.send(m, later);
    this.sounding.clear();
    this.channels.clear();
    this.lastAt = 0;
    this.onEnd = undefined;
  }
}

/**
 * Panic: silence everything on every channel, whatever is playing it. Sends sustain
 * off, All Sound Off and All Notes Off, plus a note-off for every key (for synths that
 * ignore the controller messages), now and again a moment later.
 */
export function allNotesOff(out: MidiOut, timers: Timers = browserTimers) {
  out.clear?.();
  const msgs: number[][] = [];
  for (let ch = 0; ch < 16; ch++) {
    msgs.push([0xb0 | ch, 64, 0], [0xb0 | ch, 120, 0], [0xb0 | ch, 123, 0]);
    for (let key = 0; key < 128; key++) msgs.push([0x80 | ch, key, 0]);
  }
  for (const m of msgs) out.send(m);
  const again = timers.now() + LOOKAHEAD_MS + 50;
  for (const m of msgs) out.send(m, again);
}
