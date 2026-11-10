import help from '../src/ui/help/help-data.json' with { type: 'json' };
const names = process.argv.slice(2);
for (const n of names) { const e = (help as any[]).find((x) => x.name === n); if (!e) { console.log('## ' + n + ' MISSING'); continue; }
  console.log('## ' + n + '\n' + e.signatures.join('\n') + '\n' + e.paragraphs.join('\n') + '\n' + e.examples.map((x: any) => `E${x.n}: ${x.expr}`).join('\n') + '\n'); }
