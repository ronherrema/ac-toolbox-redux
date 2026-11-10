// Tools for density sections: start times from a density shape, object durations.

import { define } from '../define.js';
import { AcError } from '../errors.js';
import { densityOfStartTimes } from '../sections/density.js';
import { toSource } from '../source.js';
import { float, list, print, typeName } from '../values.js';
import { resolveObject } from './masks.js';
import { given, once } from './util.js';

define({
  name: 'density-of-start-times', aliases: ['density'], kind: 'tool', family: 'rhythm',
  params: ['time', 'shape', 'minimum-density', 'maximum-density'], keys: { function: undefined, unit: undefined },
  summary: 'Start times (seconds, ascending) filling TIME, with a density per UNIT (default 1 s) following a shape between MINIMUM and MAXIMUM.',
  impl: (a, ctx) => {
    const time = once(a.time!, ctx, 'time').v;
    if (!(time > 0)) throw new AcError('time must be a positive number of seconds');
    const unit = given(a.unit) ? once(a.unit, ctx, 'unit').v : 1;
    const fn = given(a.function) ? toSource(a.function) : undefined;
    const starts = densityOfStartTimes(time, a.shape!, once(a['minimum-density']!, ctx, 'minimum-density'), once(a['maximum-density']!, ctx, 'maximum-density'), unit, fn, ctx);
    return list(starts.map(float));
  },
});

define({
  name: 'get-object-duration', kind: 'tool', family: 'inspection', params: ['object'], keys: { seconds: undefined },
  summary: 'The duration of a section in milliseconds (or seconds with :seconds t).',
  impl: (a, ctx) => {
    const o = resolveObject(a.object!, ctx);
    if (o.t !== 'obj' || o.kind !== 'section') throw new AcError(`get-object-duration needs a section, got ${typeName(o)} ${print(o)}`);
    const ms = (o.data as { section: { duration: number } }).section.duration;
    return float(given(a.seconds) ? ms / 1000 : ms);
  },
});
