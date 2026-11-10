// Combining made sections in time: in sequence, in parallel, or at given start times.

import type { Ctrl, Note, SectionOutput } from './types.js';

export interface Placed { section: SectionOutput; at: number }

/** All notes of the placed sections, moved to their start times (ms) and sorted. */
export function combine(placed: Placed[]): SectionOutput {
  const notes: Note[] = [];
  const ctrl: Ctrl[] = [];
  let duration = 0, count = 0;
  for (const { section, at } of placed) {
    for (const n of section.notes) notes.push({ ...n, start: n.start + at });
    for (const c of section.ctrl ?? []) ctrl.push({ ...c, start: c.start + at });
    duration = Math.max(duration, at + section.duration);
    count += section.count;
  }
  notes.sort((a, b) => a.start - b.start || a.ch - b.ch);
  ctrl.sort((a, b) => a.start - b.start);
  return { notes, duration, count, clock: placed.find((p) => p.section.clock)?.section.clock, ...(ctrl.length ? { ctrl } : {}) };
}

/** One after another; GAPS[i] (ms) is the silence after item i. */
export function inSequence(items: { section: SectionOutput; gapAfter: number }[]): SectionOutput {
  let t = 0;
  const placed: Placed[] = [];
  items.forEach((it, i) => {
    placed.push({ section: it.section, at: t });
    t += it.section.duration + (i < items.length - 1 ? it.gapAfter : 0);
  });
  const out = combine(placed);
  out.duration = Math.max(out.duration, t);
  return out;
}
