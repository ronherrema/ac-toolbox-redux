// Project files: a named group of objects (inputs and made values) and the
// preferences they were made with, saved as JSON.

import type { Environment } from './context.js';
import { NAME_RE, OBJECT_FIELDS, republishAll, type ObjectRecord, type ObjectType } from './objects.js';
import type { Prefs } from './symbols.js';

export const PROJECT_FORMAT = 'data-sections-project';
export const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = '.dsproj.json';

export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  /** app version that wrote the file */
  app: string;
  name: string;
  savedAt: string;
  prefs: Prefs;
  records: ObjectRecord[];
}

const TYPES: ObjectType[] = Object.keys(OBJECT_FIELDS) as ObjectType[];

export class ProjectError extends Error {}

/** The project as a file. Pass `only` to save a subset of objects. */
export function serializeProject(env: Environment, name: string, app: string, only?: string[]): string {
  const keep = only ? new Set(only.map((n) => n.toLowerCase())) : undefined;
  const records = [...env.records.values()].filter((r) => !keep || keep.has(r.name.toLowerCase()));
  const file: ProjectFile = {
    format: PROJECT_FORMAT, version: PROJECT_VERSION, app, name,
    savedAt: new Date().toISOString(), prefs: env.prefs, records,
  };
  return JSON.stringify(file, null, 1);
}

/** Parse and check a project file. Throws ProjectError with a readable message. */
export function parseProject(text: string): ProjectFile {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ProjectError('This is not a project file (it is not valid JSON).'); }
  const f = data as Partial<ProjectFile>;
  if (!f || f.format !== PROJECT_FORMAT) throw new ProjectError('This is not a Data Sections project file.');
  if (typeof f.version !== 'number' || f.version > PROJECT_VERSION) {
    throw new ProjectError(`This project was saved by a newer version (file format ${f.version}); update the app to open it.`);
  }
  if (!Array.isArray(f.records)) throw new ProjectError('The project file has no objects list.');
  const seen = new Set<string>();
  f.records.forEach((r, i) => {
    const where = `object ${i + 1}${r && typeof r.name === 'string' ? ` (${r.name})` : ''}`;
    if (!r || typeof r.name !== 'string' || !NAME_RE.test(r.name)) throw new ProjectError(`The project file is damaged: ${where} has no valid name.`);
    if (!TYPES.includes(r.type)) throw new ProjectError(`${where} has a type this version cannot open (${String(r.type)}).`);
    if (!r.input || typeof r.input !== 'object' || Object.values(r.input).some((v) => typeof v !== 'string')) {
      throw new ProjectError(`The project file is damaged: ${where} has no readable fields.`);
    }
    const k = r.name.toLowerCase();
    if (seen.has(k)) throw new ProjectError(`The project file contains ${r.name} twice.`);
    seen.add(k);
  });
  return {
    format: PROJECT_FORMAT, version: f.version, app: String(f.app ?? ''), name: String(f.name ?? 'untitled'),
    savedAt: String(f.savedAt ?? ''), prefs: f.prefs ?? { middleC: 4 }, records: f.records,
  };
}

export interface LoadResult { added: string[]; replaced: string[] }

/**
 * Open a project: 'replace' clears the environment first and takes the file's
 * preferences; 'merge' adds the file's objects, replacing any with the same name.
 */
export function loadProject(env: Environment, file: ProjectFile, mode: 'replace' | 'merge'): LoadResult {
  if (mode === 'replace') {
    env.records.clear();
    env.globals.clear();
    env.prefs = { ...env.prefs, ...file.prefs };
  }
  const added: string[] = [], replaced: string[] = [];
  for (const r of file.records) {
    const k = r.name.toLowerCase();
    (env.records.has(k) ? replaced : added).push(r.name);
    env.records.set(k, structuredClone(r));
  }
  republishAll(env);
  return { added, replaced };
}

/** Names in the file that already exist in the environment. */
export function conflicts(env: Environment, file: ProjectFile): string[] {
  return file.records.filter((r) => env.records.has(r.name.toLowerCase())).map((r) => r.name);
}
