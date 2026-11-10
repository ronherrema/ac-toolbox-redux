// Standard MIDI File reader (formats 0 and 1): notes with times in ms.
// Controller and program data are ignored, as decided for this project.

import type { Note } from '../sections/types.js';

export interface ReadResult { notes: Note[]; format: number; ppq: number; tracks: number; name?: string; /** first tempo, microseconds per quarter note */ tempo: number }

export function readMidi(data: Uint8Array): ReadResult {
  let p = 0;
  const str = (n: number) => { const s = String.fromCharCode(...data.subarray(p, p + n)); p += n; return s; };
  const u32 = () => { const v = (data[p] << 24 >>> 0) + (data[p + 1] << 16) + (data[p + 2] << 8) + data[p + 3]; p += 4; return v; };
  const u16 = () => { const v = (data[p] << 8) + data[p + 1]; p += 2; return v; };
  if (str(4) !== 'MThd') throw new Error('Not a MIDI file (no MThd header)');
  const hlen = u32();
  const format = u16(), ntracks = u16(), division = u16();
  p += hlen - 6;
  if (division & 0x8000) throw new Error('SMPTE time division is not supported');
  const ppq = division;

  type Raw = { tick: number; type: 'on' | 'off' | 'tempo' | 'name'; ch?: number; key?: number; vel?: number; tempo?: number; text?: string; order: number };
  const all: Raw[] = [];
  let order = 0;
  for (let t = 0; t < ntracks && p < data.length; t++) {
    if (str(4) !== 'MTrk') throw new Error(`Track ${t + 1} is missing its MTrk header`);
    const len = u32();
    const end = p + len;
    let tick = 0, status = 0;
    const vlq = () => { let v = 0, b; do { b = data[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    while (p < end) {
      tick += vlq();
      let b = data[p];
      if (b & 0x80) { status = b; p++; } else b = status; // running status
      const hi = status & 0xf0, ch = (status & 0x0f) + 1;
      if (status === 0xff) {
        const type = data[p++]; const l = vlq();
        if (type === 0x51 && l === 3) all.push({ tick, type: 'tempo', tempo: (data[p] << 16) | (data[p + 1] << 8) | data[p + 2], order: order++ });
        if (type === 0x03 && t === 0) all.push({ tick, type: 'name', text: new TextDecoder().decode(data.subarray(p, p + l)), order: order++ });
        p += l;
      } else if (status === 0xf0 || status === 0xf7) {
        p += vlq();
      } else if (hi === 0x90 || hi === 0x80) {
        const key = data[p++], vel = data[p++];
        all.push({ tick, type: hi === 0x90 && vel > 0 ? 'on' : 'off', ch, key, vel, order: order++ });
      } else if (hi === 0xc0 || hi === 0xd0) {
        p += 1;
      } else {
        p += 2; // a0 b0 e0: two data bytes
      }
    }
    p = end;
  }
  all.sort((a, b) => a.tick - b.tick || a.order - b.order);

  // Tempo map: ticks -> ms.
  const tempos = all.filter((e) => e.type === 'tempo');
  const msAt = (tick: number) => {
    let ms = 0, lastTick = 0, us = 500000;
    for (const e of tempos) {
      if (e.tick >= tick) break;
      ms += ((e.tick - lastTick) * us) / ppq / 1000;
      lastTick = e.tick; us = e.tempo!;
    }
    return ms + ((tick - lastTick) * us) / ppq / 1000;
  };

  const open = new Map<string, Raw[]>();
  const notes: Note[] = [];
  for (const e of all) {
    if (e.type !== 'on' && e.type !== 'off') continue;
    const id = `${e.ch}:${e.key}`;
    if (e.type === 'on') { (open.get(id) ?? open.set(id, []).get(id)!).push(e); continue; }
    const q = open.get(id);
    const on = q?.shift();
    if (!on) continue;
    const start = msAt(on.tick);
    notes.push({ start, dur: msAt(e.tick) - start, pitch: e.key!, vel: on.vel!, ch: e.ch! });
  }
  notes.sort((a, b) => a.start - b.start || (a.pitch as number) - (b.pitch as number));
  const name = all.find((e) => e.type === 'name')?.text;
  return { notes, format, ppq, tracks: ntracks, name, tempo: tempos[0]?.tempo ?? 500000 };
}
