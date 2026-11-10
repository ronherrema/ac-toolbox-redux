import { describe, expect, it } from 'vitest';
import { Ctx, Environment, evalAll, makeObject, print, removeObject } from '../src/engine/index.js';
import { importMidi } from '../src/engine/objects.js';
import { writeMidi } from '../src/engine/midi/write.js';
import { loadProject, parseProject, serializeProject } from '../src/engine/project.js';
import type { SectionOutput } from '../src/engine/sections/types.js';

const run = (env: Environment, text: string, seed = 7) => evalAll(text, new Ctx(env, seed));
const show = (env: Environment, text: string) => print(run(env, text));
const sec = (env: Environment, name: string) => env.records.get(name)!.output as SectionOutput;

describe('density sections', () => {
  it('fill TIME with NUMBER notes at percentages from the attack function, in time order', () => {
    const env = new Environment();
    run(env, "(fill-template density-section d 10 4 '(50 0 100 25) 100 '(60 62 64 65) mf 1)");
    const s = sec(env, 'd');
    expect(s.notes.map((n) => n.start)).toEqual([0, 2500, 5000, 10000]);
    expect(s.notes.map((n) => n.pitch)).toEqual([60, 62, 64, 65]);   // values in time order
    expect(s.duration).toBe(10100);
    expect(s.notes.every((n) => n.dur === 100)).toBe(true);
  });

  it('attacks scales summed intervals into 0-100 and (from-number) is the number', () => {
    const env = new Environment();
    run(env, "(fill-template density-section a 20 5 (attacks '(1 2)) 100 (convert line-shape (from-number) 40 80) mf 1)");
    const s = sec(env, 'a');
    expect(s.notes.map((n) => Math.round(n.start))).toEqual([0, 3333, 10000, 13333, 20000]);
    expect(s.notes.map((n) => n.pitch)).toEqual([40, 50, 60, 70, 80]);
  });

  it('refuses attacks outside 0-100, on the attack field', () => {
    const env = new Environment();
    try { run(env, "(fill-template density-section b 10 3 '(10 50 101) 100 60 mf 1)"); expect.fail(); }
    catch (e) { expect(String((e as Error).message)).toMatch(/outside 0-100/); }
  });

  it('density-of-start-times: line-shape 1-10 over 10 s gives 1, 2 ... 10 per second', () => {
    const env = new Environment();
    const starts = (run(env, '(density-of-start-times 10 line-shape 1 10)') as { items: { v: number }[] }).items.map((x) => x.v);
    expect(starts).toHaveLength(55);
    const perSecond = Array.from({ length: 10 }, (_, k) => starts.filter((t) => t >= k && t < k + 1).length);
    expect(perSecond).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(show(env, '(length (density 10 line-shape 1 10 :unit .5))')).toBe('110');
  });

  it('density-curve sections follow the shape', () => {
    const env = new Environment();
    run(env, '(fill-template density-curve-section dc 10 line-shape 1 10 1 (rv 100 200) 60 (convert line-shape (from-number) pp ff) 1)');
    const s = sec(env, 'dc');
    expect(s.notes).toHaveLength(55);
    expect(s.notes[0].vel).toBe(31);
    expect(s.notes[54].vel).toBe(106);
  });
});

describe('code objects: your own functions', () => {
  it('Lisp defuns become functions for any field; remaking a code object marks users stale', () => {
    const env = new Environment();
    makeObject(env, { name: 'mine', type: 'code', input: { language: 'lisp', code: '(defun octave-up (x) (+ x 12))\n(defun twice (x) (* 2 x))' } });
    expect(show(env, '(octave-up 60)')).toBe('72');
    run(env, '(fill-template data-section d 100 3 1 (octave-up 48) mf 1)');
    expect(sec(env, 'd').notes[0].pitch).toBe(60);
    const { staled } = makeObject(env, env.records.get('mine')!);
    expect(staled).toContain('d');
  });

  it('JavaScript: functions, define(), generators, chords, seeded random', () => {
    const env = new Environment();
    makeObject(env, {
      name: 'js', type: 'code',
      input: {
        language: 'javascript',
        code: `
          export function octaveUp(x) { return x + 12; }
          function* zigzag(lo, hi) { let x = lo, d = 1; for (;;) { yield x; if (x + d > hi || x + d < lo) d = -d; x += d; } }
          function majorChord(root) { return [root, root + 4, root + 7]; }
          function wobble(src, amount) { return () => src() + randomInt(-amount, amount); }
          define('coin', () => (random() < 0.5 ? 60 : 72));
        `,
      },
    });
    expect((env.records.get('js')!.output as { functions: string[] }).functions.sort()).toEqual(['coin', 'major-chord', 'octave-up', 'wobble', 'zigzag']);
    expect(show(env, '(octave-up 60)')).toBe('72');
    expect(show(env, '(for-example (zigzag 1 3) :number 7)')).toBe('(1 2 3 2 1 2 3)');
    expect(show(env, '(major-chord 60)')).toBe('(60 64 67)');
    run(env, '(fill-template data-section d 100 4 1 (list (major-chord 48)) mf 1)');
    expect(sec(env, 'd').notes[0].pitch).toEqual([48, 52, 55]);
    const a = show(env, "(for-example (wobble (walk 60 1) 1) :number 10)");
    expect(a).toBe(show(env, "(for-example (wobble (walk 60 1) 1) :number 10)"));
    expect(show(env, '(produce 4 (coin))')).toMatch(/^\((60|72)( (60|72)){3}\)$/);
  });

  it('reports JavaScript errors and refuses built-in names', () => {
    const env = new Environment();
    expect(() => makeObject(env, { name: 'bad', type: 'code', input: { language: 'javascript', code: 'function f( {' } })).toThrow(/syntax error/);
    expect(() => makeObject(env, { name: 'bad', type: 'code', input: { language: 'javascript', code: 'function transpose(x) { return x }' } })).toThrow(/built-in/);
    makeObject(env, { name: 'thrower', type: 'code', input: { language: 'javascript', code: 'function boom(x) { throw new Error("no " + x) }' } });
    expect(() => run(env, '(boom 3)')).toThrow(/boom: no 3/);
  });

  it('removing a code object removes its functions; projects bring them back', () => {
    const env = new Environment();
    makeObject(env, { name: 'mine', type: 'code', input: { language: 'lisp', code: '(defun octave-up (x) (+ x 12))' } });
    const saved = serializeProject(env, 'p', 'test');
    removeObject(env, 'mine');
    expect(() => run(env, '(octave-up 1)')).toThrow();
    const env2 = new Environment();
    loadProject(env2, parseProject(saved), 'replace');
    expect(show(env2, '(octave-up 1)')).toBe('13');
  });
});

describe('MIDI import', () => {
  it('a written file comes back as a section, with chords grouped', () => {
    const env = new Environment();
    run(env, "(fill-template data-section src 125 4 '(1 1 2 1) '((60 64 67) 62 64 65) '(64 80 100 127) '(1 1 2 2))");
    const file = writeMidi(sec(env, 'src').notes, { bpm: 120 });
    const { record } = importMidi(env, 'back', file.bytes, 'src.mid');
    const s = record.output as SectionOutput;
    expect(s.notes.map((n) => n.pitch)).toEqual([[60, 64, 67], 62, 64, 65]);
    expect(s.notes.map((n) => Math.round(n.start))).toEqual([0, 125, 250, 500]);
    expect(s.notes.map((n) => n.ch)).toEqual([1, 1, 2, 2]);
    expect(s.clock).toBe(500);
    expect(show(env, "(extract 'rhythm back)")).toBe('(0.25 0.25 0.5 0.25)');
    run(env, "(fill-template transform up back :pitch (transpose 12))");
    expect(sec(env, 'up').notes[1].pitch).toBe(74);
  });

  it('rejects files that are not MIDI', () => {
    const env = new Environment();
    expect(() => importMidi(env, 'x', new TextEncoder().encode('hello'), 'x.txt')).toThrow(/Not a MIDI file/);
  });
});

describe('transition tables from material', () => {
  it('derive-transition-table learns from a list and from an imported section', () => {
    const env = new Environment();
    // In (a b c d e a b c), after b always comes c: a first-order chain never breaks that.
    const seq = show(env, "(for-example (transition (derive-transition-table '(a b c d e a b c) 1) '(b) t) :number 30)");
    const items = seq.slice(1, -1).split(' ');
    items.forEach((x, i) => { if (x === 'b' && i + 1 < items.length) expect(items[i + 1]).toBe('c'); });
    run(env, "(fill-template data-section src 100 6 1 '(60 62 64 60 62 67) '(40 80) 1)");
    const file = writeMidi(sec(env, 'src').notes, { bpm: 120 });
    importMidi(env, 'tune', file.bytes, 'tune.mid');
    const p = show(env, "(for-example (transition (derive-transition-table tune 1 :key #'note-pitch) '(60) t) :number 20)");
    const ps = p.slice(1, -1).split(' ').map(Number);
    ps.forEach((x, i) => { if (x === 60 && i + 1 < ps.length) expect(ps[i + 1]).toBe(62); });
    expect(show(env, "(for-example (transition (derive-transition-table tune 0 :key #'note-velocity)) :number 10)")).toMatch(/^\(((40|80) ?)+\)$/);
  });
});
