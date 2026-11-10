// Playback in the browser with General MIDI soundfont instruments (smplr). The
// player sends MIDI messages here exactly as it does to a Web MIDI port; notes are
// scheduled on the audio clock. Samples are downloaded the first time an instrument
// is used (from the midi-js-soundfonts collection on GitHub Pages) and then cached
// by the browser.

import { getSoundfontNames, Soundfont } from 'smplr';
import type { MidiOut } from './player.js';

export const SOUNDFONT_ID = 'browser-soundfont';
export const SOUNDFONT_NAME = 'This browser (soundfont)';

type Inst = ReturnType<typeof Soundfont>;
type Stop = (time?: number) => void;

const KEY = 'data-sections.instruments';
export const DEFAULT_INSTRUMENT = 'acoustic_grand_piano';

export const instrumentNames = (): string[] => getSoundfontNames();
export const instrumentLabel = (n: string) => n.replace(/_/g, ' ');

/** The instrument chosen for each channel (1-16), remembered in this browser. */
export function loadInstruments(): Record<number, string> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<number, string>; } catch { return {}; }
}
function saveInstruments(m: Record<number, string>) {
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* private mode */ }
}

export class SoundfontOut implements MidiOut {
  private ctx?: AudioContext;
  /** one instance per instrument, shared by the channels that use it */
  private insts = new Map<string, Inst>();
  /** the instrument each channel plays, as loaded */
  private channelInst = new Map<number, Inst>();
  private sounding = new Map<string, Stop[]>();
  private chosen = loadInstruments();

  instrumentFor(ch: number): string { return this.chosen[ch] ?? DEFAULT_INSTRUMENT; }

  setInstrument(ch: number, name: string) {
    this.chosen = { ...this.chosen, [ch]: name };
    saveInstruments(this.chosen);
  }

  /** Call from a click or key press: browsers only start audio after a user gesture. */
  audio(): AudioContext {
    this.ctx ??= new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Load the instruments for these channels (downloads samples the first time). */
  async prepare(channels: number[]): Promise<void> {
    const ctx = this.audio();
    const waits: Promise<void>[] = [];
    for (const ch of channels) {
      const name = this.instrumentFor(ch);
      let inst = this.insts.get(name);
      if (!inst) { inst = Soundfont(ctx, { instrument: name }); this.insts.set(name, inst); }
      this.channelInst.set(ch, inst);
      waits.push(inst.ready);
    }
    await Promise.all(waits);
  }

  /** Seconds on the audio clock for a performance.now() timestamp. */
  private when(t?: number): number {
    const ctx = this.audio();
    return t === undefined ? ctx.currentTime : ctx.currentTime + Math.max(0, (t - performance.now()) / 1000);
  }

  send(data: number[], t?: number) {
    const status = data[0] & 0xf0, ch = (data[0] & 0x0f) + 1;
    const key = `${ch}:${data[1]}`;
    if (status === 0x90 && data[2] > 0) {
      const inst = this.channelInst.get(ch);
      if (!inst) return;
      const stop = inst.start({ note: data[1], velocity: data[2], time: this.when(t) }) as unknown as Stop;
      const list = this.sounding.get(key) ?? [];
      list.push(stop);
      this.sounding.set(key, list);
    } else if (status === 0x80 || status === 0x90) {
      const stop = this.sounding.get(key)?.shift();
      stop?.(this.when(t));
    } else if (status === 0xb0 && (data[1] === 123 || data[1] === 120)) {
      const at = this.when(t);
      for (const [k, stops] of this.sounding) {
        if (!k.startsWith(`${ch}:`)) continue;
        for (const s of stops) s(at);
        this.sounding.delete(k);
      }
    }
  }

  /** Stop: silence everything now, including notes scheduled ahead. */
  clear() {
    for (const stops of this.sounding.values()) for (const s of stops) s();
    this.sounding.clear();
    for (const inst of this.insts.values()) inst.stop();
  }
}

let shared: SoundfontOut | undefined;
export const soundfontOut = () => (shared ??= new SoundfontOut());
