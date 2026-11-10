// MIDI objects: controller values and program changes, made like data sections
// (clock, number, rhythm) or density sections (time, number, attack), or as one value.
// Their output is a section with no notes and a list of controller / program messages,
// so they play, export and combine in parallel or sequential sections like any section.

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { applyValue, toTransformer } from '../transform.js';
import { toNum, toSource } from '../source.js';
import { type ObjV, type Value, int, print } from '../values.js';
import { evalField, inField, MAX_EVENTS, oneValue, pullValues } from './data.js';
import type { Ctrl, SectionOutput } from './types.js';

export type MidiObjectKind = 'cc' | 'pc';

function one(field: string, text: string | undefined, ctx: Ctx): number {
  return inField(field, () => toNum(oneValue(evalField(field, text, ctx), ctx), ctx, field).v);
}

function checked(field: string, x: number, lo: number, hi: number, i: number): number {
  const r = Math.round(x);
  if (!(r >= lo && r <= hi)) throw new AcError(`${field} ${x}${i >= 0 ? ` at event ${i + 1}` : ''} is outside ${lo}-${hi}`);
  return r;
}

/** The messages for N events at the given times. */
function messages(type: MidiObjectKind, times: number[], input: Record<string, string>, ctx: Ctx): Ctrl[] {
  const n = times.length;
  ctx.fromNumber = n;
  const nums = (f: string) => pullValues(f, input[f], n, ctx).map((v) => toNum(v, ctx, f).v);
  if (type === 'cc') {
    const vals = inField('value', () => nums('value').map((x, i) => checked('controller value', x, 0, 127, i)));
    const ctl = inField('controller', () => nums('controller').map((x, i) => checked('controller number', x, 0, 127, i)));
    const chs = inField('channel', () => nums('channel').map((x, i) => checked('channel', x, 1, 16, i)));
    return times.map((t, i) => ({ start: t, type, number: ctl[i], value: vals[i], ch: chs[i] }));
  }
  const prg = inField('program', () => nums('program').map((x, i) => checked('program', x, 1, 128, i)));
  const chs = inField('channel', () => nums('channel').map((x, i) => checked('channel', x, 1, 16, i)));
  return times.map((t, i) => ({ start: t, type, number: 0, value: prg[i], ch: chs[i] }));
}

/** A reset value sent at the end, if the reset field has one. */
function withReset(out: Ctrl[], end: number, input: Record<string, string>, ctx: Ctx): Ctrl[] {
  if (!input.reset?.trim() || !out.length) return out;
  const v = checked('reset value', one('reset', input.reset, ctx), 0, 127, -1);
  const last = out[out.length - 1];
  const seen = new Map<string, Ctrl>();
  for (const c of out) seen.set(`${c.ch}:${c.number}`, c);
  return [...out, ...[...seen.values()].map((c) => ({ ...c, start: Math.max(end, last.start), value: v }))];
}

const section = (ctrl: Ctrl[], duration: number, clock?: number): SectionOutput =>
  ({ notes: [], ctrl: ctrl.sort((a, b) => a.start - b.start), duration, count: ctrl.length, ...(clock ? { clock } : {}) });

function count(input: Record<string, string>, ctx: Ctx) {
  return inField('number', () => {
    const k = Math.round(toNum(oneValue(evalField('number', input.number, ctx), ctx), ctx, 'number').v);
    if (k < 0 || k > MAX_EVENTS) throw new AcError(`number should be 0-${MAX_EVENTS}`);
    return k;
  });
}

/** Clock, number (or until-time), rhythm, then the values: like a data section. */
export function makeMidiData(type: MidiObjectKind, input: Record<string, string>, ctx: Ctx): SectionOutput {
  const clock = one('clock', input.clock, ctx);
  if (!(clock > 0)) throw Object.assign(new AcError('clock must be a positive number of milliseconds'), { field: 'clock' });
  let untilMs: number | undefined, n = 0;
  inField('number', () => {
    const v = evalField('number', input.number, ctx);
    if (v.t === 'obj' && v.kind === 'until-time') untilMs = (v.data as { seconds: number }).seconds * 1000;
    else n = count(input, ctx);
  });
  const times: number[] = [];
  let t = 0;
  inField('rhythm', () => {
    const src = toSource(evalField('rhythm', input.rhythm, ctx));
    const step = () => {
      const r = toNum(src.next(ctx), ctx, 'rhythm').v;
      if (r === 0) throw new AcError('rhythm 0: use a negative number for a rest');
      if (r > 0) times.push(t);
      t += Math.abs(r) * clock;
    };
    if (untilMs !== undefined) { while (t < untilMs) { if (times.length > MAX_EVENTS) throw new AcError('until-time needs too many events'); step(); } } else for (let i = 0; i < n; i++) step();
  });
  const out = messages(type, times, input, ctx);
  return section(type === 'cc' ? withReset(out, t, input, ctx) : out, t, clock);
}

/** Time (s), number, attack (percent of the time), then the values: like a density section. */
export function makeMidiDensity(type: MidiObjectKind, input: Record<string, string>, ctx: Ctx): SectionOutput {
  const secs = one('time', input.time, ctx);
  if (!(secs > 0)) throw Object.assign(new AcError('time must be a positive number of seconds'), { field: 'time' });
  const total = secs * 1000;
  // A list of attacks sets the number of events itself.
  const attackV = inField('attack', () => evalField('attack', input.attack, ctx));
  const n = attackV.t === 'list' ? attackV.items.length : count(input, ctx);
  const src = toSource(attackV);
  const times = inField('attack', () => Array.from({ length: n }, (_, i) => {
    const p = toNum(src.next(ctx), ctx, 'attack').v;
    if (!(p >= 0 && p <= 100)) throw new AcError(`attack ${p} at event ${i + 1} is outside 0-100 (percent of the time)`);
    return (p / 100) * total;
  }).sort((a, b) => a - b));
  const out = messages(type, times, input, ctx);
  return section(type === 'cc' ? withReset(out, total, input, ctx) : out, total);
}

/** One controller value or program change at the start. */
export function makeMidiValue(type: MidiObjectKind, input: Record<string, string>, ctx: Ctx): SectionOutput {
  return section(messages(type, [0], input, ctx), 0);
}

// ---------- transforming and filtering the messages in a section ----------

export interface CtrlSpec { type: MidiObjectKind; param: 'value' | 'number' | 'channel'; fn: Value }

function spec(kind: 'ctrl-transform' | 'ctrl-filter', type: MidiObjectKind, p: Value, fn: Value): ObjV {
  const param = p.t === 'sym' ? p.name : '';
  const allowed = type === 'cc' ? ['value', 'number', 'channel'] : ['number', 'channel'];
  if (!allowed.includes(param)) throw new AcError(`the parameter should be ${allowed.map((x) => `'${x}`).join(', ')}; got ${print(p)}`);
  return { t: 'obj', name: `${type} ${param}`, kind, data: { type, param: param as CtrlSpec['param'], fn } satisfies CtrlSpec };
}

define({
  name: 'controller-transform', aliases: ['controller-tranform'], kind: 'transformer', family: 'controllers', params: ['parameter', 'transform'],
  summary: "In WHATEVER: applies TRANSFORM to the controller messages' 'value, 'number or 'channel.",
  impl: (a) => spec('ctrl-transform', 'cc', a.parameter!, a.transform!),
});
define({
  name: 'program-transform', kind: 'transformer', family: 'controllers', params: ['parameter', 'transform'],
  summary: "In WHATEVER: applies TRANSFORM to the program changes' 'number (program) or 'channel.",
  impl: (a) => spec('ctrl-transform', 'pc', a.parameter!, a.transform!),
});
define({
  name: 'controller-filter', kind: 'filter', family: 'controllers', params: ['parameter', 'filter'],
  summary: "With OTHER in a filter: keeps the controller messages whose 'value, 'number or 'channel pass FILTER.",
  impl: (a) => spec('ctrl-filter', 'cc', a.parameter!, a.filter!),
});
define({
  name: 'program-filter', kind: 'filter', family: 'controllers', params: ['parameter', 'filter'],
  summary: "With OTHER in a filter: keeps the program changes whose 'number or 'channel pass FILTER.",
  impl: (a) => spec('ctrl-filter', 'pc', a.parameter!, a.filter!),
});

const field = (c: Ctrl, s: CtrlSpec) => (s.param === 'channel' ? c.ch : s.type === 'pc' || s.param === 'value' ? c.value : c.number);

export const isCtrlSpec = (v: Value | undefined, kind: 'ctrl-transform' | 'ctrl-filter'): v is ObjV => !!v && v.t === 'obj' && v.kind === kind;

export function transformCtrl(sec: SectionOutput, v: ObjV, ctx: Ctx): SectionOutput {
  const s = v.data as CtrlSpec;
  const t = toTransformer(s.fn);
  const mine = (sec.ctrl ?? []).filter((c) => c.type === s.type);
  const ctrl = (sec.ctrl ?? []).map((c) => {
    if (c.type !== s.type) return { ...c };
    const i = mine.indexOf(c);
    const x = toNum(applyValue(t, int(field(c, s)), { i, n: mine.length }, ctx), ctx, s.param).v;
    const [lo, hi] = s.param === 'channel' ? [1, 16] : s.type === 'pc' ? [1, 128] : [0, 127];
    const r = Math.max(lo, Math.min(hi, Math.round(x)));
    return s.param === 'channel' ? { ...c, ch: r } : s.type === 'pc' || s.param === 'value' ? { ...c, value: r } : { ...c, number: r };
  });
  return { ...sec, notes: sec.notes.map((n) => ({ ...n })), ctrl };
}

export function filterCtrl(sec: SectionOutput, v: ObjV, ctx: Ctx, passes: (f: Value, x: Value, c: Ctx) => boolean): SectionOutput {
  const s = v.data as CtrlSpec;
  const ctrl = (sec.ctrl ?? []).filter((c) => c.type !== s.type || passes(s.fn, int(field(c, s)), ctx));
  return { ...sec, notes: sec.notes.map((n) => ({ ...n })), ctrl, count: sec.notes.length + ctrl.length };
}
