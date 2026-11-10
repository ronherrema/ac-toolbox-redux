// Autosave of the open project in localStorage, so a reload continues where you
// left off. Project files (Save / Open) are the copies to keep.

import { Environment, republishAll, type ObjectRecord } from '../engine/index.js';
import type { Prefs } from '../engine/symbols.js';

export const AUTOSAVE_KEY = 'data-sections.env.v1';
const KEY = AUTOSAVE_KEY;

interface Saved { version: 1; prefs: Prefs; records: ObjectRecord[]; files?: { name: string; encoding: 'text' | 'base64'; data: string }[]; selected?: string; project?: { name: string; dirty: boolean } }

export interface ProjectState { name: string; dirty: boolean }

export function saveEnv(env: Environment, selected?: string, project?: ProjectState) {
  const data: Saved = { version: 1, prefs: env.prefs, records: [...env.records.values()], files: [...env.files.values()], selected, project };
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ }
}

export function loadEnv(): { env: Environment; selected?: string; project?: ProjectState } | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    const data = JSON.parse(raw) as Saved;
    if (data.version !== 1) return undefined;
    const env = new Environment();
    env.prefs = { ...env.prefs, ...data.prefs };
    for (const f of data.files ?? []) env.files.set(f.name.toLowerCase(), f);
    for (const r of data.records) env.records.set(r.name.toLowerCase(), r);
    republishAll(env);
    return { env, selected: data.selected, project: data.project };
  } catch {
    return undefined;
  }
}
