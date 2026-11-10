// Code objects: your own functions, in the toolbox's Lisp (defun) or in JavaScript.
// Once a code object is made, its functions can be used in any field by name.
//
// JavaScript functions receive plain values: numbers, arrays for lists and chords,
// strings for names, and a function for a generator (call it for its next value).
// What they return is turned back: a number, an array (a list or chord), a string,
// or a function / JS generator, which becomes a toolbox generator. Inside the code:
//   define(name, fn)   register fn under a toolbox name such as "octave-up"
//   random()           0 <= x < 1 from the seeded random numbers of the make
//   randomInt(lo, hi)  an integer lo..hi, also seeded
//   choose(array)      a random element, seeded
// Top-level `function name(...)` declarations are registered too, camelCase names
// becoming hyphenated (octaveUp -> octave-up).

import type { Ctx, Environment } from './context.js';
import { lookupFn } from './define.js';
import { AcError } from './errors.js';
import { apply, evaluate, isSpecial } from './eval.js';
import { readAll } from './reader.js';
import { closure } from './source.js';
import { type FnV, type Value, NIL, T, float, int, list, print, str, typeName } from './values.js';

export type CodeLanguage = 'lisp' | 'javascript';

export const kebab = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase();

// ---------- values between the toolbox and JavaScript ----------

function toJS(v: Value, ctx: Ctx): unknown {
  switch (v.t) {
    case 'int': case 'float': return v.v;
    case 'list': return v.items.map((x) => toJS(x, ctx));
    case 'nil': return null;
    case 'true': return true;
    case 'str': return v.v;
    case 'sym': case 'kw': return v.name;
    case 'closure': return () => toJS(v.src.next(ctx), ctx);
    case 'fn': return (...args: unknown[]) => toJS(apply(v, args.map((a) => fromJS(a, ctx)), ctx), ctx);
    case 'obj': {
      const d = v.data as { values?: Value[]; section?: { notes: unknown[] }; points?: number[] };
      if (d.values) return d.values.map((x) => toJS(x, ctx));
      if (d.points) return [...d.points];
      if (d.section) return d.section.notes.map((n) => ({ ...(n as object) }));
      return v.name;
    }
  }
}

function fromJS(x: unknown, ctx: Ctx): Value {
  if (x === null || x === undefined || x === false) return NIL;
  if (x === true) return T;
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) throw new AcError(`your function returned ${x}`);
    return Number.isInteger(x) ? int(x) : float(x);
  }
  if (typeof x === 'string') return str(x);
  if (Array.isArray(x)) return list(x.map((y) => fromJS(y, ctx)));
  if (typeof x === 'function') return closure('javascript generator', (c) => withCtx(c, () => fromJS((x as () => unknown)(), c)));
  const it = x as { next?: () => { value: unknown; done?: boolean } };
  if (typeof it.next === 'function') {
    return closure('javascript generator', (c) => {
      const r = withCtx(c, () => it.next!());
      if (r.done) throw new AcError('the JavaScript generator has no more values');
      return fromJS(r.value, c);
    });
  }
  throw new AcError(`your function returned something the toolbox cannot use: ${String(x).slice(0, 60)}`);
}

// ---------- running code ----------

let current: Ctx | undefined;

/** Run JavaScript with random() drawing from this make's seeded numbers. */
function withCtx<X>(c: Ctx, f: () => X): X {
  const prev = current;
  current = c;
  try { return f(); } catch (e) {
    if (e instanceof AcError) throw e;
    throw new AcError(`JavaScript: ${e instanceof Error ? e.message : String(e)}`);
  } finally { current = prev; }
}
const rng = () => { if (!current) throw new AcError('random() can only be used while making something'); return current.rng; };

function checkName(name: string) {
  if (!/^[a-z0-9][a-z0-9*+!<>=/?&%-]*$/i.test(name)) throw new AcError(`"${name}" cannot be a function name (letters, digits and - only)`);
  if (lookupFn(name) || isSpecial(name)) throw new AcError(`${name} is a built-in function; choose another name`);
}

function wrapJS(name: string, f: (...a: unknown[]) => unknown): FnV {
  return {
    t: 'fn', name,
    call: (args, c) => {
      const prev = current;
      current = c;
      try { return fromJS(f(...args.map((a) => toJS(a, c))), c); } catch (e) {
        if (e instanceof AcError) throw e;
        throw new AcError(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      } finally { current = prev; }
    },
  };
}

function runJavaScript(code: string, env: Environment, ctx: Ctx): string[] {
  const declared = [...code.matchAll(/^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)].map((m) => m[1]);
  const body = code.replace(/^\s*export\s+(default\s+)?/gm, '');
  const defined: [string, (...a: unknown[]) => unknown][] = [];
  const api = {
    define: (name: unknown, fn: unknown) => {
      if (typeof name !== 'string' || typeof fn !== 'function') throw new AcError('define needs a name and a function: define("octave-up", (x) => x + 12)');
      defined.push([name.toLowerCase(), fn as (...a: unknown[]) => unknown]);
    },
    random: () => rng().uniform(0, 1),
    randomInt: (lo: number, hi: number) => rng().intIn(Math.round(lo), Math.round(hi)),
    choose: <X,>(xs: X[]) => xs[rng().index(xs.length)],
  };
  let found: Record<string, unknown>;
  const prev = current;
  current = ctx;
  try {
    // The code is the user's own, run in their own browser like code typed in the console.
    const run = new Function('define', 'random', 'randomInt', 'choose',
      `"use strict";\n${body}\n;return {${declared.map((n) => `${JSON.stringify(n)}: typeof ${n} === "function" ? ${n} : undefined`).join(', ')}};`);
    found = run(api.define, api.random, api.randomInt, api.choose) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof AcError) throw e;
    const err = e as Error;
    throw new AcError(`JavaScript ${err.name === 'SyntaxError' ? 'syntax error' : 'error'}: ${err.message}`);
  } finally { current = prev; }
  for (const n of declared) if (typeof found[n] === 'function') defined.push([kebab(n), found[n] as (...a: unknown[]) => unknown]);
  const names: string[] = [];
  for (const [name, f] of defined) {
    checkName(name);
    env.userFns.set(name, wrapJS(name, f));
    names.push(name);
  }
  return [...new Set(names)];
}

function runLisp(code: string, env: Environment, ctx: Ctx): string[] {
  const forms = readAll(code);
  const names: string[] = [];
  for (const f of forms) {
    const head = f.t === 'list' && f.items[0]?.t === 'sym' ? f.items[0].name : '';
    const helpForm = /^add-(new-)?(generator|tool|transformer)(-brief)?$/.test(head) || head === 'shortcut';
    if (head !== 'defun' && head !== 'define' && head !== 'setf' && head !== 'setq' && !helpForm) {
      throw new AcError(`a code object holds definitions: (defun name (args) ...), shortcuts and help (add-new-generator ...), got ${print(f).slice(0, 60)}`);
    }
    const r = evaluate(f, ctx);
    if (head === 'defun' && r.t === 'sym') names.push(r.name);
    if (head === 'define' && f.t === 'list' && f.items[1]?.t === 'sym') names.push(f.items[1].name);
    if (head === 'shortcut' && r.t === 'sym') names.push(r.name);
  }
  return names;
}

/**
 * Run a code object: forget the functions it defined before, then define them anew.
 * Returns the names defined.
 */
export function runCode(language: CodeLanguage, code: string, previous: string[], env: Environment, ctx: Ctx): string[] {
  for (const n of previous) env.userFns.delete(n);
  if (!code.trim()) throw new AcError('write at least one function');
  const names = language === 'javascript' ? runJavaScript(code, env, ctx) : runLisp(code, env, ctx);
  if (!names.length) throw new AcError(language === 'javascript' ? 'no functions found: write function name(...) {...} or define("name", fn)' : 'no definitions found: write (defun name (args) ...)');
  return names;
}

void typeName;
