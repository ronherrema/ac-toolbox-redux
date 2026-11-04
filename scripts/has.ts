import { lookupFn } from '../src/engine/index.js';
const names = process.argv.slice(2);
console.log(names.filter((n) => !lookupFn(n)).join(' '));
