import { describe, expect, it } from 'vitest';
import { Ctx, Environment, evalAll, makeObject, specifyObject, type ObjectRecord } from '../src/engine/index.js';
import { applyScheme, variantOutput, republishAll } from '../src/engine/objects.js';
import type { SectionOutput } from '../src/engine/sections/types.js';
import { loadProject, parseProject, serializeProject } from '../src/engine/project.js';

const run = (env: Environment, text: string, seed = 7) => evalAll(text, new Ctx(env, seed));
const sec = (env: Environment, name: string) => env.records.get(name)!.output as SectionOutput;
const ds = (name: string, number: string, rhythm = '1', pitch = '60'): ObjectRecord =>
  ({ name, type: 'data-section', input: { clock: '100', number, rhythm, pitch, velocity: 'mf', channel: '1', delay: '' } });

function base() {
  const env = new Environment();
  makeObject(env, ds('a', '4'), 1);            // 4 notes, 400 ms
  makeObject(env, ds('b', '2', '2', '72'), 2); // 2 notes, 400 ms
  return env;
}

describe('combined sections', () => {
  it('sequential: one after another, a number is a gap in seconds', () => {
    const env = base();
    makeObject(env, { name: 'seq', type: 'sequential-section', input: { sections: 'a 1 b' } });
    const s = sec(env, 'seq');
    expect(s.notes.map((n) => n.start)).toEqual([0, 100, 200, 300, 1400, 1600]);
    expect(s.duration).toBe(1800);
    expect(s.count).toBe(6);
  });

  it('parallel: together, a number delays only the next section', () => {
    const env = base();
    makeObject(env, { name: 'par', type: 'parallel-section', input: { sections: 'a 0.5 b a' } });
    const s = sec(env, 'par');
    expect(s.notes.filter((n) => n.pitch === 72).map((n) => n.start)).toEqual([500, 700]);
    expect(s.notes.filter((n) => n.pitch === 60 && n.start === 0)).toHaveLength(2);
    expect(s.duration).toBe(900);
  });

  it('timed: start times then sections', () => {
    const env = base();
    makeObject(env, { name: 't', type: 'timed-section', input: { sections: '0 a 2.5 b' } });
    expect(sec(env, 't').notes.filter((n) => n.pitch === 72)[0].start).toBe(2500);
  });

  it('reports unmade and unknown members on the sections field', () => {
    const env = base();
    specifyObject(env, ds('c', '3'));
    expect(() => makeObject(env, { name: 's', type: 'sequential-section', input: { sections: 'a c' } })).toThrow(/specified but not made/);
    try { makeObject(env, { name: 's', type: 'sequential-section', input: { sections: 'zz' } }); } catch (e) { expect((e as { field?: string }).field).toBe('sections'); }
  });

  it('can be combined again (a sequential of parallels)', () => {
    const env = base();
    makeObject(env, { name: 'pa', type: 'parallel-section', input: { sections: 'a b' } });
    makeObject(env, { name: 'q', type: 'sequential-section', input: { sections: 'pa pa' } });
    expect(sec(env, 'q').notes).toHaveLength(12);
  });
});

describe('generated sections', () => {
  it('N variants in sequence with gaps from the offset; the original is unchanged', () => {
    const env = new Environment();
    makeObject(env, ds('r', '5', '1', '(random-value 40 80)'), 3);
    const before = JSON.stringify(sec(env, 'r'));
    makeObject(env, { name: 'g', type: 'generate-sequential', input: { number: '3', offset: '1', sections: 'r', remake: '' } }, 9);
    const g = sec(env, 'g');
    expect(g.notes).toHaveLength(15);
    expect(g.notes.map((n) => n.start)).toEqual([0, 100, 200, 300, 400, 1500, 1600, 1700, 1800, 1900, 3000, 3100, 3200, 3300, 3400]);
    expect(JSON.stringify(sec(env, 'r'))).toBe(before);
    // Variants differ from each other.
    const p = g.notes.map((n) => n.pitch);
    expect(p.slice(0, 5)).not.toEqual(p.slice(5, 10));
  });

  it('parallel variants start at the offsets; the first at 0', () => {
    const env = base();
    makeObject(env, { name: 'gp', type: 'generate-parallel', input: { number: '3', offset: "'(1 2)", sections: 'a', remake: '' } });
    const starts = [...new Set(sec(env, 'gp').notes.filter((n) => n.start % 1000 === 0).map((n) => n.start))];
    expect(starts).toEqual([0, 1000, 2000]);
  });

  it('remakes the named objects before each variant', () => {
    const env = new Environment();
    run(env, "(fill-template generate-stockpile st 4 (random-value 40 80))");
    run(env, "(fill-template data-section d 100 4 1 st mf 1)");
    run(env, "(fill-template generate-sequential-section gs 3 0 d st nil nil nil)");
    const p = sec(env, 'gs').notes.map((n) => n.pitch);
    const parts = [p.slice(0, 4), p.slice(4, 8), p.slice(8)].map(String);
    expect(new Set(parts).size).toBe(3);
    // The stockpile was remade (destructively), so d is now out of date.
    expect(env.records.get('d')!.stale).toBe(true);
  });

  it('chooses among sections with a generator', () => {
    const env = base();
    run(env, "(fill-template generate-sequential-section gc 6 0 (random-choice '(a b)) nil nil nil nil)");
    expect(sec(env, 'gc').count).toBeGreaterThan(6);
  });
});

describe('controllers', () => {
  it('give successive values across makes', () => {
    const env = new Environment();
    run(env, "(fill-template make-controller counts '(2 3 4))");
    const counts: number[] = [];
    for (let i = 0; i < 4; i++) { run(env, '(fill-template data-section d 100 counts 1 60 mf 1)'); counts.push(sec(env, 'd').count); }
    expect(counts).toEqual([2, 3, 4, 2]);
    const hist = (env.records.get('counts')!.output as { history: unknown[] }).history;
    expect(hist).toHaveLength(4);
  });

  it('a plain list in Number gives its first value every time (for contrast)', () => {
    const env = new Environment();
    for (let i = 0; i < 2; i++) run(env, "(fill-template data-section d 100 '(2 3 4) 1 60 mf 1)");
    expect(sec(env, 'd').count).toBe(2);
  });

  it('sync gives the same values as the controller it follows', () => {
    const env = new Environment();
    run(env, "(fill-template make-controller rhythm (random-choice '(1 2 3 10)))");
    run(env, '(fill-template make-controller r1 (sync rhythm))');
    run(env, '(fill-template make-controller r2 (sync rhythm))');
    const a = String(run(env, '(produce 10 r1)') && evalAll('(produce 10 r1)', new Ctx(env, 1)));
    void a;
    const env2 = new Environment();
    run(env2, "(fill-template make-controller rhythm (random-choice '(1 2 3 10)))");
    run(env2, '(fill-template make-controller r1 (sync rhythm))');
    run(env2, '(fill-template make-controller r2 (sync rhythm))');
    const x = evalAll('(produce 8 r1)', new Ctx(env2, 1));
    const y = evalAll('(produce 8 r2)', new Ctx(env2, 2));
    expect(JSON.stringify(x)).toBe(JSON.stringify(y));
  });

  it('take-one and get-most-recent', () => {
    const env = new Environment();
    run(env, "(define lower (make-controller '(40 50 40 60)))");
    const v = [run(env, '(take-one lower)'), run(env, '(take-one lower)'), run(env, '(get-most-recent lower)')];
    expect(v.map((x) => (x as { v: number }).v)).toEqual([40, 50, 50]);
  });

  it('survive saving and loading a project (starting again)', () => {
    const env = new Environment();
    run(env, "(fill-template make-controller c '(5 6))");
    run(env, '(fill-template data-section d 100 c 1 60 mf 1)');
    const env2 = new Environment();
    loadProject(env2, parseProject(serializeProject(env, 'p', 'test')), 'replace');
    republishAll(env2);
    run(env2, '(fill-template data-section dd 100 c 1 60 mf 1)');
    expect(sec(env2, 'dd').count).toBe(5);
  });
});

describe('schemes and variants', () => {
  it('a scheme makes specified objects in order (top-down)', () => {
    const env = new Environment();
    specifyObject(env, ds('top', '3', '1', 'pile'));
    specifyObject(env, { name: 'pile', type: 'stockpile', mode: 'specify', input: { values: '60 62 64' } });
    makeObject(env, { name: 'sch', type: 'scheme', input: { objects: 'pile top' } });
    expect(applyScheme(env, 'sch', 1)).toEqual(['pile', 'top']);
    expect(sec(env, 'top').notes.map((n) => n.pitch)).toEqual([60, 62, 64]);
  });

  it('apply-object runs a scheme from code', () => {
    const env = base();
    run(env, '(fill-template make-scheme s a b)');
    expect(String((run(env, '(apply-object s)') as { items: unknown[] }).items.length)).toBe('2');
  });

  it('variantOutput uses the input with a new seed and stores nothing', () => {
    const env = new Environment();
    makeObject(env, ds('v', '8', '1', '(random-value 0 127)'), 1);
    const orig = JSON.stringify(sec(env, 'v'));
    const v = variantOutput(env, env.records.get('v')!, 99) as SectionOutput;
    expect(JSON.stringify(v)).not.toBe(orig);
    expect(JSON.stringify(sec(env, 'v'))).toBe(orig);
  });

  it('make-many-variants makes named variants, remaking others first', () => {
    const env = new Environment();
    run(env, '(fill-template generate-stockpile stock1 20 (random-value 40 80))');
    run(env, '(fill-template data-section ds1 100 20 1 stock1 f 1)');
    run(env, "(make-many-variants '(ds1b ds1c) ds1 stock1)");
    expect(env.records.has('ds1b') && env.records.has('ds1c')).toBe(true);
    expect(String(sec(env, 'ds1b').notes.map((n) => n.pitch))).not.toBe(String(sec(env, 'ds1c').notes.map((n) => n.pitch)));
  });
});
