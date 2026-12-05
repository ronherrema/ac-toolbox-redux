// Plays a stream: asks the runner for one step at a time, a little ahead of time,
// and sends the notes, controller values and program changes with timestamps.

import type { Step } from '../engine/index.js';
import { REPEAT_GAP_MS } from '../engine/midi/events.js';
import { browserTimers, LOOKAHEAD_MS, START_DELAY_MS, TICK_MS, type MidiOut, type Timers } from './player.js';

export class StreamPlayer {
  private timer: unknown;
  private startAt = 0;
  private pending?: Step;
  /** "ch:key" -> absolute off time of notes that are on */
  private sounding = new Map<string, number>();
  private lastAt = 0;

  constructor(private out: MidiOut, private timers: Timers = browserTimers) {}

  get playing() { return this.timer !== undefined; }

  /** ms since the stream started, or undefined. */
  position(): number | undefined { return this.playing ? Math.max(0, this.timers.now() - this.startAt) : undefined; }

  start(next: () => Step, onError: (e: unknown) => void, onStep?: (s: Step) => void) {
    this.stop();
    this.startAt = this.timers.now() + START_DELAY_MS;
    let failed = false;
    const tick = () => {
      const now = this.timers.now(), horizon = now + LOOKAHEAD_MS;
      try {
        for (let guard = 0; guard < 10000; guard++) {
          this.pending ??= next();
          const s = this.pending;
          const at = this.startAt + s.at;
          if (at > horizon) return;
          this.pending = undefined;
          for (const c of s.ctrl) {
            const t = this.startAt + c.start;
            this.out.send(c.type === 'cc' ? [0xb0 | (c.ch - 1), c.number, c.value] : [0xc0 | (c.ch - 1), c.value - 1], t);
            this.lastAt = Math.max(this.lastAt, t);
          }
          for (const n of s.notes) {
            // Each note ends a little early, so that a note-off never shares its timestamp with
            // the next note-on of the same key (see REPEAT_GAP_MS): the order is not kept.
            const on = this.startAt + n.start, off = on + Math.max(Math.min(n.dur, 1), n.dur - REPEAT_GAP_MS);
            for (const p of Array.isArray(n.pitch) ? n.pitch : [n.pitch]) {
              const key = Math.max(0, Math.min(127, Math.round(p))), vel = Math.max(1, Math.min(127, Math.round(n.vel)));
              const id = `${n.ch}:${key}`;
              // The same key still sounding: end it first.
              const prev = this.sounding.get(id);
              if (prev !== undefined && prev > on) this.out.send([0x80 | (n.ch - 1), key, 0], on);
              this.out.send([0x90 | (n.ch - 1), key, vel], on);
              this.out.send([0x80 | (n.ch - 1), key, 0], off);
              this.sounding.set(id, off);
              this.lastAt = Math.max(this.lastAt, off);
            }
          }
          onStep?.(s);
        }
      } catch (e) {
        failed = true;
        this.stop();
        onError(e);
      }
    };
    // The interval exists before the first tick, so a step that fails at once stops it.
    this.timer = this.timers.setInterval(tick, TICK_MS);
    tick();
    if (failed && this.timer !== undefined) this.stop();
  }

  stop() {
    if (this.timer !== undefined) this.timers.clearInterval(this.timer);
    const was = this.timer !== undefined || this.sounding.size > 0;
    this.timer = undefined;
    this.pending = undefined;
    if (!was) return;
    this.out.clear?.();
    const now = this.timers.now();
    const offs: number[][] = [];
    for (const [id, off] of this.sounding) {
      if (off <= now) continue;
      const [ch, key] = id.split(':').map(Number);
      offs.push([0x80 | (ch - 1), key, 0]);
    }
    for (let ch = 0; ch < 16; ch++) offs.push([0xb0 | ch, 123, 0]);
    for (const m of offs) this.out.send(m);
    if (this.lastAt > now) for (const m of offs) this.out.send(m, Math.min(this.lastAt, now + LOOKAHEAD_MS * 2) + 1);
    this.sounding.clear();
    this.lastAt = 0;
  }
}
