import { Ctx, Environment, evalAll, print } from '../src/engine/index.js';

/** Evaluate text with a fixed seed and return the printed result. */
export function ev(text: string, seed = 1, env = new Environment()): string {
  return print(evalAll(text, new Ctx(env, seed)));
}

/** Evaluate and return the raw value. */
export function val(text: string, seed = 1, env = new Environment()) {
  return evalAll(text, new Ctx(env, seed));
}
