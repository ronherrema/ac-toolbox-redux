import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AcError, Ctx, Environment, editSection, evalAll, importMidi, formatError, makeObject, print, removeObject, Rng, specifyObject, applyScheme,
  isSectionType, isSectionRecord, lookupFn, signature, type ControllerOutput, type ObjectMode, type ObjectRecord, type ObjectType,
  type SchemeOutput, type SectionOutput, type Value, isStreamType, streamRunner, noteName, NeedFile,
} from '../engine/index.js';
import { REPEAT_GAP_MS, toEvents } from '../engine/midi/events.js';
import { writeMidi } from '../engine/midi/write.js';
import { allNotesOff, Player, type MidiOut } from '../io/player.js';
import { StreamPlayer } from '../io/streamplayer.js';
import { LivePanel } from './components/LivePanel.js';
import { Splitter } from './components/Splitter.js';
import { openBinaryFile, pickProjectFile, withFileName } from './files.js';
import { wavBytes, type SoundOutput } from '../engine/lib/rules.js';
import { instrumentLabel, instrumentNames, SOUNDFONT_ID, SOUNDFONT_NAME, soundfontOut } from '../io/soundfont.js';
import { getOutput, listOutputs, midiSupported, onPortsChanged, requestAccess, savedPort, savePort, type PortInfo } from '../io/webmidi.js';
import { ExprField } from './components/ExprField.js';
import { PianoRoll } from './components/PianoRoll.js';
import { exampleEnv } from './examples.js';
import { AUTOSAVE_KEY, loadEnv, saveEnv, type ProjectState } from './storage.js';
import { ProjectBar } from './components/ProjectBar.js';
import { LineCanvas, parseNumbers } from './components/LineCanvas.js';
import { HelpPanel, loadHelp, userHelpEntries } from './components/HelpPanel.js';
import { applyEditorFont, EditorFontDialog, ObjectOrderDialog, savedEditorFont } from './components/Dialogs.js';
import { helpFile, type HelpFileOptions } from './helpfile.js';
import { EventTable } from './components/EventTable.js';

type Draft = ObjectRecord;
const ROLL_KEY = 'data-sections.piano-roll';
const LAYOUT_KEY = 'data-sections.layout';
const HISTORY_KEY = 'data-sections.repl-history';
const HISTORY_MAX = 200;
const DEFAULT_LAYOUT = { objects: 220, side: 420, sideHidden: false, roll: 0 };
type Layout = typeof DEFAULT_LAYOUT;
const loadLayout = (): Layout => { try { return { ...DEFAULT_LAYOUT, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') }; } catch { return { ...DEFAULT_LAYOUT }; } };
/** The editor keeps at least this much room between the two side panels. */
const EDITOR_MIN = 360;
/** The layout's fixed minimum width (styles.css): narrower windows scroll instead. */
const APP_MIN_W = 1300;
const APP_MIN_H = 640;
/** The upper panels keep at least this much height above the piano roll. */
const UPPER_MIN = 200;
/** The piano roll panel's default height: 38% of the window, at least 240 px. 0 in the layout means the default. */
const defaultRollH = (h: number) => Math.max(240, Math.round(0.38 * h));
type FieldErr = { field?: string; message: string } | null;

const DS_FIELDS: { key: string; label: string; multiline: boolean; hint: string }[] = [
  { key: 'clock', label: 'Clock', multiline: false, hint: 'ms per beat, e.g. 100 or (bpm 120)' },
  { key: 'number', label: 'Number', multiline: false, hint: 'events, e.g. 60 or (until-time 10)' },
  { key: 'rhythm', label: 'Rhythm', multiline: true, hint: 'multiples of the clock; negative = rest' },
  { key: 'pitch', label: 'Pitch', multiline: true, hint: "MIDI numbers or c4, d#4, ef4; a list = chord" },
  { key: 'velocity', label: 'Velocity', multiline: true, hint: '0-127 or ppp ... fff' },
  { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  { key: 'delay', label: 'Delay', multiline: false, hint: 'seconds before the first note (optional)' },
];

type Field = { key: string; label: string; multiline: boolean; hint: string; kind?: 'select' | 'check' | 'readonly'; options?: string[] };
const STOCK_FIELDS: Record<'specify' | 'generate' | 'construct', Field[]> = {
  specify: [{ key: 'values', label: 'Values', multiline: true, hint: 'values separated by spaces: c3 d3 64 (60 64 67)' }],
  generate: [
    { key: 'number', label: 'Number', multiline: false, hint: 'how many values' },
    { key: 'generator', label: 'Generator', multiline: true, hint: 'e.g. (series-value c4 b4)' },
  ],
  construct: [{ key: 'expression', label: 'Expression', multiline: true, hint: 'a tool returning a list, e.g. (multiple-bandwidths 1 10 20 25)' }],
};

const SHAPE_FIELDS: Record<'draw' | 'specify' | 'generate', Field[]> = {
  draw: [],
  specify: [{ key: 'values', label: 'Values', multiline: true, hint: 'points of the line, e.g. 0 100 50 (stretched to any length)' }],
  generate: [
    { key: 'number', label: 'Number', multiline: false, hint: 'how many points' },
    { key: 'generator', label: 'Generator', multiline: true, hint: 'e.g. (walk 50 (rv -5 5))' },
  ],
};

const MASK_FIELDS: Record<'draw' | 'specify' | 'generate', Field[]> = {
  draw: [],
  specify: [
    { key: 'top', label: 'Top', multiline: true, hint: 'points of the upper line, e.g. 50 100 50' },
    { key: 'bottom', label: 'Bottom', multiline: true, hint: 'points of the lower line, e.g. 40 0 20' },
  ],
  generate: [
    { key: 'number', label: 'Number', multiline: false, hint: 'how many points' },
    { key: 'top', label: 'Top', multiline: true, hint: 'generator for the upper line' },
    { key: 'bottom', label: 'Bottom', multiline: true, hint: 'generator for the lower line' },
  ],
};

const MODES: Partial<Record<ObjectType, { value: ObjectMode; label: string }[]>> = {
  stockpile: [{ value: 'specify', label: 'Specify' }, { value: 'generate', label: 'Generate' }, { value: 'construct', label: 'Construct' }],
  shape: [{ value: 'draw', label: 'Draw' }, { value: 'specify', label: 'Specify' }, { value: 'generate', label: 'Generate' }],
  mask: [{ value: 'draw', label: 'Draw' }, { value: 'specify', label: 'Specify' }, { value: 'generate', label: 'Generate' }],
};

const GEN_FIELDS = (parallel: boolean): Field[] => [
  { key: 'number', label: 'Number', multiline: false, hint: 'how many variants' },
  { key: 'offset', label: 'Offset', multiline: false, hint: parallel ? 'seconds from the start for each variant after the first, e.g. 0 or (rv 0.0 5)' : 'seconds between variants, e.g. 0 or (rv 1.0 3)' },
  { key: 'sections', label: 'Sections', multiline: true, hint: "the section to vary, or a chooser: ds1 or (random-choice '(ds1 ds2))" },
  { key: 'remake', label: 'Remake', multiline: false, hint: 'optional: objects or schemes to remake before each variant, e.g. st' },
];

/** Fields of the object types that have a single form. */
const SINGLE_FIELDS: Partial<Record<ObjectType, Field[]>> = {
  'sequential-section': [{ key: 'sections', label: 'Sections', multiline: true, hint: 'sections in order; a number is a gap in seconds: s1 s2 2 s1' }],
  'parallel-section': [{ key: 'sections', label: 'Sections', multiline: true, hint: 'sections heard together; a number delays the next one (seconds): s1 2 s2' }],
  'timed-section': [{ key: 'sections', label: 'Sections', multiline: true, hint: 'start time in seconds, then a section: 0 s1 4.5 s2' }],
  'generate-sequential': GEN_FIELDS(false),
  'generate-parallel': GEN_FIELDS(true),
  controller: [{ key: 'values', label: 'Values', multiline: true, hint: "a list, generator or stockpile: '(10 20 30) or (series-value 1 5)" }],
  scheme: [{ key: 'objects', label: 'Objects', multiline: true, hint: 'names of objects to make, in this order: st ds1 seq1' }],
  transform: [
    { key: 'source', label: 'Source', multiline: false, hint: 'the section or stockpile to transform, e.g. ds1' },
    { key: 'pitch', label: 'Pitch', multiline: true, hint: '(transpose 12), (invert), (with-probability .3 (transpose 24))' },
    { key: 'tempo', label: 'Tempo', multiline: true, hint: 'times and durations: (stretch 2) = half speed, (quantize 50)' },
    { key: 'attacks', label: 'Attacks', multiline: true, hint: 'times between notes only: (shove \'(3 6) 200)' },
    { key: 'duration', label: 'Duration', multiline: true, hint: 'note lengths in ms: (stretch 0.5), (fill-gaps ds1)' },
    { key: 'velocity', label: 'Velocity', multiline: true, hint: '(random-deviation 20 :round t), (replace-all mf)' },
    { key: 'channel', label: 'Channel', multiline: true, hint: '(replace-all 2)' },
    { key: 'whatever', label: 'Whatever', multiline: true, hint: "(transform-if 'velocity (anything > 80) 'pitch (transpose -12)), (insert-rest ...)" },
  ],
  filter: [
    { key: 'source', label: 'Source', multiline: false, hint: 'the section or stockpile to filter, e.g. ds1' },
    { key: 'filter', label: 'Filter', multiline: true, hint: '(low-pass 60), (band-pass 60 72), (shotgun 30), (other (select-channel 2))' },
    { key: 'parameter', label: 'Parameter', multiline: false, hint: '', kind: 'select', options: ['pitch', 'velocity', 'channel', 'duration', 'rhythm', 'whatever'] },
    { key: 'gaps', label: 'Leave gaps', multiline: false, hint: 'keep the times of the remaining notes (otherwise later notes move earlier)', kind: 'check' },
  ],
  derived: [{ key: 'expression', label: 'Expression', multiline: true, hint: '(slice ds1 0 50), (backwards ds1), (join ds1 ds2), (transform-stockpile st (invert))' }],
  'density-section': [
    { key: 'time', label: 'Time', multiline: false, hint: 'seconds to fill, e.g. 20' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many notes' },
    { key: 'attack', label: 'Attack', multiline: true, hint: 'start points in percent of the time (0-100): (random-value 0.0 100) or (attacks (exponential-value 0.0 0.1 100))' },
    { key: 'duration', label: 'Duration', multiline: true, hint: 'note lengths in milliseconds, e.g. 100 or (rv 100 400)' },
    { key: 'pitch', label: 'Pitch', multiline: true, hint: 'e.g. (random-value c3 c5)' },
    { key: 'velocity', label: 'Velocity', multiline: true, hint: 'e.g. mf or (rv 40 80)' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'density-curve-section': [
    { key: 'time', label: 'Time', multiline: false, hint: 'seconds to fill, e.g. 20' },
    { key: 'shape', label: 'Shape', multiline: false, hint: 'the density over time: a shape or mask, e.g. expo-shape' },
    { key: 'minimum', label: 'Minimum', multiline: false, hint: 'fewest notes per unit of time' },
    { key: 'maximum', label: 'Maximum', multiline: false, hint: 'most notes per unit of time' },
    { key: 'unit', label: 'Unit', multiline: false, hint: 'the unit of time in seconds (default 1)' },
    { key: 'duration', label: 'Duration', multiline: true, hint: 'note lengths in milliseconds, e.g. (rv 100 200)' },
    { key: 'pitch', label: 'Pitch', multiline: true, hint: 'e.g. (walk c3 (rv -5 5) c1 c5)' },
    { key: 'velocity', label: 'Velocity', multiline: true, hint: 'e.g. (convert line-shape (from-number) pp ff)' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  code: [
    { key: 'language', label: 'Language', multiline: false, hint: '', kind: 'select', options: ['lisp', 'javascript'] },
    { key: 'code', label: 'Code', multiline: true, hint: '' },
  ],
  imported: [{ key: 'file', label: 'File', multiline: false, hint: 'the MIDI file this section was imported from', kind: 'readonly' }],
  'note-section': [
    { key: 'clock', label: 'Clock', multiline: false, hint: 'ms per rhythm unit, e.g. 150' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many notes (or structures)' },
    { key: 'notes', label: 'Notes', multiline: true, hint: "a generator of notes: (make-note-function (rv 1 3) (major c4) mf 1), (random-choice wilhelmus), (transition (derive-transition-table wilhelmus 2))" },
    { key: 'delay', label: 'Delay', multiline: false, hint: 'seconds of silence before the first note (optional)' },
  ],
  'controller-value': [
    { key: 'value', label: 'Value', multiline: false, hint: 'controller value 0-127, e.g. 0 (pan left)' },
    { key: 'controller', label: 'Controller', multiline: false, hint: 'controller number 0-127: 7 volume, 10 pan, 64 sustain, 1 modulation' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'controller-data': [
    { key: 'clock', label: 'Clock', multiline: false, hint: 'ms per rhythm unit, e.g. 100' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many values, or (until-time 10)' },
    { key: 'rhythm', label: 'Rhythm', multiline: true, hint: 'time between values in clock units; negative = a pause' },
    { key: 'value', label: 'Value', multiline: true, hint: 'controller values 0-127, e.g. (random-value 0 127) or (convert sine-shape (from-number) 0 127)' },
    { key: 'controller', label: 'Controller', multiline: false, hint: 'controller number 0-127 (7 volume, 10 pan, 1 modulation, 11 expression)' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
    { key: 'reset', label: 'Reset', multiline: false, hint: 'optional: a value sent at the end, e.g. 100' },
  ],
  'controller-density': [
    { key: 'time', label: 'Time', multiline: false, hint: 'seconds to fill' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many values (a list of attacks sets this itself)' },
    { key: 'attack', label: 'Attack', multiline: true, hint: 'times in percent of the time: (random-value 0.0 100), or a list such as \'(0 10 20 ... 100)' },
    { key: 'value', label: 'Value', multiline: true, hint: 'controller values 0-127' },
    { key: 'controller', label: 'Controller', multiline: false, hint: 'controller number 0-127' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
    { key: 'reset', label: 'Reset', multiline: false, hint: 'optional: a value sent at the end' },
  ],
  'program-change': [
    { key: 'program', label: 'Program', multiline: false, hint: 'program 1-128 (General MIDI numbering)' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'program-data': [
    { key: 'clock', label: 'Clock', multiline: false, hint: 'ms per rhythm unit' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many program changes, or (until-time 10)' },
    { key: 'rhythm', label: 'Rhythm', multiline: true, hint: 'time between changes in clock units, e.g. (extract \'rhythm section1)' },
    { key: 'program', label: 'Program', multiline: true, hint: 'programs 1-128, e.g. (random-value 1 32)' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'program-density': [
    { key: 'time', label: 'Time', multiline: false, hint: 'seconds to fill' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many program changes' },
    { key: 'attack', label: 'Attack', multiline: true, hint: 'times in percent of the time, e.g. (extract \'attack dense-section1)' },
    { key: 'program', label: 'Program', multiline: true, hint: 'programs 1-128' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'data-stream': [
    { key: 'clock', label: 'Clock', multiline: true, hint: 'ms per rhythm unit; may change while playing: (slider-value 1 50 500), (cg (test-value 1) 50)' },
    { key: 'rhythm', label: 'Rhythm', multiline: true, hint: 'in clock units; negative = a rest' },
    { key: 'pitch', label: 'Pitch', multiline: true, hint: '(rv (slider-value 3 40 80) (slider-value 4 40 80)), (rv (external-value 1 40 80) (external-value 2 40 80))' },
    { key: 'velocity', label: 'Velocity', multiline: true, hint: 'e.g. mf or (slider-value 5 50 100)' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'note-stream': [
    { key: 'clock', label: 'Clock', multiline: true, hint: 'ms per rhythm unit' },
    { key: 'notes', label: 'Notes', multiline: true, hint: "notes or structures: (make-note-function (rv 1 3) (major c4) mf 1), (random-choice section1)" },
  ],
  'controller-stream': [
    { key: 'clock', label: 'Clock', multiline: true, hint: 'ms per rhythm unit' },
    { key: 'rhythm', label: 'Rhythm', multiline: true, hint: 'time between values in clock units' },
    { key: 'value', label: 'Value', multiline: true, hint: 'controller values 0-127, e.g. (slider-value 1 0 127)' },
    { key: 'controller', label: 'Controller', multiline: false, hint: 'controller number 0-127' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'program-stream': [
    { key: 'clock', label: 'Clock', multiline: true, hint: 'ms per rhythm unit' },
    { key: 'rhythm', label: 'Rhythm', multiline: true, hint: 'time between program changes in clock units' },
    { key: 'program', label: 'Program', multiline: true, hint: 'programs 1-128' },
    { key: 'channel', label: 'Channel', multiline: false, hint: '1-16' },
  ],
  'parallel-stream': [{ key: 'streams', label: 'Streams', multiline: false, hint: 'names of streams to play together, e.g. stream1 stream2 testing' }],
  'generate-parallel-stream': [
    { key: 'number', label: 'Number', multiline: false, hint: 'how many copies play together (each with its own random values)' },
    { key: 'stream', label: 'Stream', multiline: false, hint: 'the stream to copy' },
  ],
  'rule-stockpile': [{ key: 'rules', label: 'Rules', multiline: true, hint: "one rule a line: name -> replacement. A list is rewritten element by element; a call such as (random-choice '(a b)) or (produce 8 ...) is made afresh each time. Use with (rewrite 'start rules)" }],
  community: [{ key: 'objects', label: 'Objects', multiline: false, hint: 'the sections (or communities) of the community; they play together' }],
  'generate-community': [
    { key: 'number', label: 'Number', multiline: false, hint: 'how many members' },
    { key: 'expression', label: 'Expression', multiline: true, hint: 'gives a section each time, e.g. (remake&vary pitch1 rhythm1 s1)' },
  ],
  'sound-file': [
    { key: 'expression', label: 'Expression', multiline: true, hint: 'one sample value each time (16-bit: -32768 to 32767), e.g. (sine (freq->samples 440) -10000 10000)' },
    { key: 'number', label: 'Number', multiline: false, hint: 'how many samples, e.g. (seconds->samples 2)' },
    { key: 'minimum', label: 'Minimum', multiline: false, hint: 'for a shape or mask: the lowest sample value (default -32767); generators and lists are written as they are' },
    { key: 'maximum', label: 'Maximum', multiline: false, hint: 'for a shape or mask: the highest sample value (default 32767)' },
  ],
  'structured-section': [
    { key: 'clock', label: 'Clock', multiline: false, hint: 'ms per rhythm unit, e.g. 200' },
    { key: 'structure', label: 'Structure', multiline: true, hint: '(in-sequence (a-note 1 60 mf 1) (a-rest 3) (in-parallel (a-note 2 c3 mf 1) (a-note 1 c#3 f 2))), or wilhelmus' },
  ],
};

const CODE_EXAMPLES: Record<string, string> = {
  lisp: `; Functions defined here can be used in any field, like the built-in ones.
(defun octave-up (x) (+ x 12))

(defun bounce (lo hi)
  ; a generator: returns a new value each time it is applied
  (walk lo (random-choice '(-2 -1 1 2)) lo hi))
`,
  javascript: `// Functions defined here can be used in any field, like the built-in ones.
// camelCase names become hyphenated: octaveUp -> (octave-up 60).
// Lists arrive as arrays; a generator arrives as a function: call it for its next value.
// random(), randomInt(lo, hi) and choose(array) use the make's seed.

function octaveUp(x) { return x + 12; }

// A JS generator becomes a toolbox generator: (zigzag 60 72)
function* zigzag(lo, hi) {
  let x = lo, step = 1;
  for (;;) { yield x; if (x + step > hi || x + step < lo) step = -step; x += step; }
}

// Return an array each time for chords: (triads c3 c5)
function triads(lo, hi) { return () => { const r = randomInt(lo, hi); return [r, r + 4, r + 7]; }; }

define('coin-toss', () => (random() < 0.5 ? 60 : 72));
`,
};

/** The object types offered under "More objects", with what each is. */
const MORE_TYPES: { type: ObjectType; label: string }[] = [
  { type: 'sequential-section', label: 'Sequential section' },
  { type: 'parallel-section', label: 'Parallel section' },
  { type: 'timed-section', label: 'Timed section' },
  { type: 'generate-sequential', label: 'Generate sequential section' },
  { type: 'generate-parallel', label: 'Generate parallel section' },
  { type: 'controller', label: 'Controller' },
  { type: 'scheme', label: 'Scheme of variations' },
  { type: 'transform', label: 'Transform' },
  { type: 'filter', label: 'Filter' },
  { type: 'derived', label: 'From an expression' },
  { type: 'density-section', label: 'Density section' },
  { type: 'density-curve-section', label: 'Density curve section' },
  { type: 'note-section', label: 'Note section' },
  { type: 'structured-section', label: 'Structured section' },
  { type: 'community', label: 'Community' },
  { type: 'generate-community', label: 'Generate community' },
  { type: 'rule-stockpile', label: 'Rule stockpile (grammar)' },
  { type: 'sound-file', label: 'Sound file (from numbers)' },
  { type: 'data-stream', label: 'Data stream' },
  { type: 'note-stream', label: 'Note stream' },
  { type: 'controller-stream', label: 'Controller stream' },
  { type: 'program-stream', label: 'Program stream' },
  { type: 'parallel-stream', label: 'Parallel stream' },
  { type: 'generate-parallel-stream', label: 'Generate parallel stream' },
  { type: 'controller-value', label: 'MIDI controller value' },
  { type: 'controller-data', label: 'MIDI controller data' },
  { type: 'controller-density', label: 'MIDI controller density' },
  { type: 'program-change', label: 'MIDI program change' },
  { type: 'program-data', label: 'MIDI program data' },
  { type: 'program-density', label: 'MIDI program density' },
  { type: 'code', label: 'Code (your own functions)' },
];

function fieldsFor(d: Draft | undefined): Field[] {
  if (!d) return [];
  if (d.type === 'data-section') return DS_FIELDS;
  if (SINGLE_FIELDS[d.type]) return SINGLE_FIELDS[d.type]!;
  const table = (d.type === 'stockpile' ? STOCK_FIELDS : d.type === 'shape' ? SHAPE_FIELDS : MASK_FIELDS) as Record<string, Field[]>;
  return table[d.mode ?? 'specify'] ?? [];
}

const BADGE: Record<ObjectType, string> = {
  'data-section': 'section', stockpile: 'stockpile', shape: 'shape', mask: 'mask',
  'sequential-section': 'sequential', 'parallel-section': 'parallel', 'timed-section': 'timed',
  'generate-sequential': 'gen. seq.', 'generate-parallel': 'gen. par.', controller: 'controller', scheme: 'scheme',
  transform: 'transform', filter: 'filter', derived: 'derived',
  'density-section': 'density', 'density-curve-section': 'density curve', code: 'code', imported: 'imported',
  'note-section': 'notes', 'structured-section': 'structured',
  'controller-value': 'cc value', 'controller-data': 'cc data', 'controller-density': 'cc density',
  'program-change': 'program', 'program-data': 'program data', 'program-density': 'program density',
  'data-stream': 'stream', 'note-stream': 'note stream', 'controller-stream': 'cc stream', 'program-stream': 'program stream',
  'parallel-stream': 'par. stream', 'generate-parallel-stream': 'gen. stream',
  'rule-stockpile': 'rules', community: 'community', 'generate-community': 'gen. community', 'sound-file': 'sound',
};

/** Points of a made shape or mask, or undefined for other objects. */
function linesOf(r: ObjectRecord | undefined): number[][] | undefined {
  const o = r?.output as { points?: number[]; top?: number[]; bottom?: number[] } | undefined;
  if (!o) return undefined;
  if (o.points) return [o.points];
  if (o.top && o.bottom) return [o.top, o.bottom];
  return undefined;
}

function madeSummary(r: ObjectRecord): string {
  const out = r.output;
  if (isSection(out)) {
    const cc = out.ctrl?.filter((c) => c.type === 'cc').length ?? 0, pc = out.ctrl?.filter((c) => c.type === 'pc').length ?? 0;
    const extra = [cc ? `${cc} controller value${cc === 1 ? '' : 's'}` : '', pc ? `${pc} program change${pc === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
    return `${out.count} events, ${out.notes.length} notes${extra ? ', ' + extra : ''}, ${(out.duration / 1000).toFixed(2)} s`;
  }
  if (r.type === 'controller') return `restarted (${(out as ControllerOutput).history.length} values given so far)`;
  if (r.type === 'code') { const f = (out as { functions: string[] }).functions; return `${f.length} function${f.length === 1 ? '' : 's'}: ${f.join(', ')}`; }
  if (r.type === 'scheme') return `${(out as SchemeOutput).objects.length} objects; Apply scheme makes them in order`;
  if (r.type === 'rule-stockpile') return `${(out as { rules: unknown[] }).rules.length} rules; use with (rewrite 'name ${r.name})`;
  if (r.type === 'sound-file') { const so = (out as { sound: { rate: number; samples: number[] } }).sound; return `${so.samples.length} samples, ${(so.samples.length / so.rate).toFixed(2)} s`; }
  if ((out as { stream?: string }).stream) return 'a stream: Play runs it until Stop';
  const o = out as { values?: unknown[]; points?: number[]; top?: number[] };
  if (o.points) return `${o.points.length} points`;
  if (o.top) return `${o.top.length} points per line`;
  return `${o.values?.length ?? 0} values`;
}

function uniqueName(env: Environment, base: string) {
  for (let i = 1; ; i++) if (!env.records.has(`${base}${i}`)) return `${base}${i}`;
}

/** Lines to draw when an expression is a (plot ...) of numbers, or a (plot-many ...). */
function plotValues(expr: string, v: Value): number[][] | undefined {
  if (v.t === 'obj' && v.kind === 'plot') return (v.data as { lines: number[][] }).lines;
  if (!/^\s*\(\s*plot\b/i.test(expr) || v.t !== 'list' || v.items.length < 2) return undefined;
  const xs = v.items.map((x) => (x.t === 'int' || x.t === 'float' ? x.v : NaN));
  return xs.every(Number.isFinite) ? [xs] : undefined;
}

type Effect = { effect: string; [k: string]: unknown };
const effectOf = (v: Value): Effect | undefined => (v.t === 'obj' && v.kind === 'effect' ? (v.data as Effect) : undefined);

function downloadText(text: string, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const isHelp = (v: Value): v is Extract<Value, { t: 'obj' }> => v.t === 'obj' && v.kind === 'help';

/** What the REPL shows: a generator is applied 20 times, a function shows its usage. */
function describeResult(v: Value, ctx: Ctx): string {
  if (v.t === 'str') return v.v;
  if (v.t === 'obj' && v.kind === 'plot') {
    const d = v.data as { lines: number[][]; title: string };
    return `${d.title ? d.title + ': ' : ''}${d.lines.length} lines of ${d.lines.map((l) => l.length).join(', ')} values`;
  }
  const ef = effectOf(v);
  if (ef) {
    const what: Record<string, string> = {
      download: `Saved ${ef.file}`, url: `Opened ${ef.url}`, 'clear-prefs': 'Saved settings cleared (MIDI output, instruments, layout, editor font).',
      'editor-font': 'Editor font…', 'object-order': 'Object order…', 'help-file': 'Help saved as a file',
    };
    return what[ef.effect] ?? ef.effect;
  }
  if (isHelp(v)) return `Help: ${v.name}`;
  if (v.t === 'closure') {
    const vals: Value[] = [];
    for (let i = 0; i < 20; i++) vals.push(v.src.next(ctx));
    return `20 values from ${v.name}:\n${vals.map(print).join(' ')}`;
  }
  if (v.t === 'fn') {
    const def = lookupFn(v.name);
    if (def) return `${signature(def)}${def.summary ? '\n' + def.summary : ''}`;
  }
  return print(v);
}

type Method = 'transform' | 'filter' | 'backwards' | 'slice' | 'join';
const METHODS: { id: Method; label: string; on: string[] }[] = [
  { id: 'transform', label: 'Transform…', on: ['section', 'stockpile'] },
  { id: 'filter', label: 'Filter…', on: ['section', 'stockpile'] },
  { id: 'backwards', label: 'Backwards', on: ['section', 'stockpile', 'shape', 'mask'] },
  { id: 'slice', label: 'Slice…', on: ['section', 'stockpile', 'shape', 'mask'] },
  { id: 'join', label: 'Join…', on: ['section', 'stockpile', 'shape', 'mask'] },
];
/** What kind of thing a made record is, for the Methods menu. */
function METHOD_TARGET(r: ObjectRecord): string | undefined {
  const o = r.output as { notes?: unknown; values?: unknown; points?: unknown; top?: unknown } | undefined;
  if (!o) return undefined;
  return o.notes ? 'section' : o.values ? 'stockpile' : o.points ? 'shape' : o.top ? 'mask' : undefined;
}

const isSection = (o: unknown): o is SectionOutput => !!o && Array.isArray((o as SectionOutput).notes);

function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/midi' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App() {
  const initial = useMemo(() => loadEnv() ?? { env: exampleEnv(), selected: 'section1' }, []);
  const env = useRef(initial.env).current;
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const [project, setProject] = useState<ProjectState>(initial.project ?? { name: 'untitled', dirty: false });
  /** The environment changed: re-render and mark the project unsaved. */
  const changed = () => { bump(); setProject((p) => ({ ...p, dirty: true })); };

  const [selected, setSelected] = useState<string | undefined>(initial.selected);
  const [draft, setDraft] = useState<Draft | undefined>(() => (initial.selected ? env.records.get(initial.selected) : undefined));
  const [err, setErr] = useState<FieldErr>(null);
  const [notice, setNotice] = useState<string>('');
  const [filter, setFilter] = useState('');
  const [seedText, setSeedText] = useState('');
  const [selection, setSelection] = useState<[number, number] | undefined>();
  const [loop, setLoop] = useState(false);
  const [format, setFormat] = useState<0 | 1>(1);
  const [tempoText, setTempoText] = useState('');

  // MIDI
  const [ports, setPorts] = useState<PortInfo[]>([]);
  // The browser's own soundfont is always available; MIDI ports appear after Connect MIDI.
  const [portId, setPortId] = useState<string>(() => { const s = savedPort(); return !s || s === SOUNDFONT_ID ? SOUNDFONT_ID : ''; });
  const [instOpen, setInstOpen] = useState(false);
  const outFor = (id: string): MidiOut | undefined => (id === SOUNDFONT_ID ? soundfontOut() : id ? getOutput(id) : undefined);
  const [playing, setPlaying] = useState(false);
  const player = useRef<Player>();
  const streamPlayer = useRef<StreamPlayer>();
  const [streamInfo, setStreamInfo] = useState('');
  const [liveOpen, setLiveOpen] = useState(false);

  // Piano roll visibility, remembered per browser.
  const [rollView, setRollView] = useState<'roll' | 'events'>('roll');
  const [rollHidden, setRollHidden] = useState<boolean>(() => { try { return localStorage.getItem(ROLL_KEY) === 'hidden'; } catch { return false; } });
  const toggleRoll = () => setRollHidden((h) => {
    try { localStorage.setItem(ROLL_KEY, h ? 'shown' : 'hidden'); } catch { /* private mode */ }
    return !h;
  });

  // Widths of the objects list and the right-hand panel (values and expressions), and
  // whether that panel is collapsed; remembered per browser.
  const [layout, setLayoutState] = useState<Layout>(loadLayout);
  const setLayout = (patch: Partial<Layout>) => setLayoutState((l) => {
    const next = { ...l, ...patch };
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const [winW, setWinW] = useState(() => Math.max(APP_MIN_W, window.innerWidth));
  const [winH, setWinH] = useState(() => Math.max(APP_MIN_H, window.innerHeight));
  useEffect(() => {
    const f = () => { setWinW(Math.max(APP_MIN_W, window.innerWidth)); setWinH(Math.max(APP_MIN_H, window.innerHeight)); };
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  // The top bar is about 50 px; the upper panels keep UPPER_MIN.
  const rollMax = Math.max(200, winH - 50 - 6 - UPPER_MIN);
  const rollH = Math.min(layout.roll || defaultRollH(winH), rollMax);
  const sideShown = layout.sideHidden ? 0 : layout.side;
  const objectsMax = Math.max(160, Math.min(520, winW - sideShown - EDITOR_MIN - 12));
  const sideMax = Math.max(260, winW - layout.objects - EDITOR_MIN - 12);
  const objectsW = Math.min(layout.objects, objectsMax), sideW = Math.min(layout.side, sideMax);

  // Help
  const [help, setHelp] = useState<{ open: boolean; topic?: string }>({ open: false });
  const openHelp = (topic?: string) => setHelp({ open: true, topic: topic?.trim() || undefined });
  const [dialog, setDialog] = useState<'object-order' | 'editor-font' | undefined>();
  useEffect(() => applyEditorFont(savedEditorFont()), []);

  /** Carry out what a tool asked the interface to do (save a file, open a link, ...). */
  const runEffect = (ef: Effect) => {
    if (ef.effect === 'download') downloadText(ef.text as string, ef.file as string, ef.mime as string);
    else if (ef.effect === 'url') window.open(ef.url as string, '_blank', 'noopener');
    else if (ef.effect === 'clear-prefs') {
      try { for (const k of Object.keys(localStorage)) if (k.startsWith('data-sections.') && k !== AUTOSAVE_KEY) localStorage.removeItem(k); } catch { /* private mode */ }
      applyEditorFont(13);
    } else if (ef.effect === 'object-order' || ef.effect === 'editor-font') setDialog(ef.effect);
    else if (ef.effect === 'help-file') {
      void loadHelp().then((entries) => {
        const f = helpFile([...entries, ...userHelpEntries(env)].sort((a, b) => a.name.localeCompare(b.name)), ef as unknown as HelpFileOptions);
        downloadText(f.text, f.name, f.mime);
        if (ef.open && f.mime === 'text/html') window.open(URL.createObjectURL(new Blob([f.text], { type: f.mime })), '_blank', 'noopener');
      });
    }
  };

  // REPL
  const [replText, setReplText] = useState('');
  const [replLog, setReplLog] = useState<{ input: string; out: string; error?: boolean; plot?: number[][] }[]>([]);

  const record = selected ? env.records.get(selected) : undefined;
  const section = record && isSection(record.output) ? record.output : undefined;
  const isStream = !!record && isStreamType(record.type) && !!record.output;

  useEffect(() => { saveEnv(env, selected, project); }, [version, selected, env, project]);

  useEffect(() => {
    setSeedText(record?.seed !== undefined ? String(record.seed) : '');
    const clock = section?.clock;
    setTempoText(clock ? String(Math.round((60000 / clock) * 1000) / 1000) : '120');
    setSelection(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, record?.seed]);

  const select = (name: string) => {
    const r = env.records.get(name.toLowerCase());
    setSelected(r?.name.toLowerCase());
    setDraft(r ? structuredClone(r) : undefined);
    setErr(null);
    setNotice('');
  };

  const newObject = (type: ObjectType) => {
    const name = uniqueName(env, BADGE[type].replace(/\W+/g, '-').replace(/-$/, ''));
    const secs = [...env.records.values()].filter((r) => isSectionRecord(r) && r.output).map((r) => r.name);
    const from = record?.output ? record.name : secs[0] ?? 'section1';
    const two = secs.slice(0, 2).join(' ') || 'section1';
    const single: Partial<Record<ObjectType, Record<string, string>>> = {
      'sequential-section': { sections: two },
      'parallel-section': { sections: two },
      'timed-section': { sections: secs.length > 1 ? `0 ${secs[0]} 2 ${secs[1]}` : `0 ${two}` },
      'generate-sequential': { number: '3', offset: '0', sections: secs[0] ?? 'section1', remake: '' },
      'generate-parallel': { number: '3', offset: '(rv 0.0 2)', sections: secs[0] ?? 'section1', remake: '' },
      controller: { values: "'(10 20 30)" },
      scheme: { objects: secs.slice(0, 2).join(' ') },
      transform: { source: from, pitch: '(transpose 12)' },
      filter: { source: from, filter: '(band-pass 60 72)', parameter: 'pitch', gaps: 't' },
      derived: { expression: `(backwards ${from})` },
      'density-section': { time: '20', number: '15', attack: '(attacks (exponential-value 0.0 0.1 100))', duration: '100', pitch: '(rv 40 80)', velocity: 'mf', channel: '1' },
      'density-curve-section': { time: '20', shape: 'expo-shape', minimum: '1', maximum: '20', unit: '1', duration: '(rv 100 200)', pitch: '(walk c3 (rv -5 5) c1 c5)', velocity: '(convert line-shape (from-number) pp ff)', channel: '1' },
      code: { language: 'lisp', code: CODE_EXAMPLES.lisp },
      'data-stream': { clock: '(slider-value 1 50 500)', rhythm: "'(1 1 2)", pitch: '(rv (slider-value 2 40 60) (slider-value 3 60 90))', velocity: '(slider-value 4 40 110)', channel: '1' },
      'note-stream': { clock: '150', notes: '(make-note-function (rv 1 3) (major c4) (rv 50 90) 1)' },
      'controller-stream': { clock: '50', rhythm: '1', value: '(slider-value 1 0 127)', controller: '1', channel: '1' },
      'program-stream': { clock: '2000', rhythm: '1', program: '(rv 1 8)', channel: '1' },
      'parallel-stream': { streams: [...env.records.values()].filter((r) => r.type.endsWith('stream')).slice(0, 2).map((r) => r.name).join(' ') || 'testing' },
      'generate-parallel-stream': { number: '3', stream: [...env.records.values()].find((r) => r.type === 'data-stream')?.name ?? 'testing' },
      'rule-stockpile': { rules: "melody -> (phrase1 phrase2 phrase1)\nphrase1 -> (produce 8 (random-choice '(c3 d3 e3 f3 g2 b2 a2)))\nphrase2 -> (produce 8 (random-choice '(f4 f#4 g4 a4 a#4 b4 c5)))" },
      community: { objects: two },
      'generate-community': { number: '4', expression: `(remake&vary ${secs[0] ?? 'section1'})` },
      'sound-file': { expression: '(sine (freq->samples 440) -10000 10000)', number: '(seconds->samples 2)', minimum: '', maximum: '' },
      'controller-value': { value: '0', controller: '10', channel: '1' },
      'controller-data': { clock: '100', number: '100', rhythm: '1', value: '(convert sine-shape (from-number) 0 127)', controller: '7', channel: '1', reset: '' },
      'controller-density': { time: '30', number: '100', attack: '(random-value 0.0 100)', value: '(random-value 0 127)', controller: '7', channel: '1', reset: '' },
      'program-change': { program: '1', channel: '1' },
      'program-data': { clock: '200', number: '10', rhythm: '1', program: '(random-value 1 32)', channel: '1' },
      'program-density': { time: '30', number: '10', attack: '(random-value 0.0 100)', program: '(random-value 1 32)', channel: '1' },
      'note-section': { clock: '150', number: '20', notes: '(make-note-function (rv 1 3) (major c4) (rv 50 90) 1)', delay: '' },
      'structured-section': { clock: '200', structure: '(in-sequence (in-parallel (in-sequence (a-note 1 60 mf 1) (a-rest 3) (a-note 1 67 mf 1))\n                          (in-sequence (a-note 2 67 mf 1) (a-note 1 60 mf 1)))\n             (a-note 5 c3 f 1))' },
    };
    const d: Draft = single[type] ? { name, type, input: single[type]! }
      : type === 'data-section'
      ? { name, type, input: { clock: '100', number: '20', rhythm: '1', pitch: '(random-value c3 c5)', velocity: 'mf', channel: '1', delay: '' } }
      : type === 'stockpile' ? { name, type, mode: 'specify', input: { values: 'c4 d4 e4 f4 g4' } }
      : type === 'shape' ? { name, type, mode: 'draw', input: { values: '0 50 100 50' } }
      : { name, type, mode: 'draw', input: { top: '60 100 60', bottom: '40 0 40' } };
    setSelected(undefined);
    setDraft(d);
    setErr(null);
    setNotice('New object: edit the fields, then Make.');
  };

  /**
   * A tool asked for a file: let the user choose it, keep it with the project, and
   * return the expression with the file's name written in (undefined if cancelled).
   */
  const supplyFile = async (e: NeedFile, text: string): Promise<string | undefined> => {
    setNotice(`${e.fn} needs a file: choose it.`);
    const f = await pickProjectFile(e.accept, e.wanted);
    if (!f) { setNotice('No file chosen.'); return undefined; }
    env.files.set(f.name.toLowerCase(), f);
    env.lastFiles.set(e.fn, f.name);
    changed();
    setNotice(`${f.name} is now one of the project's files.`);
    return e.wanted ? text : withFileName(text, e.fn, f.name);
  };

  const make = (useSeed: boolean, patch?: { key: string; value: string }) => {
    if (!draft) return;
    // Cmd-Enter can arrive before React has applied the last keystroke.
    const draftNow: Draft = patch ? { ...draft, input: { ...draft.input, [patch.key]: patch.value } } : draft;
    let seed: number | undefined;
    if (useSeed) {
      const s = Number(seedText);
      if (!Number.isInteger(s) || s < 0) { setErr({ message: 'The seed must be a whole number' }); return; }
      seed = s >>> 0;
    }
    try {
      const { record: made, staled } = makeObject(env, draftNow, seed ?? Rng.freshSeed());
      setErr(null);
      const out = made.output;
      void out;
      setNotice(
        `Made ${made.name}: ${madeSummary(made)}.` +
        (staled.length ? ` Now out of date: ${staled.join(', ')}.` : ''),
      );
      setSelected(made.name.toLowerCase());
      setDraft(structuredClone(made));
      changed();
    } catch (e) {
      if (e instanceof NeedFile && e.field) {
        const field = e.field;
        void supplyFile(e, draftNow.input[field] ?? '').then((text) => {
          if (text === undefined) return;
          const next = { ...draftNow, input: { ...draftNow.input, [field]: text } };
          setDraft(next);
          setTimeout(() => makeRef.current(useSeed, { key: field, value: text }), 0);
        });
        return;
      }
      setErr({ field: e instanceof AcError ? e.field : undefined, message: formatError(e, e instanceof AcError && e.field ? draftNow.input[e.field] : undefined) });
      setNotice('');
    }
  };
  const makeRef = useRef(make);
  makeRef.current = make;

  /** Save the input without making (top-down work; make later, e.g. with a scheme). */
  const specify = () => {
    if (!draft) return;
    try {
      specifyObject(env, draft);
      setErr(null);
      setNotice(`Specified ${draft.name}: its input is saved but it is not made. Make it (or apply a scheme that includes it) once its parts exist.`);
      setSelected(draft.name.toLowerCase());
      changed();
    } catch (e) { setErr({ message: formatError(e) }); }
  };

  /** Methods on a made object: each creates a new object based on it. */
  const runMethod = (m: Method) => {
    if (!record) return;
    const base = record.name;
    const drafts: Record<Method, Draft> = {
      transform: { name: uniqueName(env, `${base}-t`), type: 'transform', input: { source: base, pitch: '(transpose 12)' } },
      filter: { name: uniqueName(env, `${base}-f`), type: 'filter', input: { source: base, filter: '(band-pass 60 72)', parameter: 'pitch', gaps: 't' } },
      backwards: { name: uniqueName(env, `${base}-back`), type: 'derived', input: { expression: `(backwards ${base})` } },
      slice: { name: uniqueName(env, `${base}-slice`), type: 'derived', input: { expression: `(slice ${base} 0 50)` } },
      join: { name: uniqueName(env, `${base}-join`), type: 'derived', input: { expression: `(join ${base} ${base})` } },
    };
    const d = drafts[m];
    if (m === 'backwards') {
      try {
        const { record: made } = makeObject(env, d, Rng.freshSeed());
        setSelected(made.name.toLowerCase());
        setDraft(structuredClone(made));
        setErr(null);
        setNotice(`Made ${made.name}: ${madeSummary(made)}.`);
        changed();
      } catch (e) { setErr({ message: formatError(e) }); }
      return;
    }
    setSelected(undefined);
    setDraft(d);
    setErr(null);
    setNotice(m === 'transform' ? `New transform of ${base}: put transformers in the fields you want to change, then Make.`
      : m === 'filter' ? `New filter of ${base}: choose a filter and parameter, then Make.`
      : m === 'slice' ? 'Set the percentages (of time, for a section) or add :by-number t for positions, then Make.'
      : 'Name the objects to join, then Make.');
  };

  /** A MIDI file becomes an imported section: transform, filter or slice it like any other. */
  const importMidiFile = async () => {
    const f = await openBinaryFile('.mid,.midi,.smf,audio/midi,audio/x-midi');
    if (!f) return;
    const base = f.name.replace(/\.(mid|midi|smf)$/i, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'imported';
    const name = uniqueName(env, /^[a-g](#|f)?-?\d+$/.test(base) || /^\d/.test(base) ? `midi-${base}` : base);
    try {
      const { record: made } = importMidi(env, name, f.bytes, f.name);
      setSelected(made.name.toLowerCase());
      setDraft(structuredClone(made));
      setErr(null);
      setNotice(`Imported ${f.name} as ${made.name}: ${madeSummary(made)}. Use Methods to transform, filter or slice it.`);
      changed();
    } catch (e) {
      setNotice(`Could not import ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** A new object with the same input, made with a new seed. */
  const makeVariant = () => {
    if (!record) return;
    const name = uniqueName(env, `${record.name}-v`);
    try {
      const { record: made } = makeObject(env, { ...record, name, output: undefined, stale: false }, Rng.freshSeed());
      setSelected(made.name.toLowerCase());
      setDraft(structuredClone(made));
      setErr(null);
      setNotice(`Made ${made.name}, a variant of ${record.name}: ${madeSummary(made)}.`);
      changed();
    } catch (e) { setErr({ message: formatError(e) }); }
  };

  const runScheme = () => {
    if (!record) return;
    try {
      const made = applyScheme(env, record.name);
      setErr(null);
      setNotice(`Applied ${record.name}: made ${made.join(', ')} in that order.`);
      changed();
    } catch (e) { setErr({ message: formatError(e) }); }
  };

  const remove = () => {
    if (!record || !confirm(`Remove ${record.name}?`)) return;
    removeObject(env, record.name);
    setSelected(undefined); setDraft(undefined); changed();
  };

  const connectMidi = useCallback(async () => {
    try {
      await requestAccess();
      const ps = listOutputs();
      setPorts(ps);
      const saved = savedPort();
      const pick = ps.find((p) => p.id === saved);
      if (pick) setPortId(pick.id);
      else if (ps[0] && saved !== SOUNDFONT_ID) setPortId(ps[0].id);
      onPortsChanged(() => setPorts(listOutputs()));
      if (!ps.length) setNotice('No MIDI outputs found. On a Mac, enable the IAC Driver in Audio MIDI Setup, then reload.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // A MIDI port chosen in an earlier visit: reconnect without a click if the browser allows it.
  useEffect(() => {
    const s = savedPort();
    if (!s || s === SOUNDFONT_ID || !midiSupported()) return;
    const perms = (navigator as unknown as { permissions?: { query(d: { name: string }): Promise<{ state: string }> } }).permissions;
    perms?.query({ name: 'midi' }).then((r) => { if (r.state === 'granted') void connectMidi(); }).catch(() => {});
  }, [connectMidi]);

  const stop = useCallback(() => { player.current?.stop(); streamPlayer.current?.stop(); setPlaying(false); }, []);

  /** Stuck notes: stop, then silence every note on every channel of the chosen output. */
  const panic = () => {
    player.current?.stop();
    streamPlayer.current?.stop();
    setPlaying(false);
    const out = outFor(portId);
    if (!out) { setNotice('No output is chosen, so there is nothing to silence.'); return; }
    allNotesOff(out);
    setNotice('All notes off sent on all 16 channels.');
  };

  const play = async () => {
    if (isStream && record) return playStream(record.name);
    if (!section) { setNotice('Make the section first.'); return; }
    const out = outFor(portId);
    if (!out) { setNotice('Choose an output at the top right first (Connect MIDI to list MIDI ports).'); return; }
    player.current?.stop();
    streamPlayer.current?.stop();
    if (portId === SOUNDFONT_ID) {
      const sf = soundfontOut();
      sf.audio();   // start audio inside the click or key press
      const chs = [...new Set(section.notes.map((n) => n.ch))];
      const slow = setTimeout(() => setNotice('Loading instruments (the first time downloads samples)…'), 300);
      try { await sf.prepare(chs); } catch (e) {
        clearTimeout(slow);
        setNotice(`Could not load the soundfont instruments: ${e instanceof Error ? e.message : String(e)}. Check the internet connection.`);
        return;
      }
      clearTimeout(slow);
      setNotice((n) => (n.startsWith('Loading instruments') ? '' : n));
    }
    player.current = new Player(out);
    const { events } = toEvents(section.notes, { articulation: env.prefs.articulation ?? 0, repeatGapMs: REPEAT_GAP_MS }, section.ctrl);
    player.current.play(events, {
      // Without a selection the whole section loops, from 0 to its full length.
      from: selection?.[0], to: selection?.[1] ?? section.duration, loop,
      onEnd: () => setPlaying(false),
    });
    setPlaying(true);
  };

  /** A sound file made from numbers, played through the browser. */
  const playSound = (r: ObjectRecord) => {
    const so = (r.output as unknown as SoundOutput).sound;
    const ac = new AudioContext();
    const buf = ac.createBuffer(1, so.samples.length, so.rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < so.samples.length; i++) ch[i] = so.samples[i] / 32768;
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.onended = () => void ac.close();
    src.start();
  };

  /** Play a stream until Stop: steps are asked for just ahead of time. */
  const playStream = async (name: string) => {
    const out = outFor(portId);
    if (!out) { setNotice('Choose an output at the top right first (Connect MIDI to list MIDI ports).'); return; }
    player.current?.stop();
    streamPlayer.current?.stop();
    const ctx = new Ctx(env);
    let runner: ReturnType<typeof streamRunner>;
    try { runner = streamRunner(env, name, ctx); } catch (e) { setErr({ message: formatError(e), field: (e as { field?: string }).field }); return; }
    if (portId === SOUNDFONT_ID) {
      const sf = soundfontOut();
      sf.audio();
      // Any channel may play: load each channel's instrument (shared ones load once).
      try { await sf.prepare([...Array(16)].map((_, i) => i + 1)); } catch { /* the first notes may be late */ }
    }
    streamPlayer.current = new StreamPlayer(out);
    let count = 0, last = 0;
    streamPlayer.current.start(() => runner.next(ctx), (e) => {
      setPlaying(false);
      setErr({ message: `${name} stopped: ${formatError(e)}`, field: (e as { field?: string }).field });
    }, (step) => {
      count += step.notes.length + step.ctrl.length;
      const now = performance.now();
      if (now - last > 200) {
        last = now;
        const n = step.notes[step.notes.length - 1], c = step.ctrl[step.ctrl.length - 1];
        const what = n ? `${(Array.isArray(n.pitch) ? n.pitch : [n.pitch]).map((p) => noteName(p, env.prefs)).join(' ')} vel ${Math.round(n.vel)} ch ${n.ch}`
          : c ? (c.type === 'cc' ? `controller ${c.number} = ${c.value} ch ${c.ch}` : `program ${c.value} ch ${c.ch}`) : 'rest';
        setStreamInfo(`${count} events · ${(step.at / 1000).toFixed(1)} s · ${what}`);
      }
    });
    setStreamInfo('starting…');
    setPlaying(true);
  };

  // Keyboard shortcuts work everywhere, including inside the fields. They all use
  // Alt (Option on a Mac) so they don't take the browser's Ctrl/Cmd keys (print, ...)
  // or function keys, which other software often claims: Alt-P plays or stops, Esc
  // stops, Alt-L switches looping, Alt-. sends all notes off, Alt-/ opens help.
  // e.code is used because Option changes the character a key types on a Mac.
  const keys = useRef({ play, stop, panic, playing, loop });
  keys.current = { play, stop, panic, playing, loop };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = keys.current;
      const alt = e.altKey && !mod && !e.shiftKey;
      if (e.key === 'Escape') { k.stop(); setHelp((h) => (h.open ? { open: false } : h)); }
      else if (alt && e.code === 'KeyP') { e.preventDefault(); if (k.playing) k.stop(); else void k.play(); }
      else if (alt && e.code === 'Period') { e.preventDefault(); k.panic(); }
      else if (alt && e.code === 'Slash') {
        // In a field, the field opens help for the name at the cursor.
        if (!(e.target instanceof Element && e.target.closest('.cm-editor'))) { e.preventDefault(); setHelp((h) => (h.open ? h : { open: true })); }
      }
      else if (alt && e.code === 'KeyL') {
        e.preventDefault();
        const next = !k.loop;
        setLoop(next);
        player.current?.setLoop(next);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); player.current?.stop(); };
  }, []);

  const exportMidi = () => {
    if (!section || !record) return;
    const bpm = Number(tempoText);
    if (!(bpm > 0)) { setErr({ message: 'Tempo must be a positive number of beats per minute' }); return; }
    const { bytes, warnings } = writeMidi(section.notes, { format, bpm, name: record.name, articulation: 0, ctrl: section.ctrl });
    download(bytes, `${record.name}.mid`);
    setNotice(`Exported ${record.name}.mid (format ${format}, ${bpm} bpm).${warnings.length ? ' ' + warnings.join('. ') + '.' : ''}`);
  };

  // Earlier entries of the expressions box (newest last), kept in this browser, and where
  // Up / Down have got to: entries.length means the line being typed (kept in historyDraft).
  const replHistory = useRef<string[]>((() => { try { const h = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]'); return Array.isArray(h) ? h.filter((x) => typeof x === 'string') : []; } catch { return []; } })());
  const historyPos = useRef(replHistory.current.length);
  const historyDraft = useRef('');
  const remember = (text: string) => {
    const h = replHistory.current;
    if (h[h.length - 1] !== text) h.push(text);
    if (h.length > HISTORY_MAX) h.splice(0, h.length - HISTORY_MAX);
    historyPos.current = h.length;
    historyDraft.current = '';
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h)); } catch { /* private mode */ }
  };
  const browseHistory = (dir: -1 | 1, current: string): string | undefined => {
    const h = replHistory.current;
    if (historyPos.current === h.length) historyDraft.current = current;
    const next = historyPos.current + dir;
    if (next < 0 || next > h.length) return undefined;
    historyPos.current = next;
    return next === h.length ? historyDraft.current : h[next];
  };

  const runRepl = (current?: string) => {
    const text = (current ?? replText).trim();
    if (!text) return;
    remember(text);
    try {
      const ctx = new Ctx(env);
      ctx.interactive = true;
      const v = evalAll(text, ctx);
      if (isHelp(v)) openHelp(v.name);
      const ef = effectOf(v);
      if (ef) runEffect(ef);
      setReplLog((l) => [...l.slice(-49), { input: text, out: describeResult(v, ctx), plot: plotValues(text, v) }]);
    } catch (e) {
      if (e instanceof NeedFile) {
        void supplyFile(e, text).then((t) => { if (t !== undefined) runReplRef.current(t); });
        setReplText('');
        return;
      }
      setReplLog((l) => [...l.slice(-49), { input: text, out: formatError(e, text), error: true }]);
    }
    setReplText('');
    bump();
  };  const runReplRef = useRef(runRepl);
  runReplRef.current = runRepl;


  /** Run a help example in the open project; objects it makes appear in the list. */
  const runExample = (expr: string): { out: string; error?: boolean; plot?: number[][] } => {
    const before = env.records.size;
    try {
      const ctx = new Ctx(env);
      ctx.interactive = true;
      const v = evalAll(expr, ctx);
      if (isHelp(v)) { openHelp(v.name); return { out: `Help: ${v.name}` }; }
      const ef = effectOf(v);
      if (ef) runEffect(ef);
      const out = describeResult(v, ctx);
      if (env.records.size !== before || /fill-template/.test(expr)) changed(); else bump();
      return { out, plot: plotValues(expr, v) };
    } catch (e) {
      if (e instanceof NeedFile) {
        void supplyFile(e, expr);
        return { out: `Choose the file for ${e.fn}; then press Run again (the file is kept with the project).` };
      }
      return { out: formatError(e, expr), error: true };
    }
  };

  const setInput = (key: string, v: string) => setDraft((d) => (d ? { ...d, input: { ...d.input, [key]: v } } : d));
  const fields = fieldsFor(draft);
  const [activeLine, setActiveLine] = useState(0);
  const drawing = draft && (draft.type === 'shape' || draft.type === 'mask') && draft.mode === 'draw';
  const draftLines = draft?.type === 'shape' ? [parseNumbers(draft.input.values)] : draft?.type === 'mask' ? [parseNumbers(draft.input.top), parseNumbers(draft.input.bottom)] : [];
  const madeLines = linesOf(record);
  const dirty = !!draft && (!record || JSON.stringify(draft.input) !== JSON.stringify(record.input) || draft.name !== record.name || draft.mode !== record.mode);

  const records = [...env.records.values()]
    .filter((r) => r.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  void version;

  return (
    <div
      className={`app ${rollHidden ? 'roll-hidden' : ''} ${layout.sideHidden ? 'side-hidden' : ''}`}
      style={{ '--objects-w': `${objectsW}px`, '--side-w': `${sideW}px`, '--roll-h': `${rollH}px` } as React.CSSProperties}
    >
      <header className="topbar">
        <h1 title="An independent browser rebuild of Paul Berg's AC Toolbox, made with his permission">AC Toolbox Redux <span className="version">v{__APP_VERSION__}</span></h1>
        <ProjectBar
          env={env}
          name={project.name}
          dirty={project.dirty}
          notify={setNotice}
          onProject={({ name, dirty, reset }) => {
            setProject({ name, dirty });
            if (reset) {
              player.current?.stop();
              const first = [...env.records.values()].sort((a, b) => a.name.localeCompare(b.name))[0];
              setSelected(first?.name.toLowerCase());
              setDraft(first ? structuredClone(first) : undefined);
              setErr(null);
            }
            bump();
          }}
        />
        <div className="topbar-right">
          <button onClick={() => setLiveOpen((o) => !o)} title="Stream sliders, test values and MIDI input, read by streams">Live</button>
          <button onClick={() => openHelp()} title="Help (Alt-/; in a field, help for the name at the cursor)">Help</button>
          <label className="inline">
            Middle C
            <select
              value={env.prefs.middleC}
              onChange={(e) => {
                env.prefs.middleC = Number(e.target.value) as 3 | 4;
                for (const [k, r] of env.records) if (r.output) env.records.set(k, { ...r, stale: true });
                setNotice('Pitch names changed meaning: remake objects that use them.');
                changed();
              }}
            >
              <option value={4}>c4 = 60</option>
              <option value={3}>c3 = 60</option>
            </select>
          </label>
          <label className="inline">
            Output
            <select value={portId} onChange={(e) => { player.current?.stop(); setPlaying(false); setPortId(e.target.value); savePort(e.target.value); }}>
              {!portId && <option value="">Choose…</option>}
              <option value={SOUNDFONT_ID}>{SOUNDFONT_NAME}</option>
              {ports.map((p) => <option key={p.id} value={p.id}>MIDI: {p.name}</option>)}
            </select>
          </label>
          {!ports.length && midiSupported() && (
            <button onClick={connectMidi} title="List this computer's MIDI outputs (IAC bus, virtual ports, synths)">Connect MIDI</button>
          )}
        </div>
      </header>

      <nav className="objects" aria-label="Objects">
        <div className="new-buttons">
          <button onClick={() => newObject('data-section')}>+ Data section</button>
          <button onClick={() => newObject('stockpile')}>+ Stockpile</button>
          <button onClick={() => newObject('shape')}>+ Shape</button>
          <button onClick={() => newObject('mask')}>+ Mask</button>
          <select
            className="more-objects"
            value=""
            aria-label="More object types"
            onChange={(e) => {
              if (e.target.value === 'import-midi') void importMidiFile();
              else if (e.target.value) newObject(e.target.value as ObjectType);
            }}
          >
            <option value="">+ More…</option>
            {MORE_TYPES.map((m) => <option key={m.type} value={m.type}>{m.label}</option>)}
            <option value="import-midi">Import MIDI file…</option>
          </select>
        </div>
        <input className="filter" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter objects" />
        <ul>
          {records.map((r) => (
            <li key={r.name}>
              <button className={`obj ${r.name.toLowerCase() === selected ? 'active' : ''}`} onClick={() => select(r.name)}>
                <span className="obj-name">{r.name}</span>
                <span className="badges">
                  <span className="badge">{BADGE[r.type]}</span>
                  {!r.output && <span className="badge warn">specified</span>}
                  {r.stale && <span className="badge warn" title="An object it uses was remade">stale</span>}
                  {r.edited && <span className="badge" title="Its notes were changed by hand">edited</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <Splitter className="split-objects" label="Width of the objects list" value={objectsW} min={160} max={objectsMax} direction={1}
        onChange={(w) => setLayout({ objects: w })} onReset={() => setLayout({ objects: DEFAULT_LAYOUT.objects })} />
      <main className="editor" aria-label="Object editor">
        {draft ? (
          <>
            <div className="row">
              <label className="field-label" htmlFor="obj-name">Name</label>
              <input id="obj-name" className="name-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value.trim() })} />
              {MODES[draft.type] && (
                <select
                  aria-label="Mode"
                  value={draft.mode}
                  onChange={(e) => {
                    const mode = e.target.value as ObjectMode;
                    // Keep the text of fields that exist in both modes; draw and specify share theirs.
                    const keys = draft.type === 'mask' && mode === 'draw' ? ['top', 'bottom'] : draft.type === 'shape' && mode === 'draw' ? ['values'] : fieldsFor({ ...draft, mode }).map((f) => f.key);
                    const input = Object.fromEntries(keys.map((k) => [k, draft.input[k] ?? '']));
                    setDraft({ ...draft, mode, input });
                  }}
                >
                  {MODES[draft.type]!.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              )}
            </div>
            {fields.map((f) => (
              <div className={`field ${err?.field === f.key ? 'has-error' : ''}`} key={`${draft.type}-${draft.mode}-${f.key}`}>
                <label className="field-label">{f.label}</label>
                <div className="field-body">
                  {f.kind === 'readonly' ? (
                    <p className="mono field-readonly">{draft.input[f.key]}</p>
                  ) : f.kind === 'select' ? (
                    <select
                      className="field-select" aria-label={f.label} value={draft.input[f.key] || f.options![0]}
                      onChange={(e) => {
                        // Switching the language of untouched example code swaps in the other example.
                        if (draft.type === 'code' && f.key === 'language' && Object.values(CODE_EXAMPLES).includes(draft.input.code ?? '')) {
                          setDraft({ ...draft, input: { ...draft.input, language: e.target.value, code: CODE_EXAMPLES[e.target.value] } });
                        } else setInput(f.key, e.target.value);
                      }}
                    >
                      {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : f.kind === 'check' ? (
                    <label className="inline field-check">
                      <input type="checkbox" checked={!/^\s*(nil|false|no)?\s*$/i.test(draft.input[f.key] ?? '')} onChange={(e) => setInput(f.key, e.target.checked ? 't' : 'nil')} />
                      <span className="muted small">{f.hint}</span>
                    </label>
                  ) : <ExprField
                    key={draft.type === 'code' ? `code-${draft.name}-${draft.input.language}` : f.key}
                    language={draft.type === 'code' && draft.input.language === 'javascript' ? 'javascript' : 'lisp'}
                    tall={draft.type === 'code'}
                    value={draft.input[f.key] ?? ''}
                    onChange={(v) => setInput(f.key, v)}
                    onSubmit={(text) => make(false, { key: f.key, value: text })}
                    placeholder={f.hint}
                    multiline={f.multiline}
                    ariaLabel={f.label}
                    onHelp={openHelp}
                  />}
                  {err?.field === f.key && <div className="error" role="alert">{err?.message}</div>}
                </div>
              </div>
            ))}
            {drawing && (
              <div className="draw">
                {draft.type === 'mask' && (
                  <div className="segmented" role="radiogroup" aria-label="Line to draw">
                    {['Top', 'Bottom'].map((l, i) => (
                      <button key={l} role="radio" aria-checked={activeLine === i} className={activeLine === i ? 'on' : ''} onClick={() => setActiveLine(i)}>{l}</button>
                    ))}
                  </div>
                )}
                <LineCanvas
                  lines={draftLines}
                  active={draft.type === 'mask' ? activeLine : 0}
                  ariaLabel={`Drawing area for ${draft.name}`}
                  onDraw={(i, pts) => setInput(draft.type === 'shape' ? 'values' : i === 0 ? 'top' : 'bottom', pts.join(' '))}
                />
                <p className="hint">Drag across the area to draw{draft.type === 'mask' ? ' the chosen line' : ''}; values run 0–100. Make stores the drawing.</p>
                {(err?.field === 'values' || err?.field === 'top' || err?.field === 'bottom') && <div className="error" role="alert">{err.message}</div>}
              </div>
            )}
            {err && !err.field && <div className="error" role="alert">{err.message}</div>}
            {draft.comment && <p className="comment">{draft.comment}</p>}

            <div className="actions">
              {draft.type !== 'imported' && <><button
                className="primary"
                onClick={(e) => (e.metaKey || e.ctrlKey ? specify() : make(false))}
                title={draft.type === 'controller' ? 'Make (or remake) the controller: it starts again from its first value. Cmd/Ctrl-Enter' : 'Cmd/Ctrl-Enter. Cmd/Ctrl-click: specify without making'}
              >
                {draft.type === 'controller' && record?.output ? 'Restart' : 'Make'}
              </button>
              <button onClick={specify} title="Save the input without making the object (Cmd/Ctrl-click Make)">Specify</button></>}
              {record?.output && record.type === 'scheme' && <button onClick={runScheme}>Apply scheme</button>}
              {record?.output && !['scheme', 'controller', 'code', 'imported'].includes(record.type) && (
                <button onClick={makeVariant} title="A new object with the same input and new values">Make variant</button>
              )}
              {record?.output && METHOD_TARGET(record) && (
                <select className="methods" value="" aria-label="Methods" onChange={(e) => { if (e.target.value) runMethod(e.target.value as Method); }}>
                  <option value="">Methods…</option>
                  {record.type !== 'scheme' && METHODS.filter((m) => m.on.includes(METHOD_TARGET(record)!)).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              )}
              {draft.type !== 'imported' && draft.type !== 'code' && <>
                <label className="inline seed">
                  Seed
                  <input value={seedText} onChange={(e) => setSeedText(e.target.value)} inputMode="numeric" aria-label="Seed" />
                </label>
                <button onClick={() => make(true)} disabled={!seedText}>Make with this seed</button>
              </>}
              {record && <button className="quiet" onClick={remove}>Remove</button>}
              {dirty && record && <span className="hint">Unmade changes</span>}
              {record?.edited && !dirty && <span className="hint">Edited by hand: Make replaces the edits</span>}
            </div>
            {notice && <p className="notice" aria-live="polite">{notice}</p>}
          </>
        ) : (
          <>
            <p className="empty">Choose an object or create one.</p>
            {notice && <p className="notice" aria-live="polite">{notice}</p>}
          </>
        )}
      </main>

      {!layout.sideHidden && (
        <Splitter className="split-side" label="Width of the values and expressions panel" value={sideW} min={260} max={sideMax} direction={-1}
          onChange={(w) => setLayout({ side: w })} onReset={() => setLayout({ side: DEFAULT_LAYOUT.side })} />
      )}
      {layout.sideHidden ? (
        <aside className="side side-collapsed" aria-label="Values and expressions (collapsed)">
          <button className="chevron" onClick={() => setLayout({ sideHidden: false })} aria-expanded={false}
            aria-label="Show values and expressions" title="Show values and expressions">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <span className="side-collapsed-label">Expressions</span>
        </aside>
      ) : (
      <aside className="side" aria-label="Values and expressions">
        <button className="chevron side-hide" onClick={() => setLayout({ sideHidden: true })} aria-expanded={true}
          aria-label="Hide values and expressions" title="Hide values and expressions">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        {record && record.output && !section && (
          <div className="values">
            <h2>{record.name}</h2>
            {madeLines
              ? <LineCanvas lines={madeLines} height={120} ariaLabel={`${record.type} ${record.name}`} />
              : record.type === 'controller'
                ? <>
                    <p className="muted small">History, most recent last ({(record.output as ControllerOutput).history.length} values). Each make of an object that uses {record.name} takes the next value.</p>
                    <p className="mono">{print({ t: 'list', items: (record.output as ControllerOutput).history.slice(-200) })}</p>
                  </>
                : record.type === 'code'
                  ? <>
                      <p className="muted small">Functions you can now use in any field:</p>
                      <ul className="scheme-list">{(record.output as { functions: string[] }).functions.map((n) => <li key={n} className="mono">{n}</li>)}</ul>
                    </>
                : record.type === 'scheme'
                  ? <ol className="scheme-list">{(record.output as SchemeOutput).objects.map((n, i) => <li key={i} className="mono">{n}{env.records.has(n.toLowerCase()) ? '' : ' (not defined)'}</li>)}</ol>
                : record.type === 'rule-stockpile'
                  ? <><p className="muted small">Rules; rewrite them with (rewrite &apos;{(record.output as unknown as { rules: [string, string][] }).rules[0][0]} {record.name}).</p>
                      <ul className="scheme-list">{(record.output as unknown as { rules: [string, string][] }).rules.map(([l, r]) => <li key={l} className="mono">{l} → {r}</li>)}</ul></>
                : isStreamType(record.type)
                  ? <p className="muted small">A stream makes its events while it plays, so it has no values to show. Play it below; the Live panel (top right) has the sliders, test values and MIDI input it can read.</p>
                : record.type === 'sound-file'
                  ? <LineCanvas lines={[(() => { const sm = (record.output as unknown as SoundOutput).sound.samples; const step = Math.max(1, Math.floor(sm.length / 2000)); return sm.filter((_, i) => i % step === 0); })()]} height={120} ariaLabel={`Waveform of ${record.name}`} />
                  : <p className="mono">{print({ t: 'list', items: (record.output as { values: never[] }).values ?? [] })}</p>}
          </div>
        )}
        <div className="repl">
          <h2>Expressions</h2>
          <div className="repl-log" aria-live="polite">
            {replLog.length === 0 && <p className="empty">Evaluate any expression here, e.g. (for-example (walk 60 (rv -3 3)))</p>}
            {replLog.map((l, i) => (
              <div key={i}><span className="mono prompt">&gt; {l.input}</span>{l.plot && <LineCanvas lines={l.plot} height={110} ariaLabel={`Plot of ${l.input}`} />}<div className={`mono ${l.error ? 'error-text' : ''}`}>{l.out}</div></div>
            ))}
          </div>
          <div className="repl-input">
            <ExprField value={replText} onChange={setReplText} onSubmit={(t) => runRepl(t)} clearOnSubmit onHelp={openHelp} onHistory={browseHistory} multiline={false} placeholder="Type an expression and press Enter (Up / Down: earlier ones)" ariaLabel="Expression to evaluate" />
            <button onClick={() => runRepl()}>Evaluate</button>
          </div>
        </div>
      </aside>
      )}

      {dialog === 'object-order' && (
        <ObjectOrderDialog
          names={[...env.records.values()].map((r) => r.name)}
          onClose={() => setDialog(undefined)}
          onSet={(order) => {
            const recs = order.map((n) => env.records.get(n.toLowerCase())!);
            env.records.clear();
            for (const r of recs) env.records.set(r.name.toLowerCase(), r);
            changed();
          }}
        />
      )}
      {dialog === 'editor-font' && <EditorFontDialog onClose={() => setDialog(undefined)} />}
      {liveOpen && <LivePanel env={env} onClose={() => setLiveOpen(false)} notify={setNotice} />}
      <HelpPanel
        open={help.open}
        topic={help.topic}
        onClose={() => setHelp({ open: false })}
        onNavigate={(name) => setHelp({ open: true, topic: name })}
        run={runExample}
        extra={userHelpEntries(env)}
        copy={(expr) => { setReplText(expr.replace(/\s*\n\s*/g, ' ')); setLayout({ sideHidden: false }); setHelp((h) => ({ ...h })); }}
      />

      {!rollHidden && (
        <Splitter className="split-roll" orientation="horizontal" label="Height of the piano roll" value={rollH} min={160} max={rollMax} direction={-1}
          onChange={(h) => setLayout({ roll: h })} onReset={() => setLayout({ roll: 0 })} />
      )}
      <section className="roll-panel" aria-label="Piano roll and playback">
        <div className="transport">
          {record?.type === 'sound-file' && record.output ? (
            <>
              <button className="primary" onClick={() => playSound(record)}>Play sound</button>
              <button onClick={() => { const so = (record.output as unknown as SoundOutput).sound; const b = wavBytes(so); const url = URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); Object.assign(document.createElement('a'), { href: url, download: `${record.name}.wav` }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }}>Save .wav</button>
              <p className="info">{record.name}: {madeSummary(record)} at {(record.output as unknown as SoundOutput).sound.rate} Hz, 16-bit mono</p>
              <span className="spacer" />
            </>
          ) : isStream && record ? (
            <>
              {playing
                ? <button className="primary" onClick={stop} title="Stop: Alt-P or Esc">Stop</button>
                : <button className="primary" onClick={() => void play()} title="Play: Alt-P">Play stream</button>}
              <p className="info">{record.name}: a stream plays until it is stopped{playing && streamInfo ? ` · ${streamInfo}` : ''}</p>
              <span className="spacer" />
              <button onClick={() => setLiveOpen((o) => !o)}>{liveOpen ? 'Hide live input' : 'Live input…'}</button>
            </>
          ) : section && record ? (
            <>
              {playing
                ? <button className="primary" onClick={stop} title="Stop: Alt-P or Esc">Stop</button>
                : <button className="primary" onClick={play} title="Play: Alt-P">{selection ? 'Play selection' : 'Play'}</button>}
              <label className="inline" title="Loop: Alt-L"><input type="checkbox" checked={loop} onChange={(e) => { setLoop(e.target.checked); player.current?.setLoop(e.target.checked); }} /> Loop</label>
              <p className="info">
                {record.name}: {section.count} events, {section.notes.length} notes, {(section.duration / 1000).toFixed(2)} s, seed {record.seed}
                {record.stale ? ' · out of date' : ''}
              </p>
              <span className="spacer" />
              <label className="inline">Tempo <input className="short" value={tempoText} onChange={(e) => setTempoText(e.target.value)} aria-label="Export tempo in bpm" /></label>
              <select value={format} onChange={(e) => setFormat(Number(e.target.value) as 0 | 1)} aria-label="MIDI file format">
                <option value={1}>Format 1</option>
                <option value={0}>Format 0</option>
              </select>
              <button onClick={exportMidi}>Export .mid</button>
            </>
          ) : (
            <><p className="info">{record && !isSectionRecord(record) ? `${record.name} is not a section, so it has no piano roll; it is shown on the right.` : record && !record.output ? `${record.name} is specified but not made.` : 'Make a section to see its piano roll here.'}</p><span className="spacer" /></>
          )}
          {portId === SOUNDFONT_ID && section && (
            <button className="quiet" onClick={() => setInstOpen((o) => !o)} aria-expanded={instOpen} title="Choose the instrument for each channel">Instruments</button>
          )}
          {portId && (
            <button className="quiet" onClick={panic} title="All notes off on every channel, for stuck notes (Alt-.)">All notes off</button>
          )}
          {section && !rollHidden && (
            <div className="segmented view-toggle" role="radiogroup" aria-label="Show the section as">
              {(['roll', 'events'] as const).map((v) => (
                <button key={v} role="radio" aria-checked={rollView === v} className={rollView === v ? 'on' : ''} onClick={() => setRollView(v)}>
                  {v === 'roll' ? 'Piano roll' : 'Events'}
                </button>
              ))}
            </div>
          )}
          <button
            className="chevron"
            aria-expanded={!rollHidden}
            aria-controls="piano-roll"
            aria-label={rollHidden ? 'Show the piano roll' : 'Hide the piano roll'}
            title={rollHidden ? 'Show the piano roll' : 'Hide the piano roll'}
            onClick={() => toggleRoll()}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d={rollHidden ? 'M3.5 10 8 5.5 12.5 10' : 'M3.5 6 8 10.5 12.5 6'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        {instOpen && portId === SOUNDFONT_ID && section && (
          <div className="instruments" role="group" aria-label="Instruments per channel">
            {[...new Set(section.notes.map((n) => n.ch))].sort((a, b) => a - b).map((ch) => (
              <label key={ch} className="inline">
                Ch {ch}
                <select
                  value={soundfontOut().instrumentFor(ch)}
                  onChange={(e) => { player.current?.stop(); setPlaying(false); soundfontOut().setInstrument(ch, e.target.value); bump(); }}
                >
                  {instrumentNames().map((n) => <option key={n} value={n}>{instrumentLabel(n)}</option>)}
                </select>
              </label>
            ))}
            <span className="muted small">General MIDI sounds, downloaded the first time each is used. Remembered in this browser.</span>
          </div>
        )}
        {!rollHidden && section && record && rollView === 'events' && (
          <div id="piano-roll" className="roll-body">
            <EventTable
              notes={section.notes}
              env={env}
              onChange={(notes) => {
                player.current?.stop();
                setPlaying(false);
                const { record: edited, staled } = editSection(env, record.name, notes);
                setDraft(structuredClone(edited));
                setSelection(undefined);
                setNotice(`Edited ${edited.name} by hand.${staled.length ? ` Out of date: ${staled.join(', ')}.` : ''} Making it again from its fields replaces these edits.`);
                changed();
              }}
            />
          </div>
        )}
        {!rollHidden && section && rollView === 'roll' && (
          <div id="piano-roll" className="roll-body">
            <PianoRoll
              notes={section.notes}
              ctrl={section.ctrl}
              duration={section.duration}
              prefs={env.prefs}
              position={() => player.current?.position()}
              selection={selection}
              onSelect={setSelection}
            />
          </div>
        )}
      </section>
    </div>
  );
}
