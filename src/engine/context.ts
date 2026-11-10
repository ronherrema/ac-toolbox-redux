import { Rng } from './rng.js';
import { defaultPrefs, type Prefs } from './symbols.js';
import type { ObjV, Value } from './values.js';
import type { ObjectRecord } from './objects.js';
import { defaultShapes, shapeObj } from './shapes.js';

export interface UserHelp { kind: 'generator' | 'tool' | 'transformer'; text?: string; examples?: string; brief?: string }

/** Default objects besides the shapes (the note structure WILHELMUS), added by the library. */
export const DEFAULT_OBJECTS: ((env: Environment) => ObjV)[] = [];
export const DEFAULT_OBJECT_NAMES = new Set(['wilhelmus', 'testing']);

/** Everything that lives between makes: named objects, global variables, preferences. */
export class Environment {
  /** Object definitions and their made outputs, by lower-case name. */
  records = new Map<string, ObjectRecord>();
  /** Published values that expressions can refer to by name. */
  objects = new Map<string, ObjV>();
  globals = new Map<string, Value>();
  /** Functions defined with defun. */
  userFns = new Map<string, Value>();
  /** Help added with add-new-generator / -tool / -transformer and the -brief tools. */
  userHelp = new Map<string, UserHelp>();
  /** Files added to the project (read-text-file, read-spectrum-file, ...), by lower-case name. */
  files = new Map<string, { name: string; encoding: 'text' | 'base64'; data: string }>();
  /** The file last chosen for each tool, reused by expressions typed in the box (not saved). */
  lastFiles = new Map<string, string>();
  /** Comments given with (define name value "comment"). */
  comments = new Map<string, string>();
  /** Live input for streams (sliders, MIDI controllers coming in, test values). */
  live?: import('./sections/stream.js').LiveInput;
  /** Sample rate for freq->samples, seconds->samples and write-sf. */
  sampleRate = 44100;
  prefs: Prefs = defaultPrefs();

  constructor() {
    this.clearObjects();
    this.globals.set('pi', { t: 'float', v: Math.PI });
    this.globals.set('*history-length-limit*', { t: 'int', v: 1000 });
  }

  /** Remove every published object except the read-only defaults (line-, sine-, expo-shape). */
  clearObjects() {
    this.objects.clear();
    for (const [name, pts] of Object.entries(defaultShapes())) this.objects.set(name, shapeObj(name, pts));
    for (const make of DEFAULT_OBJECTS) { const o = make(this); this.objects.set(o.name, o); }
  }

  getObject(name: string): ObjV | undefined {
    return this.objects.get(name.toLowerCase());
  }

  setObject(obj: ObjV) {
    this.objects.set(obj.name.toLowerCase(), obj);
  }
}

/** The context of one evaluation (one make, one REPL line). */
export class Ctx {
  rng: Rng;
  env: Environment;
  /** The section's event count once known; read by (from-number). */
  fromNumber?: number;
  /** Typed in the expressions box or run from help: a file chosen before may be reused. */
  interactive = false;
  /** Recursion guard for user functions. */
  depth = 0;

  constructor(env: Environment, seed?: number) {
    this.env = env;
    this.rng = new Rng(seed);
  }
}
