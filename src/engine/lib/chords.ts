import { define } from '../define.js';
import { AcError } from '../errors.js';
import { closure, toNum, toSource, type Num } from '../source.js';
import { list, num, type Value } from '../values.js';
import { DEFAULT_STOP, given, once, pull } from './util.js';

define({
  name: 'make-chord', aliases: ['mc'], kind: 'generator', family: 'chords',
  params: ['source-object', 'size-object'],
  keys: { block: undefined, 'pitch-class': undefined, stop: undefined, 'allow-repeats': undefined, limit: undefined },
  summary: 'Chords of a given size from a pitch source; can block intervals, repeats from the previous chord, and range.',
  impl: (a, ctx) => {
    const src = toSource(a['source-object']!);
    const size = toSource(a['size-object']!);
    const blockV = a.block;
    const blocked: number[] = !given(blockV) ? []
      : blockV.t === 'list' ? blockV.items.map((x) => Math.abs(toNum(x, ctx, ':block').v))
      : [Math.abs(toNum(blockV, ctx, ':block').v)];
    const pcMode = given(a['pitch-class']);
    const stop = given(a.stop) ? Math.round(once(a.stop, ctx, ':stop').v) : DEFAULT_STOP;
    // allow-repeats defaults to t; only an explicit nil turns it off.
    const allowRepeats = a['allow-repeats'] === undefined || given(a['allow-repeats']);
    const limitSrc = given(a.limit) ? toSource(a.limit) : undefined;
    let previous: number[] = [];

    const interval = (x: number, y: number) => {
      const d = Math.abs(x - y);
      return pcMode ? Math.min(d % 12, 12 - (d % 12)) % 12 : d;
    };

    return closure('make-chord', (c) => {
      const n = Math.round(pull(size, c, 'chord size').v);
      if (n < 1) throw new AcError(`chord size must be at least 1, got ${n}`);
      const limit = limitSrc ? pull(limitSrc, c, ':limit').v : undefined;
      const chord: Num[] = [];
      let tries = 0;
      while (chord.length < n) {
        const v: Value = src.next(c);
        if (v.t === 'list') throw new AcError('make-chord: the source gave a chord; it should give single pitches');
        const p = toNum(v, c, 'pitch');
        const ok =
          chord.every((q) => !blocked.includes(interval(p.v, q.v))) &&
          (allowRepeats || !previous.includes(p.v)) &&
          (limit === undefined || chord.length === 0 || Math.abs(p.v - chord[0].v) <= limit);
        if (ok) chord.push(p);
        else if (++tries > stop) {
          throw new AcError(`make-chord could not build a ${n}-note chord in ${stop} attempts — the blocked intervals or limits may be impossible`);
        }
      }
      previous = chord.map((p) => p.v);
      return list(chord.map((p) => num(p.v, p.isInt)));
    });
  },
});
