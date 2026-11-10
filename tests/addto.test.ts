import { expect, test } from 'vitest';
import { ev } from './helpers.js';

test('add-to adds two sources, a new pair each time', () => {
  expect(ev("(for-example (add-to 60 '(0 2 4 5 7 9 11 12)) :number 10)")).toBe('(60 62 64 65 67 69 71 72 60 62)');
  expect(ev("(for-example (midi->notename (add-to '(c4 d4 e4 f4) '(-12 12))) :number 10)")).toBe('(c3 d5 e3 f5 c3 d5 e3 f5 c3 d5)');
  expect(ev("(for-example (add-to (list '(60 64 67)) 12) :number 3)")).toBe('((72 76 79) (72 76 79) (72 76 79))');
  const r = ev('(for-example (add-to 60 (random-value -12 12)))');
  for (const x of r.slice(1, -1).split(' ').map(Number)) expect(x >= 48 && x <= 72).toBe(true);
});
