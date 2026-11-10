// (fill-template type name args...) defines and makes an object from text, as
// the reference's examples do. Arguments are not evaluated: they become the
// object's field texts, exactly as if typed into its editor.

import { defineSpecial } from '../eval.js';
import { AcError } from '../errors.js';
import { makeObject, type ObjectRecord } from '../objects.js';
import { type Value, print, sym } from '../values.js';

const text = (v: Value | undefined) => (v === undefined || v.t === 'nil' ? '' : print(v));
/** A quoted list typed into a "values" field loses its quote, as the dialog would. */
const unquoted = (v: Value) => (v.t === 'list' && v.items[0]?.t === 'sym' && v.items[0].name === 'quote' ? print(v.items[1]) : print(v));

type Builder = (name: string, a: Value[]) => ObjectRecord;

const BUILDERS: Record<string, Builder> = {
  'data-section': (name, a) => ({
    name, type: 'data-section',
    input: { clock: text(a[0]), number: text(a[1]), rhythm: text(a[2]), pitch: text(a[3]), velocity: text(a[4]), channel: text(a[5]), delay: text(a[6]) },
  }),
  'specify-stockpile': (name, a) => ({ name, type: 'stockpile', mode: 'specify', input: { values: a.map(print).join(' ') } }),
  'generate-stockpile': (name, a) => ({ name, type: 'stockpile', mode: 'generate', input: { number: text(a[0]), generator: text(a[1]) } }),
  'construct-stockpile': (name, a) => ({ name, type: 'stockpile', mode: 'construct', input: { expression: text(a[0]) } }),
  'specify-shape': (name, a) => ({ name, type: 'shape', mode: 'specify', input: { values: a.map(unquoted).join(' ').replace(/^\((.*)\)$/s, '$1') } }),
  'generate-shape': (name, a) => ({ name, type: 'shape', mode: 'generate', input: { number: text(a[0]), generator: text(a[1]) } }),
  'specify-mask': (name, a) => ({ name, type: 'mask', mode: 'specify', input: { top: unquoted(a[0] ?? sym('nil')), bottom: unquoted(a[1] ?? sym('nil')) } }),
  'generate-mask': (name, a) => ({ name, type: 'mask', mode: 'generate', input: { number: text(a[0]), top: text(a[1]), bottom: text(a[2]) } }),
  'make-controller': (name, a) => ({ name, type: 'controller', input: { values: text(a[0]) } }),
  'make-scheme': (name, a) => ({ name, type: 'scheme', input: { objects: names(a) } }),
  scheme: (name, a) => ({ name, type: 'scheme', input: { objects: names(a) } }),
  'sequential-section': (name, a) => ({ name, type: 'sequential-section', input: { sections: names(a) } }),
  'parallel-section': (name, a) => ({ name, type: 'parallel-section', input: { sections: names(a) } }),
  'timed-section': (name, a) => ({ name, type: 'timed-section', input: { sections: names(a) } }),
  'generate-sequential-section': (name, a) => generated(name, 'generate-sequential', a),
  'generate-parallel-section': (name, a) => generated(name, 'generate-parallel', a),
  'new-generate-parallel-section': (name, a) => generated(name, 'generate-parallel', a),
  // (fill-template transform new source :pitch (transpose 12) :tempo (stretch 2) ...)
  transform: (name, a) => {
    const input: Record<string, string> = { source: text(a[0]) };
    for (let i = 1; i + 1 < a.length; i += 2) {
      const k = a[i];
      if (k.t !== 'kw') throw new AcError(`fill-template transform: expected a keyword such as :pitch, got ${print(k)}`);
      const field = k.name === 'attack' ? 'attacks' : k.name;
      if (!['pitch', 'tempo', 'attacks', 'duration', 'velocity', 'channel', 'whatever'].includes(field)) {
        throw new AcError(`fill-template transform: ${print(k)} is not a field (use :pitch :tempo :attacks :duration :velocity :channel :whatever)`);
      }
      input[field] = text(a[i + 1]);
    }
    return { name, type: 'transform', input };
  },
  // (fill-template density-section name time number attack duration pitch velocity channel)
  'density-section': (name, a) => ({
    name, type: 'density-section',
    input: Object.fromEntries(['time', 'number', 'attack', 'duration', 'pitch', 'velocity', 'channel'].map((k, i) => [k, text(a[i])])),
  }),
  // (fill-template density-curve-section name time shape min max unit duration pitch velocity channel)
  'density-curve-section': (name, a) => ({
    name, type: 'density-curve-section',
    input: Object.fromEntries(['time', 'shape', 'minimum', 'maximum', 'unit', 'duration', 'pitch', 'velocity', 'channel'].map((k, i) => [k, text(a[i])])),
  }),
  // (fill-template note-section name clock number notes delay)
  'note-section': (name, a) => ({ name, type: 'note-section', input: { clock: text(a[0]), number: text(a[1]), notes: text(a[2]), delay: text(a[3]) } }),
  // (fill-template structured-section name clock structure)
  'structured-section': (name, a) => ({ name, type: 'structured-section', input: { clock: text(a[0]), structure: text(a[1]) } }),
  // Streams: (fill-template make-midi-data-stream name clock rhythm pitch velocity channel)
  'make-midi-data-stream': (name, a) => fields(name, 'data-stream', ['clock', 'rhythm', 'pitch', 'velocity', 'channel'], a),
  'data-stream': (name, a) => fields(name, 'data-stream', ['clock', 'rhythm', 'pitch', 'velocity', 'channel'], a),
  'note-stream': (name, a) => fields(name, 'note-stream', ['clock', 'notes'], a),
  'controller-stream': (name, a) => fields(name, 'controller-stream', ['clock', 'rhythm', 'value', 'controller', 'channel'], a),
  'program-stream': (name, a) => fields(name, 'program-stream', ['clock', 'rhythm', 'program', 'channel'], a),
  'parallel-stream': (name, a) => ({ name, type: 'parallel-stream', input: { streams: names(a) } }),
  'generate-parallel-stream': (name, a) => fields(name, 'generate-parallel-stream', ['number', 'stream'], a),
  // (fill-template rule-stockpile name lhs -> rhs lhs -> rhs ...)
  'rule-stockpile': (name, a) => {
    const lines: string[] = [];
    for (let i = 0; i < a.length; i += 3) lines.push(a.slice(i, i + 3).map(print).join(' '));
    return { name, type: 'rule-stockpile', input: { rules: lines.join('\n') } };
  },
  community: (name, a) => ({ name, type: 'community', input: { objects: names(a) } }),
  'generate-community': (name, a) => fields(name, 'generate-community', ['number', 'expression'], a),
  // MIDI objects: the fields in the order of the original's templates.
  'make-midi-controller-value-object': (name, a) => fields(name, 'controller-value', ['value', 'controller', 'channel'], a),
  'controller-value-object': (name, a) => fields(name, 'controller-value', ['value', 'controller', 'channel'], a),
  'controller-data-object': (name, a) => fields(name, 'controller-data', ['clock', 'number', 'rhythm', 'value', 'controller', 'channel', 'reset'], a),
  'controller-density-object': (name, a) => fields(name, 'controller-density', ['time', 'number', 'attack', 'value', 'controller', 'channel', 'reset'], a),
  'program-change-object': (name, a) => fields(name, 'program-change', ['program', 'channel'], a),
  'program-data-object': (name, a) => fields(name, 'program-data', ['clock', 'number', 'rhythm', 'program', 'channel'], a),
  'program-density-object': (name, a) => fields(name, 'program-density', ['time', 'number', 'attack', 'program', 'channel'], a),
  // (fill-template filter new source filter 'parameter leave-gaps)
  filter: (name, a) => ({
    name, type: 'filter',
    input: { source: text(a[0]), filter: text(a[1]), parameter: a[2] ? unquoted(a[2]) : 'whatever', gaps: a[3] === undefined ? 't' : a[3].t === 'nil' ? 'nil' : 't' },
  }),
};

function fields(name: string, type: ObjectRecord['type'], keys: string[], a: Value[]): ObjectRecord {
  return { name, type, input: Object.fromEntries(keys.map((k, i) => [k, text(a[i])])) };
}

function names(a: Value[]): string { return a.filter((v) => v.t !== 'nil').map(print).join(' '); }

/** (fill-template generate-...-section name n offset sections remake1 remake2 ...) */
function generated(name: string, type: 'generate-sequential' | 'generate-parallel', a: Value[]): ObjectRecord {
  return { name, type, input: { number: text(a[0]), offset: text(a[1]), sections: text(a[2]), remake: names(a.slice(3)) } };
}

defineSpecial('fill-template', (form, ctx) => {
  const [, typeV, nameV, ...args] = form.items;
  if (typeV?.t !== 'sym') throw new AcError('fill-template needs an object type, e.g. data-section');
  // (fill-template write-sf expression number [min max]) has no name: the sound file object gets one.
  if (typeV.name === 'write-sf') {
    let i = 1;
    while (ctx.env.records.has(`sound${i}`)) i++;
    const keys = ['expression', 'number', 'minimum', 'maximum'];
    const rec: ObjectRecord = { name: `sound${i}`, type: 'sound-file', input: Object.fromEntries(keys.map((k, j) => [k, text(form.items[2 + j])])) };
    makeObject(ctx.env, rec, ctx.rng.u32());
    return ctx.env.getObject(rec.name)!;
  }
  const build = BUILDERS[typeV.name];
  if (!build) {
    if (/csound|osc|score-object|xy-section/.test(typeV.name)) throw new AcError(`fill-template ${typeV.name}: ${/xy/.test(typeV.name) ? 'the XY section is not part of this app (its description is missing from the reference)' : 'Csound and OSC are left out of this app'}`);
    throw new AcError(`fill-template ${typeV.name} is not a type this app knows`);
  }
  if (nameV?.t !== 'sym') throw new AcError('fill-template needs a name for the object');
  const rec = build(nameV.name, args);
  makeObject(ctx.env, rec, ctx.rng.u32());
  return ctx.env.getObject(nameV.name)!;
});

export const TEMPLATE_TYPES = [...Object.keys(BUILDERS), 'write-sf'];
