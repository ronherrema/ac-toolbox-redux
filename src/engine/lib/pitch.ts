import { define } from '../define.js';
import { AcError } from '../errors.js';
import { closure, needSequence, toNum, toSource } from '../source.js';
import { type Value, int, list, num } from '../values.js';
import { apply } from '../eval.js';
import { applyValue, toTransformer, type Transformer } from '../transform.js';
import { once, pull } from './util.js';

/** Scale generators: START, then repeatedly add the next interval of the pattern. */
const SCALES: Record<string, number[]> = {
  major: [2, 2, 1, 2, 2, 2, 1],
  'harmonic-minor': [2, 1, 2, 2, 1, 3, 1],
  'melodic-minor': [2, 1, 2, 2, 2, 2, 1],
  pentatonic: [2, 2, 3, 2, 3],
  'whole-tone': [2],
  chromatic: [1],
};

for (const [name, steps] of Object.entries(SCALES)) {
  define({
    name, kind: 'generator', family: 'pitch', params: ['start'],
    summary: `Next note of an ascending ${name} scale beginning on START.`,
    impl: (a, ctx) => {
      const s = once(a.start!, ctx, 'start');
      let cur = s.v, i = -1;
      return closure(name, () => {
        if (i >= 0) cur += steps[i % steps.length];
        i++;
        return num(cur, s.isInt);
      });
    },
  });
}

define({
  name: 'pitch-and-octave', aliases: ['spread'], kind: 'generator', family: 'pitch',
  params: ['pitch', 'octave'],
  summary: 'Pitch class from PITCH (mod 12) placed in the octave from OCTAVE; chords keep their intervals.',
  impl: (a) => {
    const p = toSource(a.pitch!), o = toSource(a.octave!);
    return closure('pitch-and-octave', (c) => {
      const pv = p.next(c);
      const oct = Math.round(pull(o, c, 'octave').v);
      const base = 12 * (oct + 1 + (4 - c.env.prefs.middleC));
      const place = (x: Value) => {
        const n = toNum(x, c, 'pitch');
        const pc = ((n.v % 12) + 12) % 12;
        return { pc, v: n };
      };
      if (pv.t === 'list') {
        // Assumption: the chord's first pitch goes into the octave and the rest keep their intervals.
        if (pv.items.length === 0) return pv;
        const first = place(pv.items[0]);
        const shift = base + first.pc - first.v.v;
        return list(pv.items.map((x) => {
          const n = toNum(x, c, 'pitch');
          return num(n.v + shift, n.isInt);
        }));
      }
      const { pc, v } = place(pv);
      return num(base + pc, v.isInt);
    });
  },
});

define({
  name: 'transform-material', kind: 'generator', family: 'pitch',
  params: ['material', 'produce-intervals'], keys: { transformer: undefined },
  summary: 'Plays through MATERIAL transformed by one value (by default transposed), then by the next value, and so on.',
  impl: (a) => {
    const mat = needSequence(a.material!, 'transform-material material');
    const maker = a.transformer && a.transformer.t !== 'nil' ? a.transformer : undefined;
    const iv = toSource(a['produce-intervals']!);
    let i = 0, interval: Value = int(0);
    let tr: Transformer | undefined;
    return closure('transform-material', (c) => {
      if (i === 0) {
        interval = iv.next(c);
        // :transformer is a function of one argument that makes a transformer, e.g. #'stretch.
        tr = maker ? toTransformer(apply(maker, [interval], c), 'transformer') : undefined;
      }
      const x = mat[i];
      i = (i + 1) % mat.length;
      if (tr) return applyValue(tr, x, { i, n: mat.length }, c);
      const d = toNum(interval, c, 'interval');
      if (x.t === 'list') return list(x.items.map((y) => { const n = toNum(y, c, 'material'); return num(n.v + d.v, n.isInt && d.isInt); }));
      const n = toNum(x, c, 'material');
      return num(n.v + d.v, n.isInt && d.isInt);
    });
  },
});

