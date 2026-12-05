// The evaluator: a small Lisp-1 sufficient for the toolbox's input fields.

import { Ctx, type Environment } from './context.js';
import { bindArgs, lookupFn, allNames, type FnDef } from './define.js';
import { AcError } from './errors.js';
import { readAll, readOne, spanOf } from './reader.js';
import { builtinNumber, rhythmValue } from './symbols.js';
import {
  type FnV, type ListV, type SymV, type Value,
  NIL, T, list, print, truthy, typeName,
} from './values.js';

const MAX_DEPTH = 2000;

export class Scope {
  vars = new Map<string, Value>();
  constructor(readonly parent?: Scope) {}
  lookup(name: string): Value | undefined {
    for (let s: Scope | undefined = this; s; s = s.parent) {
      const v = s.vars.get(name);
      if (v !== undefined) return v;
    }
    return undefined;
  }
  /** Assign to an existing binding; returns false if none exists. */
  assign(name: string, v: Value): boolean {
    for (let s: Scope | undefined = this; s; s = s.parent) {
      if (s.vars.has(name)) { s.vars.set(name, v); return true; }
    }
    return false;
  }
}

/** Call a library function with already-evaluated arguments. */
export function callDef(def: FnDef, args: Value[], ctx: Ctx): Value {
  const bound = bindArgs(def, args);
  return def.impl(bound, ctx);
}

/** Call any function value (library function, lambda, or a generator closure). */
export function apply(f: Value, args: Value[], ctx: Ctx): Value {
  if (f.t === 'fn') return f.call(args, ctx);
  if (f.t === 'closure') return f.src.next(ctx);
  if (f.t === 'sym') {
    const def = lookupFn(f.name);
    if (def) return callDef(def, args, ctx);
    const user = ctx.env.userFns.get(f.name);
    if (user) return apply(user, args, ctx);
  }
  throw new AcError(`${print(f)} is not a function`);
}

export function fnFromDef(def: FnDef): FnV {
  return { t: 'fn', name: def.name, call: (args, ctx) => callDef(def, args, ctx) };
}

/** Resolve a symbol to a function value, or undefined. */
export function functionValue(name: string, env: Environment): Value | undefined {
  const user = env.userFns.get(name);
  if (user) return user;
  const def = lookupFn(name);
  return def ? fnFromDef(def) : undefined;
}

function nearestName(name: string, env: Environment): string | undefined {
  const cands = [...allNames(), ...env.objects.keys(), ...env.userFns.keys()];
  let best: string | undefined, bestD = Infinity;
  for (const c of cands) {
    const d = editDistance(name, c);
    if (d < bestD) { bestD = d; best = c; }
  }
  return bestD <= Math.max(1, Math.floor(name.length / 3)) ? best : undefined;
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function unknown(name: string, env: Environment, asFunction: boolean): AcError {
  const near = nearestName(name, env);
  const what = asFunction ? 'Unknown function' : 'Unknown name';
  return new AcError(`${what} ${name}${near ? ` — did you mean ${near}?` : ''}`);
}

function evalSymbol(s: SymV, ctx: Ctx, scope: Scope): Value {
  const name = s.name;
  const local = scope.lookup(name);
  if (local !== undefined) return local;
  if (name === 't') return T;
  const n = builtinNumber(name, ctx.env.prefs);
  if (n !== undefined) return { t: 'int', v: n };
  const obj = ctx.env.getObject(name);
  if (obj) return obj;
  const g = ctx.env.globals.get(name);
  if (g !== undefined) return g;
  // Rhythm names (q, e., te, h+e, -q ...): after objects and variables, so those keep their names.
  const r = rhythmValue(name);
  if (r !== undefined) return Number.isInteger(r) ? { t: 'int', v: r } : { t: 'float', v: r };
  const f = functionValue(name, ctx.env);
  if (f) return f;
  throw unknown(name, ctx.env, false);
}

function needSym(v: Value, what: string): string {
  if (v.t !== 'sym') throw new AcError(`${what} should be a name, got ${typeName(v)} ${print(v)}`);
  return v.name;
}

/** Build a lambda. Supports required params, &optional and &rest. */
function makeLambda(params: Value, body: Value[], scope: Scope, name = 'lambda'): FnV {
  if (params.t !== 'list' && params.t !== 'nil') throw new AcError('lambda needs a parameter list');
  const ps = params.t === 'list' ? params.items.map((p) => needSym(p, 'A parameter')) : [];
  const req: string[] = [], opt: string[] = [];
  let rest: string | undefined, mode: 'req' | 'opt' | 'rest' = 'req';
  for (const p of ps) {
    if (p === '&optional') { mode = 'opt'; continue; }
    if (p === '&rest' || p === '&body') { mode = 'rest'; continue; }
    if (mode === 'req') req.push(p); else if (mode === 'opt') opt.push(p); else rest = p;
  }
  return {
    t: 'fn',
    name,
    call: (args, ctx) => {
      if (args.length < req.length || (!rest && args.length > req.length + opt.length)) {
        throw new AcError(`${name} takes ${req.length}${opt.length ? `-${req.length + opt.length}` : ''} arguments, got ${args.length}`);
      }
      const s = new Scope(scope);
      let i = 0;
      for (const p of req) s.vars.set(p, args[i++]);
      for (const p of opt) s.vars.set(p, i < args.length ? args[i++] : NIL);
      if (rest) s.vars.set(rest, list(args.slice(i)));
      if (++ctx.depth > MAX_DEPTH) throw new AcError('Too much recursion');
      try {
        let r: Value = NIL;
        for (const f of body) r = evaluate(f, ctx, s);
        return r;
      } finally { ctx.depth--; }
    },
  };
}

type Special = (form: ListV, ctx: Ctx, scope: Scope) => Value;

const SPECIAL: Record<string, Special> = {
  quote: (f) => {
    if (f.items.length !== 2) throw new AcError('quote takes one argument');
    return f.items[1];
  },
  function: (f, ctx, scope) => {
    const x = f.items[1];
    if (x?.t === 'list' && x.items[0]?.t === 'sym' && x.items[0].name === 'lambda') return evaluate(x, ctx, scope);
    const name = needSym(x ?? NIL, 'function');
    const local = scope.lookup(name);
    if (local?.t === 'fn') return local;
    const fv = functionValue(name, ctx.env);
    if (!fv) throw unknown(name, ctx.env, true);
    return fv;
  },
  lambda: (f, _ctx, scope) => makeLambda(f.items[1] ?? NIL, f.items.slice(2), scope),
  if: (f, ctx, scope) => {
    const [, c, a, b] = f.items;
    if (!c || !a) throw new AcError('if needs a test and a then-branch');
    return truthy(evaluate(c, ctx, scope)) ? evaluate(a, ctx, scope) : b ? evaluate(b, ctx, scope) : NIL;
  },
  when: (f, ctx, scope) => {
    if (!truthy(evaluate(f.items[1], ctx, scope))) return NIL;
    let r: Value = NIL;
    for (const x of f.items.slice(2)) r = evaluate(x, ctx, scope);
    return r;
  },
  unless: (f, ctx, scope) => {
    if (truthy(evaluate(f.items[1], ctx, scope))) return NIL;
    let r: Value = NIL;
    for (const x of f.items.slice(2)) r = evaluate(x, ctx, scope);
    return r;
  },
  cond: (f, ctx, scope) => {
    for (const clause of f.items.slice(1)) {
      if (clause.t !== 'list' || clause.items.length === 0) throw new AcError('cond clauses are lists');
      const test = evaluate(clause.items[0], ctx, scope);
      if (truthy(test)) {
        let r: Value = test;
        for (const x of clause.items.slice(1)) r = evaluate(x, ctx, scope);
        return r;
      }
    }
    return NIL;
  },
  and: (f, ctx, scope) => {
    let r: Value = T;
    for (const x of f.items.slice(1)) { r = evaluate(x, ctx, scope); if (!truthy(r)) return NIL; }
    return r;
  },
  or: (f, ctx, scope) => {
    for (const x of f.items.slice(1)) { const r = evaluate(x, ctx, scope); if (truthy(r)) return r; }
    return NIL;
  },
  progn: (f, ctx, scope) => {
    let r: Value = NIL;
    for (const x of f.items.slice(1)) r = evaluate(x, ctx, scope);
    return r;
  },
  let: (f, ctx, scope) => letForm(f, ctx, scope, false),
  'let*': (f, ctx, scope) => letForm(f, ctx, scope, true),
  setf: (f, ctx, scope) => setForm(f, ctx, scope),
  setq: (f, ctx, scope) => setForm(f, ctx, scope),
  defun: (f, ctx, scope) => {
    const name = needSym(f.items[1] ?? NIL, 'defun');
    if (lookupFn(name)) throw new AcError(`${name} is a built-in function and cannot be redefined`);
    const fn = makeLambda(f.items[2] ?? NIL, f.items.slice(3), scope, name);
    ctx.env.userFns.set(name, fn);
    return { t: 'sym', name };
  },
};

/** Whether a name is a special form (built in or registered). */
export function isSpecial(name: string): boolean {
  return name in SPECIAL;
}

/** Register a special form (its arguments are passed unevaluated). */
export function defineSpecial(name: string, fn: Special) {
  SPECIAL[name] = fn;
}

export type { Special };

function letForm(f: ListV, ctx: Ctx, scope: Scope, sequential: boolean): Value {
  const bindings = f.items[1];
  if (!bindings || (bindings.t !== 'list' && bindings.t !== 'nil')) throw new AcError('let needs a binding list');
  const s = new Scope(scope);
  for (const b of bindings.t === 'list' ? bindings.items : []) {
    if (b.t === 'sym') { s.vars.set(b.name, NIL); continue; }
    if (b.t !== 'list' || b.items.length < 1) throw new AcError('let bindings look like (name value)');
    const name = needSym(b.items[0], 'A let binding');
    const v = b.items[1] ? evaluate(b.items[1], ctx, sequential ? s : scope) : NIL;
    s.vars.set(name, v);
  }
  let r: Value = NIL;
  for (const x of f.items.slice(2)) r = evaluate(x, ctx, s);
  return r;
}

function setForm(f: ListV, ctx: Ctx, scope: Scope): Value {
  let r: Value = NIL;
  for (let i = 1; i < f.items.length; i += 2) {
    const name = needSym(f.items[i], 'setf');
    r = f.items[i + 1] ? evaluate(f.items[i + 1], ctx, scope) : NIL;
    if (!scope.assign(name, r)) ctx.env.globals.set(name, r);
  }
  return r;
}

/** Attach the form's source position to errors that have none. */
function withSpan<T>(form: Value, where: string | undefined, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof AcError) {
      if (!e.span) e.span = spanOf(form);
      if (!e.where && where) e.where = where;
      throw e;
    }
    if (e instanceof RangeError) throw new AcError('Too much recursion', spanOf(form), where);
    throw e;
  }
}

export function evaluate(form: Value, ctx: Ctx, scope: Scope = new Scope()): Value {
  switch (form.t) {
    case 'sym': return withSpan(form, undefined, () => evalSymbol(form, ctx, scope));
    case 'list': break;
    default: return form;
  }
  if (form.items.length === 0) return NIL;
  const head = form.items[0];
  if (head.t === 'sym') {
    const sp = SPECIAL[head.name];
    if (sp) return withSpan(form, head.name, () => sp(form, ctx, scope));
    const local = scope.lookup(head.name);
    const def = local === undefined ? lookupFn(head.name) : undefined;
    return withSpan(form, def?.name ?? head.name, () => {
      const args = form.items.slice(1).map((a) => evaluate(a, ctx, scope));
      if (local !== undefined) return apply(local, args, ctx);
      if (def) return callDef(def, args, ctx);
      const user = ctx.env.userFns.get(head.name);
      if (user) return apply(user, args, ctx);
      throw unknown(head.name, ctx.env, true);
    });
  }
  if (head.t === 'list') {
    return withSpan(form, undefined, () => {
      const f = evaluate(head, ctx, scope);
      const args = form.items.slice(1).map((a) => evaluate(a, ctx, scope));
      return apply(f, args, ctx);
    });
  }
  throw new AcError(`${print(head)} cannot be called — a list of data needs a quote: '${print(form)}`, spanOf(form));
}

/** Read and evaluate one expression. */
export function evalText(text: string, ctx: Ctx): Value {
  return evaluate(readOne(text), ctx);
}

/** Read and evaluate every expression in a text; returns the last result. */
export function evalAll(text: string, ctx: Ctx): Value {
  let r: Value = NIL;
  for (const f of readAll(text)) r = evaluate(f, ctx);
  return r;
}

export { Ctx };
