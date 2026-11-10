import { describe, expect, it } from 'vitest';
import { Ctx, Environment, evalAll, makeObject, print } from '../src/engine/index.js';
import type { SectionOutput } from '../src/engine/sections/types.js';

const run = (env: Environment, text: string, seed = 7) => evalAll(text, new Ctx(env, seed));
const show = (env: Environment, text: string) => print(run(env, text));
const sec = (env: Environment, name: string) => env.records.get(name)!.output as SectionOutput;

function env1() {
  const env = new Environment();
  run(env, '(fill-template data-section src 100 8 1 (from 60 67) (rc \'(p ff)) \'(1 2))');
  return env;
}

describe('transformers on values (reference examples)', () => {
  const env = new Environment();
  const cases: [string, string][] = [
    ["(show-transformation (transpose 12) '(60 62 64 65))", '(72 74 76 77)'],
    ["(show-transformation (stretch 2) '(1 8 2 4 2))", '(2 16 4 8 4)'],
    ["(show-transformation (clip 0 10) '(5 10 15 2 -1 0))", '(5 10 10 2 0 0)'],
    ["(show-transformation (compress 100 50) '(0 20 40 50 60 75 80 100))", '(50 50 50 50 50 50 50 50)'],
    ["(show-transformation (expand 0 50) '(0 20 100))", '(50 50 50)'],
    ["(show-transformation (mirror 60) '(60 62 64 65 59 56 55))", '(60 58 56 55 61 64 65)'],
    ["(show-transformation (limit-range 60 72) '(50 60 62 72 75))", '(62 60 62 72 63)'],
    ["(show-transformation (quantize 2) '(0 1 3 5))", '(0 2 4 6)'],
    ["(show-transformation (force-mod 12 (transpose 1)) '(60 64 67))", '(1 5 8)'],
    ["(show-transformation (change-octave 2) '(60 64 67))", '(36 40 43)'],
    ["(show-transformation (invert) '(60 64 67 62))", '(60 56 53 58)'],
    ["(show-transformation (remove-doubles) '(60 (60 64 60 60)))", '(60 (60 64))'],
    ["(show-transformation (remove-successive) '(60 (60 64 67) (60 64 67) (60 64 69)))", '(60 (60 64 67) () (69))'],
    ["(show-transformation (compose (remove-doubles) (transpose 12)) '(60 (60 64 60 60)))", '(72 (72 76))'],
    ["(show-transformation (replace-if = 60 72 40) '(40 50 60 70 80))", '(40 40 72 40 40)'],
    ["(show-transformation (replace-value 60 '((48 72))) '(60 62 60))", '((48 72) 62 (48 72))'],
    ["(show-transformation (tran * 2 + 1) '(1 2 3))", '(3 5 7)'],
    ["(show-transformation (tran + 1 * 2) '(1 2 3))", '(4 6 8)'],
    ["(show-transformation (translate 60 72 40 80) '(60 66 72))", '(40 60 80)'],
    ["(show-transformation (translate 60 64 40 80 :clip nil) '(58 60 66))", '(58 40 66)'],
    ["(show-transformation (transform-some transpose (45 50) 24) '(44 45 50 51))", '(44 69 74 51)'],
    ["(show-transformation (transform-by-index '(1 3) (transpose 12)) '(1 1 1 1))", '(13 1 13 1)'],
    ["(show-transformation (funnel '(1 5 9)) '(1 2 6 8 9))", '(1 1 5 9 9)'],
    ["(transform-stockpile '(60 64 67) (force-mod 12 (invert)))", '(0 8 5)'],
  ];
  for (const [expr, want] of cases) it(expr, () => expect(show(env, expr)).toBe(want));
});

describe('the Transform method on sections', () => {
  it('tempo stretches times between notes and durations; attack keeps durations', () => {
    const env = env1();
    run(env, '(fill-template transform t1 src :tempo (stretch 2))');
    run(env, '(fill-template transform t2 src :attacks (stretch 2))');
    expect(sec(env, 't1').notes.map((n) => n.start)).toEqual([0, 200, 400, 600, 800, 1000, 1200, 1400]);
    expect(sec(env, 't1').notes[0].dur).toBe(200);
    expect(sec(env, 't1').duration).toBe(1600);
    expect(sec(env, 't2').notes[0].dur).toBe(100);
    expect(sec(env, 't2').notes[1].start).toBe(200);
  });

  it('fields apply in turn and leave the source unchanged', () => {
    const env = env1();
    run(env, '(fill-template transform t src :pitch (transpose 12) :velocity (replace-all 1) :channel (replace-all 3))');
    const t = sec(env, 't');
    expect(t.notes.map((n) => n.pitch)).toEqual([72, 73, 74, 75, 76, 77, 78, 79]);
    expect(new Set(t.notes.map((n) => n.vel))).toEqual(new Set([1]));
    expect(new Set(t.notes.map((n) => n.ch))).toEqual(new Set([3]));
    expect(sec(env, 'src').notes[0].pitch).toBe(60);
  });

  it('transform-if, if-channel and transform-or select events by other parameters', () => {
    const env = env1();
    run(env, "(fill-template transform a src :whatever (transform-if 'velocity (anything > 80) 'pitch (transpose -12)))");
    const src = sec(env, 'src'), a = sec(env, 'a');
    a.notes.forEach((n, i) => expect(n.pitch).toBe((src.notes[i].pitch as number) - (src.notes[i].vel > 80 ? 12 : 0)));
    run(env, "(fill-template transform b src :whatever (if-channel 2 'pitch (transpose 24)))");
    sec(env, 'b').notes.forEach((n, i) => expect(n.pitch).toBe((src.notes[i].pitch as number) + (n.ch === 2 ? 24 : 0)));
    run(env, "(fill-template transform c src :whatever (transform-or (list 'start-time (anything < 150) 'pitch (anything = 67)) 'velocity (replace-all 1)))");
    expect(sec(env, 'c').notes.map((n) => n.vel === 1)).toEqual([true, true, false, false, false, false, false, true]);
  });

  it('insert-rest and shove make rests; later notes move on', () => {
    const env = env1();
    run(env, "(fill-template transform r src :whatever (insert-rest '(200 500) 50))");
    expect(sec(env, 'r').notes.map((n) => n.start)).toEqual([0, 100, 250, 350, 450, 600, 700, 800]);
    run(env, "(fill-template transform s src :attacks (shove '(2) 1000))");
    expect(sec(env, 's').notes.map((n) => n.start)).toEqual([0, 100, 1200, 1300, 1400, 1500, 1600, 1700]);
  });

  it('scale-tempo matches a duration in seconds', () => {
    const env = env1();
    run(env, '(fill-template transform st src :tempo (scale-tempo src 4))');
    expect(sec(env, 'st').duration).toBeCloseTo(4000);
  });

  it('a plain value transformer in Whatever is reported on that field', () => {
    const env = env1();
    expect(() => run(env, '(fill-template transform x src :whatever (transpose 1))')).toThrow(/field of the parameter/);
  });

  it('transforms stockpiles', () => {
    const env = new Environment();
    run(env, "(fill-template specify-stockpile stock1 1 2 3 4 5)");
    run(env, "(fill-template transform t6 stock1 :whatever (transform-by-index '(1 3 5) (transpose 10)))");
    expect(show(env, "(extract 'pitch t6)")).toBe('(11 2 13 4 15)');
  });
});

describe('the Filter method', () => {
  it('without gaps, later notes move earlier', () => {
    const env = env1();
    run(env, "(fill-template filter keep src (band-pass 62 64) 'pitch nil)");
    expect(sec(env, 'keep').notes.map((n) => [n.start, n.pitch])).toEqual([[0, 62], [100, 63], [200, 64]]);
    run(env, "(fill-template filter gaps src (band-pass 62 64) 'pitch t)");
    expect(sec(env, 'gaps').notes.map((n) => n.start)).toEqual([200, 300, 400]);
  });

  it('section filters: channels, filter-if, sieve, interval and repetition filters', () => {
    const env = env1();
    run(env, "(fill-template filter chan2 src (other (select-channel 2)) 'whatever t)");
    expect(sec(env, 'chan2').notes.every((n) => n.ch === 2)).toBe(true);
    run(env, "(fill-template filter fi src (other (filter-if 'channel (value-pass 1) 'pitch (low-pass 62))) 'whatever t)");
    expect(sec(env, 'fi').notes.map((n) => n.pitch)).toEqual([60, 61, 62, 63, 65, 67]);
    run(env, "(fill-template filter sv src (other (sieve-filter (sieve 3 1 1 8))) 'whatever t)");
    expect(sec(env, 'sv').notes.map((n) => n.pitch)).toEqual([60, 63, 66]);
    run(env, "(fill-template data-section ds5 100 8 1 '(60 62 62 64 67 69 67 63) mf 1)");
    run(env, "(fill-template filter pi ds5 (other (pitch-interval-filter :intervals '(0 2))) 'whatever t)");
    expect(sec(env, 'pi').notes.map((n) => n.pitch)).toEqual([60, 64, 67, 63]);
  });

  it('filter-stockpile accepts section filters such as sieve-filter', () => {
    const env = new Environment();
    expect(show(env, '(filter-stockpile (from 1 10) (sieve-filter (sieve 3 1 1 10)))')).toBe('(1 4 7 10)');
  });
});

describe('methods: backwards, join, slice', () => {
  it('on sections, stockpiles and shapes', () => {
    const env = env1();
    expect(show(env, "(extract 'pitch (backwards src))")).toBe('(67 66 65 64 63 62 61 60)');
    expect(show(env, '(get-length (join src src))')).toBe('16');
    expect(show(env, "(extract 'raw-attack (slice src 50 100))")).toBe('(0 100 200 300)');
    expect(show(env, "(extract 'pitch (slice src 2 4 :by-number t))")).toBe('(61 62 63)');
    expect(show(env, "(slice '(1 2 3 4) 0 50)")).toBe('(1 2)');
    expect(show(env, '(get-length (join line-shape sine-shape))')).toBe('256');
  });

  it('a derived object holds an expression such as (slice src 0 50)', () => {
    const env = env1();
    makeObject(env, { name: 'half', type: 'derived', input: { expression: '(slice src 0 50)' } });
    expect(sec(env, 'half').notes).toHaveLength(4);
    makeObject(env, { name: 'rev', type: 'derived', input: { expression: "(backwards '(1 2 3))" } });
    expect(print({ t: 'list', items: (env.records.get('rev')!.output as { values: never[] }).values })).toBe('(3 2 1)');
  });
});

describe('editing events by hand', () => {
  it('replaces the notes, marks the section edited and its users stale; Make clears it', async () => {
    const { editSection } = await import('../src/engine/objects.js');
    const env = env1();
    run(env, '(fill-template transform t src :pitch (transpose 12))');
    const notes = sec(env, 'src').notes.map((n) => ({ ...n }));
    notes[0].pitch = [72, 76];
    notes.pop();
    const { record, staled } = editSection(env, 'src', notes);
    expect(record.edited).toBe(true);
    expect(sec(env, 'src').notes).toHaveLength(7);
    expect(sec(env, 'src').notes[0].pitch).toEqual([72, 76]);
    expect(staled).toEqual(['t']);
    expect(() => editSection(env, 'src', [{ ...notes[0], pitch: 200 }])).toThrow(/0-127/);
    run(env, '(fill-template transform t src :pitch (transpose 12))');
    expect(sec(env, 't').notes[0].pitch).toEqual([84, 88]);
    makeObject(env, env.records.get('src')!);
    expect(env.records.get('src')!.edited).toBe(false);
  });
});
