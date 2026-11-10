import { Rng } from './rng.js';
import { defaultPrefs, type Prefs } from './symbols.js';
import type { ObjV, Value } from './values.js';
import type { ObjectRecord } from './objects.js';
import { defaultShapes, shapeObj } from './shapes.js';

export interface UserHelp { kind: 'generator' | 'tool' | 'transformer'; text?: string; examples?: string; brief?: string }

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
  /** Comments given with (define name value "comment"). */
  comments = new Map<string, string>();
  /** Live input for streams (sliders, MIDI controllers coming in, test values). */
  live?: import('./sections/stream.js').LiveInput;
  /** Sample rate for freq->samples, seconds->samples and write-sf. */
  sampleRate = 44100;
  prefs: Prefs = defaultPrefs();

  constructor() {
    this.clearObjects();
  }

  /** Remove every published object except the read-only defaults (line-, sine-, expo-shape). */
  clearObjects() {
    this.objects.clear();
    for (const [name, pts] of Object.entries(defaultShapes())) this.objects.set(name, shapeObj(name, pts));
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
  /** Recursion guard for user functions. */
  depth = 0;

  constructor(env: Environment, seed?: number) {
    this.env = env;
    this.rng = new Rng(seed);
  }
}
