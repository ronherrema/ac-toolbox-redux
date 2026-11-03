import { describe, expect, it } from 'vitest';
import {
  AcError, Ctx, Environment, makeDataSection, makeObject, noteNameOf, type DataSectionInput, type ObjectRecord,
} from './sectionHelpers.js';

const base: DataSectionInput = { clock: '100', number: '60', rhythm: '1', pitch: '(walk c2 1)', velocity: 'mf', channel: '1' };
const make = (over: Partial<DataSectionInput>, seed = 1, env = new Environment()) =>
  makeDataSection({ ...base, ...over }, new Ctx(env, seed));

function fieldError(over: Partial<DataSectionInput>): { field?: string; message: string } {
  try { make(over); } catch (e) {
    expect(e).toBeInstanceOf(AcError);
    return { field: (e as AcError).field, message: (e as AcError).message };
  }
  throw new Error('expected an error');
}

describe('data section: tutorial examples', () => {
  it('section1 (p. 24): 60 notes walking up from c2, 100 ms each', () => {
    const s = make({});
    expect(s.notes).toHaveLength(60);
    expect(s.notes[0]).toEqual({ start: 0, dur: 100, pitch: 36, vel: 64, ch: 1 });
    expect(s.notes[59]).toEqual({ start: 5900, dur: 100, pitch: 95, vel: 64, ch: 1 });
    expect(s.duration).toBe(6000);
  });

  it('rests discard their pitch; 50 events give 33 notes (p. 51)', () => {
    const s = make({ clock: '150', number: '50', rhythm: "'(1 -1 1)", pitch: "'(c4 d4 e4 f4)" });
    expect(s.notes).toHaveLength(33);
    expect(s.count).toBe(50);
    // c4 rest e4 f4 rest d4 e4 rest c4 d4 rest f4 c4 rest
    const names = s.notes.slice(0, 9).map((n) => noteNameOf(n.pitch as number));
    expect(names).toEqual(['c4', 'e4', 'f4', 'd4', 'e4', 'c4', 'd4', 'f4', 'c4']);
    expect(s.notes[1].start).toBe(300);
    expect(s.duration).toBe(50 * 150);
  });

  it('a list of lists in pitch makes chords (p. 53)', () => {
    const s = make({ number: '3', rhythm: '1', pitch: "'((c4 e4 g4) (c4 d4 e4 f4) (d4 g4 b4))" });
    expect(s.notes.map((n) => n.pitch)).toEqual([[60, 64, 67], [60, 62, 64, 65], [62, 67, 71]]);
  });

  it('channel lists cycle per note (p. 29)', () => {
    const s = make({ number: '5', channel: "'(1 2 3)" });
    expect(s.notes.map((n) => n.ch)).toEqual([1, 2, 3, 1, 2]);
  });

  it('until-time fills the time and lets the last note finish (p. 29)', () => {
    for (let seed = 1; seed < 20; seed++) {
      const s = make({ number: '(until-time 10)', rhythm: '(random-value 1.0 2)' }, seed);
      const last = s.notes[s.notes.length - 1];
      expect(last.start).toBeLessThan(10000);
      expect(last.start + last.dur).toBeGreaterThanOrEqual(10000);
      expect(s.count).toBe(s.notes.length);
    }
  });

  it('from-number gives the event count to other fields, also with until-time (p. 40)', () => {
    const s = make({ number: '12', pitch: '(otf (from 1 (from-number)) + 59)' });
    expect(s.notes.map((n) => n.pitch)).toEqual([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71]);
    const u = make({ number: '(ut 2)', rhythm: '1', pitch: '(produce (from-number) (always 60))' });
    expect(u.count).toBe(20);
    expect(u.notes).toHaveLength(20);
  });

  it('clock accepts bpm and mm (p. 24)', () => {
    expect(make({ clock: '(bpm 120)', number: '2' }).notes[1].start).toBe(500);
  });

  it('floats in pitch are kept as microtones (p. 29)', () => {
    const s = make({ number: '40', pitch: '(random-value 60.0 65 :round 0.5)' });
    expect(s.notes.some((n) => !Number.isInteger(n.pitch as number))).toBe(true);
    for (const n of s.notes) expect(((n.pitch as number) * 2) % 1).toBe(0);
  });

  it('delay shifts the start in seconds', () => {
    expect(make({ number: '1', delay: '2' }).notes[0].start).toBe(2000);
  });
});

describe('data section: seeds and determinism', () => {
  it('the same seed gives the same section', () => {
    const over = { rhythm: '(walk 1 (random-value -0.5 0.5) 0.1 5)', pitch: '(walk c4 (random-value -5 5) c2 c6)', velocity: '(walk mf (random-value -5 5) pp ff)' };
    expect(make(over, 99)).toEqual(make(over, 99));
    expect(make(over, 99)).not.toEqual(make(over, 100));
  });
});

describe('data section: errors name their field', () => {
  it.each([
    [{ clock: '0' }, 'clock', 'positive'],
    [{ rhythm: "'(1 0)" }, 'rhythm', 'rhythm 0 at event 2'],
    [{ pitch: '200' }, 'pitch', 'pitch 200 at event 1 is outside 0-127'],
    [{ velocity: '(rv 1 200)' }, 'velocity', 'outside 0-127'],
    [{ channel: '17' }, 'channel', 'outside 1-16'],
    [{ pitch: '(walk c2' }, 'pitch', 'never closed'],
    [{ velocity: '' }, 'velocity', 'velocity is empty'],
    [{ rhythm: '(rv 1 2 3 4)' }, 'rhythm', 'too many arguments'],
  ])('%o -> %s', (over, field, msg) => {
    const e = fieldError(over as Partial<DataSectionInput>);
    expect(e.field).toBe(field);
    expect(e.message).toContain(msg);
  });
});

describe('objects', () => {
  const ds = (name: string, over: Partial<DataSectionInput> = {}): ObjectRecord =>
    ({ name, type: 'data-section', input: { ...base, ...over } as unknown as Record<string, string> });

  it('stockpiles: specify, generate, construct, and use in a section (p. 32)', () => {
    const env = new Environment();
    makeObject(env, { name: 'c-major', type: 'stockpile', mode: 'specify', input: { values: 'c3 d3 e3 f3 g3 a3 b3 c4' } });
    makeObject(env, { name: 'pitch1', type: 'stockpile', mode: 'generate', input: { number: '12', generator: '(series-value c4 b4)' } }, 5);
    makeObject(env, { name: 'mb', type: 'stockpile', mode: 'construct', input: { expression: '(multiple-bandwidths 1 10 20 25)' } });
    const p1 = env.records.get('pitch1')!.output as { values: { v: number }[] };
    expect(new Set(p1.values.map((x) => x.v)).size).toBe(12);
    const s = makeObject(env, ds('section1', { number: '15', pitch: 'c-major' })).record.output as { notes: { pitch: number }[] };
    expect(s.notes.map((n) => n.pitch).slice(0, 9)).toEqual([48, 50, 52, 53, 55, 57, 59, 60, 48]);
    const s2 = makeObject(env, ds('section2', { number: '50', pitch: '(random-choice c-major)' })).record.output as { notes: { pitch: number }[] };
    for (const n of s2.notes) expect([48, 50, 52, 53, 55, 57, 59, 60]).toContain(n.pitch);
  });

  it('remaking a stockpile marks the sections that use it stale', () => {
    const env = new Environment();
    makeObject(env, { name: 'st', type: 'stockpile', mode: 'specify', input: { values: '60 62' } });
    makeObject(env, ds('a', { number: '2', pitch: 'st' }));
    makeObject(env, ds('b', { number: '2' }));
    const r = makeObject(env, { name: 'st', type: 'stockpile', mode: 'specify', input: { values: '64 65' } });
    expect(r.staled).toEqual(['a']);
    expect(env.records.get('a')!.stale).toBe(true);
    expect(env.records.get('b')!.stale).toBe(false);
  });

  it('an object must be made before use', () => {
    const env = new Environment();
    expect(() => makeObject(env, ds('x', { pitch: 'nothing-here' }))).toThrow(/Unknown name nothing-here/);
  });

  it('rejects names that are pitches or contain spaces', () => {
    const env = new Environment();
    expect(() => makeObject(env, ds('c4'))).toThrow(/pitch name/);
    expect(() => makeObject(env, ds('my section'))).toThrow(/one word/);
  });
});
