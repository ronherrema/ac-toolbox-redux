// Dynamical systems (contributed to the original by Gijs de Bruin): each application
// iterates the system GIANT times and returns one variable (or a list of them).

import type { Ctx } from '../context.js';
import { define, type Args } from '../define.js';
import { AcError } from '../errors.js';
import { closure, toSource, type Source } from '../source.js';
import { float, list, type Value } from '../values.js';
import { given, once, pull } from './util.js';

interface System {
  name: string;
  vars: string[];              // initial-value parameter names, in state order
  params: string[];            // parameters that may vary over time
  step: (s: number[], p: Record<string, number>, h: number, t: number) => number[];
  /** keyword -> indices of the state returned; 'default' when none is given */
  outputs: Record<string, number[]>;
  stepsize?: boolean;
  scale?: (s: number[], p: Record<string, number>) => number[];
  summary: string;
}

function chaos(sys: System) {
  const keys: Record<string, Value | undefined> = { first: undefined };
  for (const k of Object.keys(sys.outputs)) if (k !== 'default') keys[k] = undefined;
  if (sys.stepsize) keys.stepsize = float(0.01);
  define({
    name: sys.name, kind: 'generator', family: 'chaos', params: [...sys.vars, ...sys.params, 'giant'], keys,
    summary: sys.summary,
    impl: (a: Args, ctx: Ctx) => {
      let s = sys.vars.map((v) => once(a[v.toLowerCase()]!, ctx, v).v);
      const ps: Record<string, Source> = Object.fromEntries(sys.params.map((p) => [p, toSource(a[p.toLowerCase()]!)]));
      const giant = toSource(a.giant!);
      const h = sys.stepsize ? once(a.stepsize!, ctx, 'stepsize').v : 1;
      const outKey = Object.keys(sys.outputs).find((k) => k !== 'default' && given(a[k])) ?? 'default';
      const idx = sys.outputs[outKey];
      let first = given(a.first), t = 0;
      const emit = (st: number[], p: Record<string, number>) => {
        const shown = sys.scale ? sys.scale(st, p) : st;
        return idx.length === 1 ? float(shown[idx[0]]) : list(idx.map((i) => float(shown[i])));
      };
      return closure(sys.name, (c) => {
        const p = Object.fromEntries(Object.entries(ps).map(([k, src]) => [k, pull(src, c, k).v]));
        if (first) { first = false; return emit(s, p); }
        const n = Math.max(1, Math.round(pull(giant, c, 'giant').v));
        for (let i = 0; i < n; i++) {
          s = sys.step(s, p, h, t);
          t += h;
        }
        if (s.some((x) => !Number.isFinite(x))) throw new AcError(`${sys.name} has run away to infinity — choose parameters in the stable range`);
        return emit(s, p);
      });
    },
  });
}

chaos({
  name: 'henon', vars: ['x', 'y'], params: ['a', 'b'],
  step: ([x, y], p) => [y + 1 - p.a * x * x, p.b * x],
  outputs: { default: [0], eye: [1], xy: [0, 1] },
  summary: 'The Hénon map: x(n+1) = y(n) + 1 - a x(n)², y(n+1) = b x(n).',
});

chaos({
  name: 'lorenz', vars: ['x', 'y', 'z'], params: ['sigma', 'r', 'b'], stepsize: true,
  step: ([x, y, z], p, h) => [x + p.sigma * (y - x) * h, y + (p.r * x - y - x * z) * h, z + (x * y - p.b * z) * h],
  outputs: { default: [0], eye: [1], zet: [2], xy: [0, 1], xyz: [0, 1, 2] },
  summary: 'The Lorenz system, integrated with STEPSIZE.',
});

chaos({
  name: 'roessler', vars: ['x', 'y', 'z'], params: ['mu'], stepsize: true,
  step: ([x, y, z], p, h) => [x - (y + z) * h, y + (x + y / 5) * h, z + (1 / 5 + z * (x - p.mu)) * h],
  outputs: { default: [0], eye: [1], zet: [2], xy: [0, 1], xyz: [0, 1, 2] },
  summary: 'The Rössler system, integrated with STEPSIZE.',
});

chaos({
  name: 'duffing', vars: ['x', 'y'], params: ['a', 'b', 'g', 'omega'], stepsize: true,
  step: ([x, y], p, h, t) => [x + y * h, y + (-p.a * y - p.b * x ** 3 + p.g * Math.cos(p.omega * t)) * h],
  outputs: { default: [0], eye: [1], xy: [0, 1] },
  summary: 'The Duffing oscillator: a driven oscillator with a cubic stiffness term.',
});

chaos({
  name: 'pendulum', vars: ['x', 'y'], params: ['omega', 'damp', 'bigomega', 'biga'], stepsize: true,
  step: ([x, y], p, h, t) => [x + y * h, y + (-(p.omega ** 2) * Math.sin(x) - p.damp * y + p.biga * Math.cos(p.bigomega * t)) * h],
  outputs: { default: [0], eye: [1], xy: [0, 1] },
  summary: 'A driven, damped pendulum.',
});

chaos({
  name: 'standard-map', vars: ['i', 'y'], params: ['k'],
  step: ([i, y], p) => { const i2 = i + p.k * Math.sin(y); return [i2, y + i2]; },
  outputs: { default: [1], eye: [0], xy: [1, 0] },
  summary: 'The standard map: I(n+1) = I(n) + K sin Y(n), Y(n+1) = Y(n) + I(n+1).',
});

chaos({
  name: 'logist', vars: ['start'], params: ['growthfactor', 'maxpop'],
  step: ([x], p) => [p.growthfactor * x * (1 - x)],
  scale: (s, p) => s.map((x) => x * p.maxpop),
  outputs: { default: [0] },
  summary: 'The logistic map, scaled to a population of at most MAXPOP.',
});

chaos({
  name: 'logist2', vars: ['x', 'y'], params: ['growthfactor', 'maxpop'],
  step: ([x, y], p) => [p.growthfactor * x * (1 - x - y), p.growthfactor * x * y],
  scale: (s, p) => s.map((x) => x * p.maxpop),
  outputs: { default: [0], eye: [1], xy: [0, 1] },
  summary: 'Two populations, hunter and prey, scaled to MAXPOP.',
});
