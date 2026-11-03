import { describe, expect, it } from 'vitest';
import { AcError, Environment, formatError, readOne } from '../src/engine/index.js';
import { Rng } from '../src/engine/rng.js';
import { ev, val } from './helpers.js';

function errorOf(text: string): string {
  try {
    val(text);
  } catch (e) {
    expect(e).toBeInstanceOf(AcError);
    return formatError(e, text);
  }
  throw new Error('expected an error');
}

describe('reader', () => {
  it('keeps integers and floats distinct', () => {
    expect(readOne('60')).toEqual({ t: 'int', v: 60 });
    expect(readOne('60.0')).toEqual({ t: 'float', v: 60 });
    expect(readOne('1e2')).toEqual({ t: 'float', v: 100 });
    expect(readOne('1/2')).toEqual({ t: 'float', v: 0.5 });
    expect(readOne('4/2')).toEqual({ t: 'int', v: 2 });
  });
  it('reads the typographic quotes and dashes used in the manual', () => {
    expect(ev('‘(1 2 3)')).toBe('(1 2 3)');
    expect(ev('(+ –12 1)')).toBe('-11');
  });
  it('is case-insensitive for symbols', () => {
    expect(ev('(RANDOM-VALUE 5 5)')).toBe('#<generator random-value>');
    expect(ev('(make (RV 5 5))')).toBe('5');
  });
  it('treats 1/f-value as a symbol, not a ratio', () => {
    expect(readOne('1/f-value')).toEqual({ t: 'sym', name: '1/f-value' });
  });
  it('skips comments', () => {
    expect(ev('; a comment\n(+ 1 2) ; another')).toBe('3');
  });
});

describe('symbols and preferences', () => {
  it('middle C can be c3', () => {
    const env = new Environment();
    env.prefs.middleC = 3;
    expect(ev('(list c3 c4 c-2)', 1, env)).toBe('(60 72 0)');
  });
  it('quoted pitch names stay symbols but work in arithmetic', () => {
    expect(ev("(for-example (rc '(c4)) :number 2)")).toBe('(c4 c4)');
    expect(ev("(make (otf '(c4) + 12))")).toBe('72');
  });
});

describe('numeric typing', () => {
  it('integer bounds give integers, any float gives floats', () => {
    for (const x of (val('(for-example (rv 1 10) :number 200)') as any).items) expect(x.t).toBe('int');
    for (const x of (val('(for-example (rv 1.0 10) :number 200)') as any).items) expect(x.t).toBe('float');
  });
  it('random-value stays in range, inclusive for integers', () => {
    const xs = (val('(for-example (rv 1 3) :number 500)') as any).items.map((x: any) => x.v);
    expect(Math.min(...xs)).toBe(1);
    expect(Math.max(...xs)).toBe(3);
  });
  it(':round quantises', () => {
    for (const x of (val('(for-example (rv 60.0 65 :round 0.5) :number 100)') as any).items) {
      expect((x.v * 2) % 1).toBe(0);
    }
  });
  it('accepts reversed bounds, as the tutorial does with (rv -4.0 -7)', () => {
    for (const x of (val('(for-example (rv -4.0 -7) :number 100)') as any).items) {
      expect(x.v).toBeGreaterThanOrEqual(-7);
      expect(x.v).toBeLessThanOrEqual(-4);
    }
  });
});

describe('seeds', () => {
  it('the same seed replays the same values', () => {
    expect(ev('(for-example (rv 1 1000))', 42)).toBe(ev('(for-example (rv 1 1000))', 42));
    expect(ev('(for-example (rv 1 1000))', 42)).not.toBe(ev('(for-example (rv 1 1000))', 43));
  });
  it('rng state can be saved and restored', () => {
    const r = new Rng(7);
    r.u32();
    const s = r.getState();
    const a = [r.u32(), r.u32()];
    r.setState(s);
    expect([r.u32(), r.u32()]).toEqual(a);
  });
});

describe('generators', () => {
  it('walk reflects at its bounds', () => {
    expect(ev('(for-example (walk 1 1 1 5) :number 12)')).toBe('(1 2 3 4 5 4 3 2 1 2 3 4)');
    expect(ev("(for-example (walk 1 '(1 2) 1 5) :number 6)")).toBe('(1 2 4 5 3 2)');
  });
  it('series-value uses every value before repeating and never repeats across rounds', () => {
    for (let seed = 1; seed < 30; seed++) {
      const xs = (val('(for-example (series-value 0 4) :number 50)', seed) as any).items.map((x: any) => x.v);
      for (let i = 0; i < 50; i += 5) expect(new Set(xs.slice(i, i + 5)).size).toBe(5);
      for (let i = 1; i < 50; i++) expect(xs[i]).not.toBe(xs[i - 1]);
    }
  });
  it('take cycles through its pairs; a negative count means forever', () => {
    expect(ev("(for-example (take 2 'a 1 'b) :number 7)")).toBe('(a a b a a b a)');
    expect(ev("(for-example (take 1 'a -1 'b) :number 4)")).toBe('(a b b b)');
  });
  it('on-the-fly works left to right', () => {
    expect(ev('(make (otf 3 + 2 * 2))')).toBe('10');
    expect(ev("(for-example (otf '(10 20 30) + 1) :number 4)")).toBe('(11 21 31 11)');
  });
  it('make-chord blocks intervals and repeats', () => {
    const chords = (val("(for-example (make-chord (rc '(60 62 64 65 67 69 71 72)) 4 :block 0) :number 50)") as any).items;
    for (const c of chords) expect(new Set(c.items.map((x: any) => x.v)).size).toBe(4);
    const pc = (val("(for-example (make-chord (rv 48 84) 3 :block '(0) :pitch-class t) :number 50)") as any).items;
    for (const c of pc) expect(new Set(c.items.map((x: any) => x.v % 12)).size).toBe(3);
    const nr = (val("(for-example (make-chord (rv 60 72) 3 :allow-repeats nil) :number 50)") as any).items;
    for (let i = 1; i < nr.length; i++) {
      const prev = nr[i - 1].items.map((x: any) => x.v);
      for (const x of nr[i].items) expect(prev).not.toContain(x.v);
    }
  });
  it('plus-min makes rests with the given probability', () => {
    const xs = (val('(for-example (plus-min 1 0.5) :number 2000)') as any).items.map((x: any) => x.v);
    const neg = xs.filter((x: number) => x < 0).length / xs.length;
    expect(neg).toBeGreaterThan(0.45);
    expect(neg).toBeLessThan(0.55);
    expect(ev('(for-example (plus-min 2 0) :number 3)')).toBe('(2 2 2)');
    expect(ev('(for-example (plus-min 2 1) :number 3)')).toBe('(-2 -2 -2)');
  });
  it('from counts up or down', () => {
    expect(ev('(from 3 1)')).toBe('(3 2 1)');
    expect(ev('(from 0 1 :step 1/4)')).toBe('(0.0 0.25 0.5 0.75 1.0)');
  });
  it('make fixes one value', () => {
    expect(ev('(let ((g (rv (make (rv 1 40)) (make (rv 50 100))))) (for-example g :number 3))')).toMatch(/^\(\d+ \d+ \d+\)$/);
  });
});

describe('errors', () => {
  it('reports unbalanced parentheses with a position', () => {
    expect(errorOf('(rv 1 2')).toBe('Missing ) — this ( is never closed (line 1, col 1)');
    expect(errorOf('(rv 1 2))')).toBe('Unexpected ) — there is no ( to match it (line 1, col 9)');
  });
  it('suggests the nearest name', () => {
    expect(errorOf('(random-vlaue 1 2)')).toContain('did you mean random-value?');
  });
  it('reports wrong argument counts and unknown keywords with usage', () => {
    expect(errorOf('(rv 1)')).toContain('Usage: (random-value low high &key round check)');
    expect(errorOf('(rv 1 2 :rond 3)')).toContain('unknown keyword :rond');
  });
  it('explains a missing quote on a data list', () => {
    expect(errorOf('(1 2 3)')).toContain('needs a quote');
  });
  it('reports where inside a nested expression the error is', () => {
    expect(errorOf('(for-example\n  (walk c2 (rv 1)))')).toContain('(line 2, col 12)');
  });
  it('from-number outside a section explains itself', () => {
    expect(errorOf('(from-number)')).toContain('only works inside a section');
  });
});
