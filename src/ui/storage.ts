// Phase 2 autosave: the environment in localStorage. Phase 4 replaces this with
// IndexedDB plus environment files.

import { Environment, republishAll, type ObjectRecord } from '../engine/index.js';
import type { Prefs } from '../engine/symbols.js';

const KEY = 'data-sections.env.v1';

interface Saved { version: 1; prefs: Prefs; records: ObjectRecord[]; selected?: string }

export function saveEnv(env: Environment, selected?: string) {
  const data: Saved = { version: 1, prefs: env.prefs, records: [...env.records.values()], selected };
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ }
}

export function loadEnv(): { env: Environment; selected?: string } | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    const data = JSON.parse(raw) as Saved;
    if (data.version !== 1) return undefined;
    const env = new Environment();
    env.prefs = { ...env.prefs, ...data.prefs };
    for (const r of data.records) env.records.set(r.name.toLowerCase(), r);
    republishAll(env);
    return { env, selected: data.selected };
  } catch {
    return undefined;
  }
}
