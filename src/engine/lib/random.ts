import { define } from '../define.js';
import { numericResult } from '../numeric.js';
import { closure, needSequence } from '../source.js';
import { numSource, pull } from './util.js';

define({
  name: 'random-value', aliases: ['rv'], kind: 'generator', family: 'random',
  params: ['low', 'high'], keys: { round: undefined, check: undefined },
  summary: 'Uniform random number between LOW and HIGH; integers if both bounds are integers.',
  impl: (a) => {
    const lo = numSource(a.low!), hi = numSource(a.high!), round = a.round;
    return closure('random-value', (c) => {
      const l = pull(lo, c, 'low'), h = pull(hi, c, 'high');
      const isInt = l.isInt && h.isInt;
      const x = isInt ? c.rng.intIn(l.v, h.v) : c.rng.uniform(Math.min(l.v, h.v), Math.max(l.v, h.v));
      return numericResult(x, isInt, round, c);
    });
  },
});

define({
  name: 'random-choice', aliases: ['rc'], kind: 'generator', family: 'random',
  params: ['sequence'],
  summary: 'Uniform random choice from a list or stockpile.',
  impl: (a) => {
    const items = needSequence(a.sequence!, 'random-choice sequence');
    return closure('random-choice', (c) => items[c.rng.index(items.length)]);
  },
});
