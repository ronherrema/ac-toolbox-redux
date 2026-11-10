// Web MIDI output ports. Needs Chrome, Edge or Firefox, on https or localhost.

import type { MidiOut } from './player.js';

export interface PortInfo { id: string; name: string; manufacturer?: string }

type Input = { id: string; name?: string; manufacturer?: string; onmidimessage: ((e: { data: Uint8Array }) => void) | null };
type Access = {
  inputs: Map<string, Input>;
  outputs: Map<string, { id: string; name?: string; manufacturer?: string; send(d: number[], t?: number): void; clear?(): void }>;
  onstatechange: ((e: unknown) => void) | null;
};

let access: Access | undefined;

export const midiSupported = () => typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;

export async function requestAccess(): Promise<void> {
  if (access) return;
  if (!midiSupported()) throw new Error('This browser has no Web MIDI. Use Chrome, Edge or Firefox.');
  access = (await (navigator as unknown as { requestMIDIAccess(o?: object): Promise<Access> }).requestMIDIAccess({ sysex: false }));
}

export function listOutputs(): PortInfo[] {
  if (!access) return [];
  return [...access.outputs.values()].map((o) => ({ id: o.id, name: o.name ?? o.id, manufacturer: o.manufacturer }));
}

export function onPortsChanged(fn: () => void) {
  if (access) access.onstatechange = () => fn();
}

export function getOutput(id: string): MidiOut | undefined {
  const o = access?.outputs.get(id);
  if (!o) return undefined;
  return {
    send: (data, t) => o.send(data, t),
    clear: o.clear ? () => o.clear!() : undefined,
  };
}

const PORT_KEY = 'data-sections.midi-port';
export const savedPort = (): string | null => { try { return localStorage.getItem(PORT_KEY); } catch { return null; } };
export const savePort = (id: string) => { try { localStorage.setItem(PORT_KEY, id); } catch { /* private mode */ } };

// ---------- input (external-value) ----------

export function listInputs(): PortInfo[] {
  if (!access) return [];
  return [...access.inputs.values()].map((i) => ({ id: i.id, name: i.name ?? i.id, manufacturer: i.manufacturer }));
}

let listening: Input | undefined;

/** Receive controller messages from one input (or none): fn(channel 1-16, controller, value). */
export function listenControllers(id: string | undefined, fn: (ch: number, cc: number, value: number) => void) {
  if (listening) listening.onmidimessage = null;
  listening = id ? access?.inputs.get(id) : undefined;
  if (!listening) return;
  listening.onmidimessage = (e) => {
    const [st, a, b] = e.data;
    if ((st & 0xf0) === 0xb0) fn((st & 0x0f) + 1, a, b);
  };
}
