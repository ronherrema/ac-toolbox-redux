// Runs the help examples of the named entries in one environment and prints the results.
// npx tsx scripts/try-help.ts combine cal ...
import { Ctx, Environment, evalAll, print } from '../src/engine/index.js';
import help from '../src/ui/help/help-data.json' with { type: 'json' };

const env = new Environment();
for (const name of process.argv.slice(2)) {
  const e = (help as { name: string; examples: { n: number; expr: string }[] }[]).find((x) => x.name === name);
  if (!e) { console.log(`## ${name}: no entry`); continue; }
  console.log(`## ${name}`);
  for (const ex of e.examples) {
    let out: string;
    try { out = print(evalAll(ex.expr, new Ctx(env, 1))); } catch (err) { out = 'ERROR ' + (err as Error).message; }
    console.log(`E${ex.n}: ${ex.expr.replace(/\s+/g, ' ').slice(0, 70)}\n  => ${out.slice(0, 300)}`);
  }
}
