// Reading files: text files, spectra and partial tracks (SPEAR text, Audacity and
// Amadeus spectra) and 16-bit sound files. A browser cannot open a path on disk, so
// files are added to the project (and saved with it); a tool that needs a file it
// does not have asks for one (NeedFile), and the interface then lets you choose it.

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { numericResult, roundTo } from '../numeric.js';
import { readAll } from '../reader.js';
import { needSequence, sequenceOf, toNum, toSource } from '../source.js';
import { noteName } from '../symbols.js';
import { type Value, float, int, list, print, str, sym } from '../values.js';
import { given } from './util.js';
import { closure } from '../source.js';
import { nsValue, type NS } from '../sections/structure.js';

export interface StoredFile { name: string; encoding: 'text' | 'base64'; data: string }

/** A tool needs a file the project does not have yet. */
export class NeedFile extends AcError {
  constructor(readonly fn: string, readonly accept: string, readonly wanted?: string) {
    super(wanted ? `${wanted} is not among the project's files: choose it` : `${fn} needs a file: choose one`);
  }
}

const base = (p: string) => p.split(/[\\/]/).pop()!.trim();

function stored(ctx: Ctx, fn: string, accept: string, name: Value | undefined): StoredFile {
  let wanted = given(name) ? (name.t === 'str' ? name.v : print(name)) : undefined;
  if (!wanted && ctx.interactive) wanted = ctx.env.lastFiles.get(fn);
  if (!wanted) throw new NeedFile(fn, accept);
  const f = ctx.env.files.get(base(wanted).toLowerCase());
  if (!f) throw new NeedFile(fn, accept, base(wanted));
  return f;
}

export function fileText(f: StoredFile): string {
  if (f.encoding === 'text') return f.data;
  return new TextDecoder().decode(fileBytes(f));
}
export function fileBytes(f: StoredFile): Uint8Array {
  if (f.encoding === 'text') return new TextEncoder().encode(f.data);
  const bin = atob(f.data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- text files ----------

define({
  name: 'read-text-file', kind: 'tool', family: 'lists', optional: ['name'], keys: undefined,
  summary: 'The words and numbers of a text file (chosen when first used, then kept with the project).',
  impl: (a, ctx) => {
    const text = fileText(stored(ctx, 'read-text-file', '.txt,text/plain', a.name));
    try { return list(readAll(text.replace(/[,;:.!?"()]/g, ' '))); } catch {
      return list(text.split(/\s+/).filter(Boolean).map((w) => (Number.isFinite(Number(w)) ? numericResult(Number(w), Number.isInteger(Number(w))) : sym(w))));
    }
  },
});

define({
  name: 'act-choose-file-dialog', kind: 'tool', family: 'lisp', keys: { path: undefined, prompt: undefined, filter: undefined, namestring: undefined, operation: undefined, file: undefined },
  summary: 'The name of a file you choose (it is added to the project).',
  impl: (a, ctx) => {
    const f = stored(ctx, 'act-choose-file-dialog', a.filter && a.filter.t === 'kw' && a.filter.name === 'text' ? '.txt,text/plain' : a.filter && a.filter.t === 'kw' && a.filter.name === 'midi' ? '.mid,.midi' : '', a.file);
    return str(f.name);
  },
});

define({
  name: 'act-choose-directory-dialog', kind: 'tool', family: 'lisp', keys: { path: undefined, prompt: undefined, namestring: undefined },
  summary: 'Not possible in a browser: a web page cannot list or write folders on your computer.',
  impl: () => { throw new AcError('a web page cannot choose a folder on your computer; files are kept with the project instead'); },
});

// ---------- sound files ----------

/** Samples of a 16-bit (also 8, 24, 32-bit or float) mono or first-channel WAVE or AIFF file. */
export function decodeSound(bytes: Uint8Array): { rate: number; samples: number[] } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...bytes.slice(o, o + 4));
  if (tag(0) === 'RIFF' && tag(8) === 'WAVE') {
    let o = 12, fmt: { ch: number; rate: number; bits: number; float: boolean } | undefined;
    while (o + 8 <= bytes.length) {
      const id = tag(o), size = dv.getUint32(o + 4, true), d = o + 8;
      if (id === 'fmt ') fmt = { float: dv.getUint16(d, true) === 3, ch: dv.getUint16(d + 2, true), rate: dv.getUint32(d + 4, true), bits: dv.getUint16(d + 14, true) };
      if (id === 'data') {
        if (!fmt) throw new AcError('the WAVE file has no format chunk');
        const bps = fmt.bits / 8, frame = bps * fmt.ch, n = Math.floor(Math.min(size, bytes.length - d) / frame), out: number[] = new Array(n);
        for (let i = 0; i < n; i++) {
          const p = d + i * frame;
          out[i] = fmt.float ? Math.round(dv.getFloat32(p, true) * 32767)
            : fmt.bits === 16 ? dv.getInt16(p, true)
            : fmt.bits === 8 ? (bytes[p] - 128) * 256
            : fmt.bits === 24 ? (((bytes[p + 2] << 24) | (bytes[p + 1] << 16) | (bytes[p] << 8)) >> 16)
            : dv.getInt32(p, true) >> 16;
        }
        return { rate: fmt.rate, samples: out };
      }
      o = d + size + (size & 1);
    }
    throw new AcError('the WAVE file has no sound data');
  }
  if (tag(0) === 'FORM' && (tag(8) === 'AIFF' || tag(8) === 'AIFC')) {
    let o = 12, ch = 1, bits = 16, rate = 44100;
    while (o + 8 <= bytes.length) {
      const id = tag(o), size = dv.getUint32(o + 4, false), d = o + 8;
      if (id === 'COMM') {
        ch = dv.getUint16(d, false); bits = dv.getUint16(d + 6, false);
        // 80-bit extended sample rate
        const exp = dv.getUint16(d + 8, false) & 0x7fff, hi = dv.getUint32(d + 10, false);
        rate = Math.round(hi * Math.pow(2, exp - 16383 - 31));
      }
      if (id === 'SSND') {
        const off = dv.getUint32(d, false), p0 = d + 8 + off, bps = bits / 8, frame = bps * ch;
        const n = Math.floor((size - 8 - off) / frame), out: number[] = new Array(n);
        for (let i = 0; i < n; i++) {
          const p = p0 + i * frame;
          out[i] = bits === 16 ? dv.getInt16(p, false) : bits === 8 ? dv.getInt8(p) * 256 : bits === 24 ? (((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8)) >> 16) : dv.getInt32(p, false) >> 16;
        }
        return { rate, samples: out };
      }
      o = d + size + (size & 1);
    }
    throw new AcError('the AIFF file has no sound data');
  }
  throw new AcError('this is not a WAVE or AIFF file');
}

define({
  name: 'load-sound-file', kind: 'tool', family: 'lists', keys: { size: int(1000), average: { t: 'true' }, file: undefined },
  summary: 'Values from a sound file: the average size (or first sample) of each group of SIZE samples.',
  impl: (a, ctx) => {
    const { samples } = decodeSound(fileBytes(stored(ctx, 'load-sound-file', '.wav,.aif,.aiff,audio/wav,audio/aiff', a.file)));
    const size = Math.max(1, Math.round(toNum(a.size!, ctx, 'size').v)), avg = a.average!.t !== 'nil';
    const out: Value[] = [];
    for (let i = 0; i < samples.length; i += size) {
      const g = samples.slice(i, i + size);
      out.push(int(avg ? Math.round(g.reduce((s, x) => s + Math.abs(x), 0) / g.length) : g[0]));
    }
    return list(out);
  },
});

// ---------- partials (SPEAR text) and spectra ----------

interface Point { t: number; f: number; a: number }

/** Partials from SPEAR's "text - partials" export: time (s), frequency, amplitude. */
export function parseSpear(text: string): Point[][] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => l === 'partials-data');
  if (!lines[0]?.startsWith('par-text') || at < 0) throw new AcError('this is not a SPEAR "text - partials" file (export the partials from SPEAR as text)');
  const out: Point[][] = [];
  for (let i = at + 1; i + 1 < lines.length; i += 2) {
    const nums = lines[i + 1].split(/\s+/).map(Number);
    const pts: Point[] = [];
    for (let k = 0; k + 2 < nums.length; k += 3) pts.push({ t: nums[k] * 1000, f: nums[k + 1], a: nums[k + 2] });
    if (pts.length) out.push(pts);
  }
  return out;
}

const pitchOf = (f: number, baseHz: number) => 69 + 12 * Math.log2(f / baseHz);
const freqOf = (p: number, baseHz: number) => baseHz * Math.pow(2, (p - 69) / 12);
const num = (x: number) => numericResult(x, Number.isInteger(x));

/** A spectrum: peaks (frequency amplitude pitch), loudest first. */
type Peak = { f: number; a: number; p: number };
const peakValue = (k: Peak) => list([float(k.f), float(k.a), num(Math.round(k.p * 1000) / 1000)]);

function readPeaks(v: Value, ctx: Ctx, who: string): Peak[] {
  const items = needSequence(v, who);
  return items.map((x) => {
    const s = sequenceOf(x);
    if (!s || s.length !== 3) throw new AcError(`${who} needs a spectrum from read-spectrum-file, got ${print(v).slice(0, 60)}`);
    const [f, a, p] = s.map((y) => toNum(y, ctx, who).v);
    return { f, a, p };
  });
}

function spectrumKeys(a: Args, ctx: Ctx) {
  return {
    round: given(a.round) ? toNum(a.round, ctx, 'round').v : undefined,
    baseHz: given(a.base) ? toNum(a.base, ctx, 'base').v : 440,
  };
}

define({
  name: 'read-spectrum-file', kind: 'tool', family: 'pitch', keys: { type: undefined, round: undefined, base: undefined, unique: undefined, peaks: undefined, file: undefined },
  summary: 'A spectrum from a SPEAR partials file (one peak per partial) or an Audacity / Amadeus spectrum: peaks (frequency amplitude pitch), loudest first.',
  impl: (a, ctx) => {
    const type = a.type && a.type.t === 'sym' ? a.type.name : 'spear';
    if (type === 'hetro') throw new AcError('Hetro files come from Csound, which this app leaves out; export partials as text from SPEAR instead');
    const text = fileText(stored(ctx, 'read-spectrum-file', '.txt,text/plain', a.file));
    const { round, baseHz } = spectrumKeys(a, ctx);
    let peaks: Peak[];
    if (type === 'spear') {
      // One peak per partial: its loudest amplitude, at the amplitude-weighted mean frequency.
      peaks = parseSpear(text).map((pts) => {
        const w = pts.reduce((s, x) => s + x.a, 0) || 1;
        return { f: pts.reduce((s, x) => s + x.f * x.a, 0) / w, a: Math.max(...pts.map((x) => x.a)), p: 0 };
      });
    } else if (type === 'audacity' || type === 'amadeus') {
      const rows = text.split(/\r?\n/).map((l) => l.trim().split(/[\s,;]+/).map(Number)).filter((r) => r.length >= 2 && r.every(Number.isFinite) && r[0] > 0);
      // Audacity gives dB; Amadeus a linear amplitude.
      const amp = (x: number) => (type === 'audacity' ? Math.pow(10, x / 20) : x);
      const pts = rows.map((r) => ({ f: r[0], a: amp(r[1]) }));
      peaks = pts.filter((x, i) => i > 0 && i < pts.length - 1 && x.a >= pts[i - 1].a && x.a > pts[i + 1].a).map((x) => ({ ...x, p: 0 }));
      if (!given(a.peaks)) peaks = peaks.sort((x, y) => y.a - x.a).slice(0, 10);
    } else throw new AcError(`read-spectrum-file: the type should be spear, audacity or amadeus, got ${type}`);
    for (const k of peaks) {
      k.p = pitchOf(k.f, baseHz);
      if (round !== undefined) { k.p = roundTo(k.p, round); k.f = freqOf(k.p, baseHz); }
    }
    peaks.sort((x, y) => y.a - x.a);
    if (given(a.unique)) peaks = peaks.filter((k, i) => peaks.findIndex((m) => m.p === k.p) === i);
    if (given(a.peaks)) peaks = peaks.slice(0, Math.max(1, Math.round(toNum(a.peaks, ctx, 'peaks').v)));
    if (!peaks.length) throw new AcError('no peaks were found in the file');
    return list(peaks.map(peakValue));
  },
});

/** The peaks to use: the first PEAKS (by amplitude), optionally sorted by pitch. */
function choose(peaks: Peak[], a: Args, ctx: Ctx): Peak[] {
  let out = given(a.peaks) ? peaks.slice(0, Math.max(1, Math.round(toNum(a.peaks, ctx, 'peaks').v))) : [...peaks];
  if (given(a.sort)) out = out.sort((x, y) => (a.sort!.t === 'sym' && a.sort!.name === 'down' ? y.p - x.p : x.p - y.p));
  return out;
}

/** Pitches mapped to LOW-HIGH (either may be left out), keeping the spectrum's rounding. */
function mapPitches(ps: number[], all: number[], a: Args, ctx: Ctx): number[] {
  if (!given(a.low) && !given(a.high)) return ps;
  const mn = Math.min(...all), mx = Math.max(...all);
  const lo = given(a.low) ? toNum(a.low, ctx, 'low').v : mn, hi = given(a.high) ? toNum(a.high, ctx, 'high').v : mx;
  const step = all.every(Number.isInteger) ? 1 : all.every((x) => Number.isInteger(x * 2)) ? 0.5 : undefined;
  return ps.map((p) => { const x = mx === mn ? lo : lo + ((p - mn) / (mx - mn)) * (hi - lo); return step ? roundTo(x, step) : Math.round(x * 1000) / 1000; });
}

const pitchName = (p: number, ctx: Ctx): Value => {
  const r = Math.round(p);
  return Math.abs(p - r) < 1e-9 ? sym(noteName(r, ctx.env.prefs)) : list([sym(noteName(Math.floor(p), ctx.env.prefs)), float(Math.round((p - Math.floor(p)) * 1000) / 1000)]);
};

define({
  name: 'spectrum->pitch', kind: 'tool', family: 'pitch', params: ['spectral-data'], keys: { name: undefined, sort: undefined, low: undefined, high: undefined, peaks: undefined },
  summary: 'The pitches of a spectrum (loudest first, or sorted), optionally mapped to LOW-HIGH or as note names.',
  impl: (a, ctx) => {
    const all = readPeaks(a['spectral-data']!, ctx, 'spectrum->pitch');
    const ps = mapPitches(choose(all, a, ctx).map((k) => k.p), all.map((k) => k.p), a, ctx);
    return list(ps.map((p) => (given(a.name) ? pitchName(p, ctx) : num(p))));
  },
});

function ampMap(peaks: Peak[], lo: number, hi: number) {
  const mn = Math.min(...peaks.map((k) => k.a)), mx = Math.max(...peaks.map((k) => k.a));
  return (x: number) => Math.round(mx === mn ? hi : lo + ((x - mn) / (mx - mn)) * (hi - lo));
}

define({
  name: 'spectrum->amp', kind: 'tool', family: 'pitch', params: ['spectral-data'], keys: { low: int(30), high: int(90), peaks: undefined },
  summary: 'The amplitudes of a spectrum as velocities between LOW and HIGH (default 30-90).',
  impl: (a, ctx) => {
    const all = readPeaks(a['spectral-data']!, ctx, 'spectrum->amp');
    const m = ampMap(all, toNum(a.low!, ctx, 'low').v, toNum(a.high!, ctx, 'high').v);
    return list(choose(all, a, ctx).map((k) => int(m(k.a))));
  },
});

define({
  name: 'spectrum->freq', kind: 'tool', family: 'pitch', params: ['spectral-data'], keys: { sort: undefined, low: undefined, high: undefined, peaks: undefined },
  summary: 'The frequencies of a spectrum (loudest first, or sorted), optionally mapped to LOW-HIGH.',
  impl: (a, ctx) => {
    const all = readPeaks(a['spectral-data']!, ctx, 'spectrum->freq');
    let fs = choose(all, { peaks: a.peaks } as Args, ctx).map((k) => k.f);
    if (given(a.sort)) fs = fs.sort((x, y) => (a.sort!.t === 'sym' && a.sort!.name === 'down' ? y - x : x - y));
    if (given(a.low) || given(a.high)) {
      const mn = Math.min(...all.map((k) => k.f)), mx = Math.max(...all.map((k) => k.f));
      const lo = given(a.low) ? toNum(a.low, ctx, 'low').v : mn, hi = given(a.high) ? toNum(a.high, ctx, 'high').v : mx;
      fs = fs.map((f) => (mx === mn ? lo : lo + ((f - mn) / (mx - mn)) * (hi - lo)));
    }
    return list(fs.map((f) => float(Math.round(f * 1000) / 1000)));
  },
});

define({
  name: 'spectrum->chord', kind: 'generator', family: 'chords', params: ['spectral-data', 'number'], keys: { from: undefined, name: undefined, sort: undefined, low: undefined, high: undefined, peaks: undefined },
  summary: 'Chords of NUMBER pitches from a spectrum: the loudest, or the peaks FROM gives (1 = loudest, or lowest when sorted).',
  impl: (a, ctx) => {
    const all = readPeaks(a['spectral-data']!, ctx, 'spectrum->chord');
    const peaks = choose(all, a, ctx);
    const mapped = mapPitches(peaks.map((k) => k.p), all.map((k) => k.p), a, ctx);
    const ns = toSource(a.number!), from = given(a.from) ? toSource(a.from) : undefined;
    return closure('spectrum->chord', (c) => {
      const n = Math.max(1, Math.round(toNum(ns.next(c), c, 'number').v));
      const idx = from ? Array.from({ length: n }, () => Math.round(toNum(from.next(c), c, 'from').v) - 1) : Array.from({ length: n }, (_, i) => i);
      for (const i of idx) if (i < 0 || i >= mapped.length) throw new AcError(`peak ${i + 1} does not exist; the spectrum has ${mapped.length} peaks`);
      const ps = idx.map((i) => mapped[i]);
      return list(ps.map((p) => (given(a.name) ? pitchName(p, c) : num(p))));
    });
  },
});

define({
  name: 'spectrum->structure', kind: 'tool', family: 'chords', params: ['spectral-data', 'number', 'duration', 'channel'],
  keys: { low: undefined, high: undefined, 'low-amp': int(30), 'high-amp': int(90) },
  summary: 'A chord (an in-parallel note structure) of the NUMBER loudest peaks, velocities from their amplitudes.',
  impl: (a, ctx) => {
    const all = readPeaks(a['spectral-data']!, ctx, 'spectrum->structure');
    const n = Math.max(1, Math.round(toNum(a.number!, ctx, 'number').v));
    const peaks = all.slice(0, n);
    const ps = mapPitches(peaks.map((k) => k.p), all.map((k) => k.p), a, ctx);
    const m = ampMap(all, toNum(a['low-amp']!, ctx, 'low-amp').v, toNum(a['high-amp']!, ctx, 'high-amp').v);
    const ds = toSource(a.duration!), cs = toSource(a.channel!);
    const items: NS[] = peaks.map((k, i) => ({ k: 'note', rhythm: toNum(ds.next(ctx), ctx, 'duration').v, pitch: Math.max(0, Math.min(127, ps[i])), vel: Math.max(1, Math.min(127, m(k.a))), ch: Math.round(toNum(cs.next(ctx), ctx, 'channel').v) }));
    return nsValue({ k: 'par', items });
  },
});

define({
  name: 'spectrum->window', kind: 'tool', family: 'inspection', params: ['spectral-data'], keys: { 'low-amp': int(30), 'high-amp': int(90), peaks: undefined, sort: undefined, raw: undefined },
  summary: 'A table of a spectrum: frequency, amplitude, pitch, note name and velocity of each peak.',
  impl: (a, ctx) => {
    const all = readPeaks(a['spectral-data']!, ctx, 'spectrum->window');
    const peaks = choose(all, a, ctx);
    const m = ampMap(all, toNum(a['low-amp']!, ctx, 'low-amp').v, toNum(a['high-amp']!, ctx, 'high-amp').v);
    const rows = peaks.map((k, i) => given(a.raw)
      ? `${String(i + 1).padStart(4)}  ${k.f.toFixed(2).padStart(10)}  ${k.a.toPrecision(4).padStart(10)}`
      : `${String(i + 1).padStart(4)}  ${k.f.toFixed(2).padStart(10)}  ${k.a.toPrecision(4).padStart(10)}  ${(Math.round(k.p * 1000) / 1000).toString().padStart(8)}  ${print(pitchName(k.p, ctx)).padEnd(10)}  ${String(m(k.a)).padStart(4)}`);
    return str([`${peaks.length} peaks${all.length !== peaks.length ? ` of ${all.length}` : ''}`, given(a.raw) ? '   #   frequency   amplitude' : '   #   frequency   amplitude     pitch  name        vel', ...rows].join('\n'));
  },
});

define({
  name: 'spectrum->mirror', kind: 'tool', family: 'pitch', params: ['fundamental', 'transposition-interval', 'spectrum'],
  keys: { low: int(0), high: int(127), round: undefined, filter: undefined },
  summary: 'The spectrum mirrored around FUNDAMENTAL (subharmonic), transposed, and kept within LOW-HIGH.',
  impl: (a, ctx) => {
    const fund = toNum(a.fundamental!, ctx, 'fundamental').v, tr = toNum(a['transposition-interval']!, ctx, 'transposition').v;
    const lo = toNum(a.low!, ctx, 'low').v, hi = toNum(a.high!, ctx, 'high').v;
    const r = given(a.round) ? toNum(a.round, ctx, 'round').v : undefined;
    let peaks = readPeaks(a.spectrum!, ctx, 'spectrum->mirror');
    if (given(a.filter)) peaks = peaks.filter((k) => k.p >= fund);
    const out = peaks.map((k) => {
      let p = 2 * fund - k.p + tr;
      if (r !== undefined) p = roundTo(p, r);
      return { f: freqOf(p, 440), a: k.a, p };
    }).filter((k) => k.p >= lo && k.p <= hi);
    return list(out.map(peakValue));
  },
});

define({
  name: 'spectrum->range', kind: 'tool', family: 'pitch', params: ['spectrum'], keys: { name: undefined },
  summary: 'The lowest and highest pitch in a spectrum.',
  impl: (a, ctx) => {
    const ps = readPeaks(a.spectrum!, ctx, 'spectrum->range').map((k) => k.p);
    const r = [Math.min(...ps), Math.max(...ps)];
    return list(r.map((p) => (given(a.name) ? pitchName(p, ctx) : num(Math.round(p * 1000) / 1000))));
  },
});

define({
  name: 'limit-spectrum', kind: 'tool', family: 'pitch', params: ['spectrum'], keys: { low: undefined, high: undefined, reject: undefined },
  summary: 'The peaks of a spectrum with pitches between LOW and HIGH (or outside them with :reject t).',
  impl: (a, ctx) => {
    const lo = given(a.low) ? toNum(a.low, ctx, 'low').v : -Infinity, hi = given(a.high) ? toNum(a.high, ctx, 'high').v : Infinity;
    const rej = given(a.reject);
    return list(readPeaks(a.spectrum!, ctx, 'limit-spectrum').filter((k) => (k.p >= lo && k.p <= hi) !== rej).map(peakValue));
  },
});

define({
  name: 'peaks?', kind: 'tool', family: 'inspection', params: ['stockpile'],
  summary: 'The number of peaks in a spectrum.',
  impl: (a, ctx) => int(readPeaks(a.stockpile!, ctx, 'peaks?').length),
});

// ---------- tracks ----------

type TrackPt = { t: number; p: number; a: number };
const trackValue = (pts: TrackPt[]) => list(pts.map((x) => list([float(Math.round(x.t * 1000) / 1000), num(Math.round(x.p * 1000) / 1000), float(x.a)])));

function readTracks(v: Value, ctx: Ctx, who: string): TrackPt[][] {
  return needSequence(v, who).map((tr) => {
    const pts = sequenceOf(tr);
    if (!pts || pts.some((x) => !sequenceOf(x) || sequenceOf(x)!.length !== 3)) throw new AcError(`${who} needs tracks from read-tracks-file`);
    return pts.map((x) => { const [t, p, a] = sequenceOf(x)!.map((y) => toNum(y, ctx, who).v); return { t, p, a }; });
  });
}

define({
  name: 'read-tracks-file', kind: 'tool', family: 'pitch', keys: { type: undefined, round: undefined, filter: undefined, base: undefined, average: undefined, file: undefined },
  summary: 'The partials of a SPEAR "text - partials" file as tracks of (time-ms pitch amplitude), for MAP-TRACKS and PITCH-TRACK.',
  impl: (a, ctx) => {
    const type = a.type && a.type.t === 'sym' ? a.type.name : 'spear';
    if (type === 'hetro') throw new AcError('Hetro files come from Csound, which this app leaves out; export partials as text from SPEAR instead');
    const { round, baseHz } = spectrumKeys(a, ctx);
    const avg = given(a.average) ? toNum(a.average, ctx, 'average').v : undefined;
    const tracks = parseSpear(fileText(stored(ctx, 'read-tracks-file', '.txt,text/plain', a.file))).map((pts) => {
      let out: TrackPt[] = pts.map((x) => ({ t: x.t, p: pitchOf(x.f, baseHz), a: x.a }));
      if (avg) {
        const groups: TrackPt[] = [];
        for (const x of out) {
          const g = groups[groups.length - 1];
          if (g && x.t < g.t + avg) { (g as TrackPt & { n?: number; ps?: number[] }).ps!.push(x.p); g.a = Math.max(g.a, x.a); } else groups.push({ ...x, ps: [x.p] } as TrackPt);
        }
        out = groups.map((g) => { const ps = (g as TrackPt & { ps: number[] }).ps; return { t: g.t, p: ps.reduce((s, x) => s + x, 0) / ps.length, a: g.a }; });
      }
      if (round !== undefined) out = out.map((x) => ({ ...x, p: roundTo(x.p, round) }));
      if (given(a.filter)) out = out.filter((x, i) => i === 0 || x.p !== out[i - 1].p);
      return out;
    }).filter((t) => t.length);
    return list(tracks.map(trackValue));
  },
});

define({
  name: 'tracks?', kind: 'tool', family: 'inspection', params: ['stockpile'],
  summary: 'The number of tracks read by read-tracks-file (or peaks of a spectrum read from partials).',
  impl: (a) => int(needSequence(a.stockpile!, 'tracks?').length),
});

function trackNumbers(v: Value, ctx: Ctx, n: number): number[] {
  const s = v.t === 'closure' ? undefined : sequenceOf(v);
  const nums = (s ?? [v.t === 'closure' ? v.src.next(ctx) : v]).map((x) => Math.round(toNum(x, ctx, 'track').v));
  for (const k of nums) if (k < 1 || k > n) throw new AcError(`track ${k} does not exist; there are ${n} tracks`);
  return nums;
}

define({
  name: 'pitch-track', kind: 'tool', family: 'pitch', params: ['data', 'track'], keys: { filter: undefined },
  summary: 'The pitches of one or more tracks read by read-tracks-file.',
  impl: (a, ctx) => {
    const tracks = readTracks(a.data!, ctx, 'pitch-track');
    let ps = trackNumbers(a.track!, ctx, tracks.length).flatMap((k) => tracks[k - 1].map((x) => x.p));
    if (given(a.filter)) ps = ps.filter((p, i) => i === 0 || p !== ps[i - 1]);
    return list(ps.map((p) => num(Math.round(p * 1000) / 1000)));
  },
});

define({
  name: 'map-tracks', kind: 'tool', family: 'pitch', params: ['analysis', 'tracks', 'channel'], keys: { 'min-vel': int(20), 'max-vel': int(64), filter: undefined },
  summary: 'Tracks from read-tracks-file as notes (a structure; use clock 1 for real time), velocities from the amplitudes.',
  impl: (a, ctx) => {
    const tracks = readTracks(a.analysis!, ctx, 'map-tracks');
    const which = trackNumbers(a.tracks!, ctx, tracks.length);
    const chs = toSource(a.channel!);
    const pts = which.flatMap((k) => tracks[k - 1]);
    const mn = Math.min(...pts.map((x) => x.a)), mx = Math.max(...pts.map((x) => x.a));
    const lo = toNum(a['min-vel']!, ctx, 'min-vel').v, hi = toNum(a['max-vel']!, ctx, 'max-vel').v;
    const vel = (x: number) => Math.max(1, Math.min(127, Math.round(mx === mn ? hi : lo + ((x - mn) / (mx - mn)) * (hi - lo))));
    type Ev = { start: number; dur: number; p: number; vel: number; ch: number };
    let evs: Ev[] = which.flatMap((k) => {
      const tr = tracks[k - 1], ch = Math.round(toNum(chs.next(ctx), ctx, 'channel').v);
      return tr.map((x, i) => ({ start: x.t, dur: Math.max(1, (tr[i + 1]?.t ?? x.t + 10) - x.t), p: Math.max(0, Math.min(127, x.p)), vel: vel(x.a), ch }));
    }).sort((x, y) => x.start - y.start);
    // Successive or simultaneous repetitions of a pitch, whichever track they come from, become one longer note.
    if (given(a.filter)) {
      const kept: Ev[] = [];
      for (const e of evs) {
        const prev = [...kept].reverse().find((k) => Math.round(k.p * 1000) === Math.round(e.p * 1000) && k.start + k.dur >= e.start - 1);
        if (prev) prev.dur = Math.max(prev.dur, e.start + e.dur - prev.start); else kept.push({ ...e });
      }
      evs = kept;
    }
    // A note per event, each preceded by a rest from the start (rests and notes scale with the clock).
    return nsValue({ k: 'par', items: evs.map((e) => ({ k: 'seq', items: [{ k: 'rest', rhythm: e.start }, { k: 'note', rhythm: e.dur, pitch: e.p, vel: e.vel, ch: e.ch }] } as NS)) });
  },
});
