import { describe, expect, it } from 'vitest';
import { Ctx, Environment, evalText, makeObject, print, type ObjectRecord } from '../src/engine/index.js';
import { conflicts, loadProject, parseProject, ProjectError, serializeProject } from '../src/engine/project.js';

const ds = (name: string, pitch = '(rv 60 72)'): ObjectRecord => ({
  name, type: 'data-section', input: { clock: '100', number: '8', rhythm: '1', pitch, velocity: 'mf', channel: '1', delay: '' },
});

function sample(): Environment {
  const env = new Environment();
  makeObject(env, { name: 'st', type: 'stockpile', mode: 'specify', input: { values: 'c4 e4 g4' } }, 1);
  makeObject(env, ds('a', '(rc st)'), 2);
  makeObject(env, ds('b'), 3);
  env.prefs.middleC = 3;
  return env;
}

describe('project files', () => {
  it('round-trip objects, made values, seeds and preferences', () => {
    const env = sample();
    const file = parseProject(serializeProject(env, 'My piece', '0.2.6'));
    expect(file.name).toBe('My piece');
    const env2 = new Environment();
    const r = loadProject(env2, file, 'replace');
    expect(r.added.sort()).toEqual(['a', 'b', 'st']);
    expect(env2.prefs.middleC).toBe(3);
    expect(env2.records.get('a')).toEqual(env.records.get('a'));
    // published again, so expressions can use the objects by name
    expect(print(evalText('st', new Ctx(env2)))).toBe('#<stockpile st>');
  });

  it('can save a subset', () => {
    const file = parseProject(serializeProject(sample(), 'part', '0.2.6', ['A', 'st']));
    expect(file.records.map((r) => r.name).sort()).toEqual(['a', 'st']);
  });

  it('merge adds objects and reports which were replaced', () => {
    const env = sample();
    const other = new Environment();
    makeObject(other, ds('b', '60'), 9);
    makeObject(other, ds('c'), 10);
    const file = parseProject(serializeProject(other, 'other', '0.2.6'));
    expect(conflicts(env, file)).toEqual(['b']);
    const r = loadProject(env, file, 'merge');
    expect(r).toEqual({ added: ['c'], replaced: ['b'] });
    expect(env.records.size).toBe(4);
    expect(env.prefs.middleC).toBe(3); // merge keeps the current preferences
  });

  it('replace clears what was there', () => {
    const env = sample();
    const file = parseProject(serializeProject(new Environment(), 'empty', '0.2.6'));
    loadProject(env, file, 'replace');
    expect(env.records.size).toBe(0);
    expect([...env.objects.keys()].sort()).toEqual(['expo-shape', 'line-shape', 'sine-shape', 'wilhelmus']);
  });

  it.each([
    ['not json', /not valid JSON/],
    ['{"format":"something-else"}', /not an AC Toolbox Redux project/],
    ['{"format":"data-sections-project","version":99,"records":[]}', /newer version/],
    ['{"format":"data-sections-project","version":1,"records":[{"name":"x y","type":"stockpile","input":{}}]}', /no valid name/],
    ['{"format":"data-sections-project","version":1,"records":[{"name":"x","type":"note-structure","input":{}}]}', /cannot open/],
    ['{"format":"data-sections-project","version":1,"records":[{"name":"x","type":"stockpile","input":{"values":"1"}},{"name":"X","type":"stockpile","input":{"values":"2"}}]}', /twice/],
  ])('rejects %s', (text, msg) => {
    expect(() => parseProject(text)).toThrow(ProjectError);
    expect(() => parseProject(text)).toThrow(msg);
  });
});
