// Starting objects for a fresh environment, after the tutorial's first chapters.

import { Environment, makeObject, type ObjectRecord } from '../engine/index.js';

const ds = (name: string, clock: string, number: string, rhythm: string, pitch: string, velocity: string, channel: string, comment?: string): ObjectRecord => ({
  name, type: 'data-section', input: { clock, number, rhythm, pitch, velocity, channel, delay: '' }, comment,
});

export const EXAMPLES: ObjectRecord[] = [
  ds('section1', '100', '60', '1', '(walk c2 1)', 'mf', '1', 'Tutorial 1: a walk up from c2.'),
  ds('section6', '100', '200', '(walk 1 (random-value -0.5 0.5) 0.1 5)', '(walk c4 (random-value -5 5) c2 c6)', '(walk mf (random-value -5 5) pp ff)', '1', 'Tutorial 1: random walks in rhythm, pitch and velocity.'),
  { name: 'c-major', type: 'stockpile', mode: 'specify', input: { values: 'c3 d3 e3 f3 g3 a3 b3 c4 d4 e4 f4 g4 a4 b4 c5' }, comment: 'Tutorial 2: a stockpile of pitches.' },
  ds('chords', '250', '(until-time 15)', "(take (series-choice '(3 5 8)) (random-choice '(1 2)) 1 -2)", '(make-chord (random-choice c-major) (random-value 2 4) :block 0)', '(random-value p f)', '1', 'Tutorial 5: chords from the stockpile, grouped by rests.'),
  ds('two-voices', '120', '96', "(plus-min (random-choice '(1 2 3)) 0.15)", '(pitch-and-octave (series-value 0 11) (random-value 3 5))', '(random-value 40 100)', "'(1 2)", 'Tutorial 5: twelve-tone pitch classes in random octaves, alternating channels 1 and 2.'),
];

export function exampleEnv(): Environment {
  const env = new Environment();
  let seed = 11;
  for (const r of EXAMPLES) makeObject(env, r, seed++);
  return env;
}
