// Minimal REPL: `npm run repl` for interactive use, or `npm run repl -- "(for-example (rv 1 10))"`.
import * as readline from 'node:readline';
import { Ctx, Environment, evalAll, formatError, print } from '../src/engine/index.js';

const env = new Environment();

function run(line: string, seed?: number) {
  const ctx = new Ctx(env, seed);
  try {
    console.log(print(evalAll(line, ctx)));
  } catch (e) {
    console.log('Error: ' + formatError(e, line));
  }
}

const args = process.argv.slice(2);
if (args.length) {
  for (const a of args) run(a, 1);
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  rl.prompt();
  rl.on('line', (l) => { if (l.trim()) run(l); rl.prompt(); });
}
