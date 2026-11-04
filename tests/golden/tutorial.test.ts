// Values printed in the tutorial PDF. These must match exactly.
import { describe, expect, it } from 'vitest';
import { ev } from '../helpers.js';

describe('golden values from the tutorial', () => {
  it('pitch and dynamic symbols, bpm (pp. 24, 29)', () => {
    expect(ev('(list c2 mf c4 c#4 df4 ef4 c-1 g9)')).toBe('(36 64 60 61 61 63 0 127)');
    expect(ev('(bpm 160)')).toBe('375');
    expect(ev('(mm 120)')).toBe('500');
  });

  it('convert a default shape (p. 39)', () => {
    expect(ev('(convert sine-shape 10 40 80)')).toBe('(60 73 80 78 68 54 43 40 46 59)');
  });

  it('convert-to-lookup-table with line-shape (function reference)', () => {
    expect(ev('(convert-to-lookup-table line-shape 1 10 40 80)')).toBe('(1 40 2 44 3 49 4 53 5 58 6 62 7 67 8 71 9 76 10 80)');
  });

  it('multiple-bandwidths (p. 36)', () => {
    expect(ev('(multiple-bandwidths 1 10 20 25)')).toBe('(1 2 3 4 5 6 7 8 9 10 20 21 22 23 24 25)');
  });

  it('generate-range with major (p. 36)', () => {
    expect(ev('(generate-range (major 36) 72)')).toBe(
      '(36 38 40 41 43 45 47 48 50 52 53 55 57 59 60 62 64 65 67 69 71 72)',
    );
  });

  it('read-from with an index list (p. 41)', () => {
    expect(ev("(for-example (read-from '(a b c) '(2 1 3 3 1 2 1 2 3)) :number 9)")).toBe('(b a c c a b a b c)');
  });

  it('make-chord gathers in order and wraps (p. 54)', () => {
    expect(ev("(for-example (make-chord '(60 62 64 65 67 69 71) 3) :number 6)")).toBe(
      '((60 62 64) (65 67 69) (71 60 62) (64 65 67) (69 71 60) (62 64 65))',
    );
  });

  it('pitch-and-octave (p. 56)', () => {
    expect(ev("(for-example (pitch-and-octave '(60 61 62 63) '(4 5 1 2 3)) :number 10)")).toBe(
      '(60 73 26 39 48 61 74 27 36 49)',
    );
  });

  it('transform-material (p. 57)', () => {
    expect(ev("(for-example (transform-material '(0 1 4) '(0 1 2 5)) :number 18)")).toBe(
      '(0 1 4 1 2 5 2 3 6 5 6 9 0 1 4 1 2 5)',
    );
  });

  it('attacks (p. 82)', () => {
    expect(ev('(attacks 1 :number 10)')).toBe(
      '(0.0 11.111 22.222 33.333 44.444 55.556 66.667 77.778 88.889 100.0)',
    );
  });

  it('line-segment (p. 117)', () => {
    expect(ev('(for-example (line-segment 5 3.0 1.5) :number 5)')).toBe('(3.0 2.625 2.25 1.875 1.5)');
  });

  it('walk with no bounds adds the step (p. 24)', () => {
    expect(ev('(for-example (walk c2 1) :number 5)')).toBe('(36 37 38 39 40)');
  });
});
