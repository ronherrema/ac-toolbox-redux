// Controllers, schemes and variants as functions (vary, remake&vary, make-many-variants,
// apply-object, get-most-recent, sync, make-controller) and DEFINE.

import type { Ctx } from '../context.js';
import { define } from '../define.js';
import { AcError } from '../errors.js';
import { defineSpecial, evaluate } from '../eval.js';
import { applyScheme, makeObject, newController, variantValue, type ControllerState, type ObjectRecord } from '../objects.js';
import { closure, needSequence, toSource } from '../source.js';
import { type ObjV, type Value, NIL, list, print, sym, typeName } from '../values.js';
import { given, once } from './util.js';

/** The record behind an object value or name. */
function recordOf(v: Value, ctx: Ctx, what: string): ObjectRecord {
  const name = v.t === 'obj' || v.t === 'closure' ? v.name : v.t === 'sym' ? v.name : v.t === 'str' ? v.v : '';
  const rec = name ? ctx.env.records.get(name.toLowerCase()) : undefined;
  if (!rec) throw new AcError(`${what}: ${print(v)} is not a made object`);
  return rec;
}

function stateOf(v: Value, ctx: Ctx, what: string): ControllerState {
  const o = v.t === 'sym' ? ctx.env.getObject(v.name) : v;
  if (!o || o.t !== 'obj' || o.kind !== 'controller') throw new AcError(`${what} needs a controller, got ${typeName(v)} ${print(v)}`);
  return (o.data as { state: ControllerState }).state;
}

define({
  name: 'make-controller', kind: 'tool', family: 'series', params: ['input'],
  summary: 'A controller: a value source that remembers where it is between makes (use with DEFINE or fill-template).',
  impl: (a) => {
    const st = newController(toSource(a.input!));
    return { t: 'obj', name: 'controller', kind: 'controller', data: { source: st.source, state: st } } as ObjV;
  },
});

define({
  name: 'get-most-recent', kind: 'tool', family: 'series', params: ['controller'],
  summary: 'The last value a controller produced (one is produced if there is none yet).',
  impl: (a, ctx) => {
    const st = stateOf(a.controller!, ctx, 'get-most-recent');
    return st.all.length ? st.all[st.all.length - 1] : st.source.next(ctx);
  },
});

define({
  name: 'sync', kind: 'generator', family: 'series', params: ['controller'],
  summary: 'Follows another controller: produces the same values in the same order.',
  impl: (a, ctx) => {
    const st = stateOf(a.controller!, ctx, 'sync');
    let k = 0;
    return closure('sync', (c) => {
      while (st.all.length <= k) st.source.next(c);
      return st.all[k++];
    });
  },
});

define({
  name: 'apply-object', kind: 'tool', family: 'series', params: ['object'],
  summary: 'A controller gives its next value; a scheme makes all its objects; any other object is remade.',
  impl: (a, ctx) => {
    const v = a.object!;
    const o = v.t === 'sym' ? ctx.env.getObject(v.name) ?? v : v;
    if (o.t === 'obj' && o.kind === 'controller') return (o.data as { state: ControllerState }).state.source.next(ctx);
    const rec = recordOf(o, ctx, 'apply-object');
    if (rec.type === 'scheme') return list(applyScheme(ctx.env, rec.name, ctx.rng.u32()).map((n) => sym(n)));
    makeObject(ctx.env, rec, ctx.rng.u32());
    return ctx.env.getObject(rec.name)!;
  },
});

define({
  name: 'vary', kind: 'generator', family: 'series', params: ['object'],
  summary: 'Each application makes a new variant of the object (same input, new values); the original is unchanged.',
  impl: (a, ctx) => {
    const rec = recordOf(a.object!, ctx, 'vary');
    return closure('vary', (c) => variantValue(c.env, rec, c.rng.u32()));
  },
});

define({
  name: 'remake&vary', kind: 'generator', family: 'series', rest: 'objects',
  summary: 'Each application remakes all but the last object, then gives a variant of the last.',
  impl: (a, ctx) => {
    const recs = (a.rest ?? []).map((v) => recordOf(v, ctx, 'remake&vary'));
    if (!recs.length) throw new AcError('remake&vary needs at least one object');
    return closure('remake&vary', (c) => {
      for (const r of recs.slice(0, -1)) makeObject(c.env, c.env.records.get(r.name.toLowerCase()) ?? r, c.rng.u32());
      const last = recs[recs.length - 1];
      return variantValue(c.env, c.env.records.get(last.name.toLowerCase()) ?? last, c.rng.u32());
    });
  },
});

define({
  name: 'make-many-variants', kind: 'tool', family: 'series', params: ['names', 'object'], rest: 'to-make',
  summary: 'Makes a variant of OBJECT under each name, remaking the TO-MAKE objects before each one.',
  impl: (a, ctx) => {
    const names = needSequence(a.names!, 'names').map((n) => (n.t === 'sym' ? n.name : n.t === 'str' ? n.v : ''));
    if (names.some((n) => !n)) throw new AcError('names should be a list of names');
    const rec = recordOf(a.object!, ctx, 'make-many-variants');
    const toMake = (a.rest ?? []).map((v) => recordOf(v, ctx, 'make-many-variants'));
    for (const n of names) {
      for (const r of toMake) makeObject(ctx.env, ctx.env.records.get(r.name.toLowerCase()) ?? r, ctx.rng.u32());
      const fresh = ctx.env.records.get(rec.name.toLowerCase()) ?? rec;
      makeObject(ctx.env, { ...fresh, name: n, output: undefined, stale: false }, ctx.rng.u32());
    }
    return list(names.map((n) => sym(n)));
  },
});

define({
  name: 'generate-stockpile', kind: 'tool', family: 'lists', params: ['n', 'generator'],
  summary: 'A stockpile value of N values from a generator (use with DEFINE).',
  impl: (a, ctx) => {
    const n = Math.round(once(a.n!, ctx, 'n').v);
    const src = toSource(a.generator!);
    return { t: 'obj', name: 'stockpile', kind: 'stockpile', data: { values: Array.from({ length: n }, () => src.next(ctx)) } } as ObjV;
  },
});

// (define name expression): a global name for any value. A controller or stockpile
// defined this way can be used by name in fields like a made object.
defineSpecial('define', (form, ctx, scope) => {
  const [, nameV, expr, commentV] = form.items;
  if (nameV?.t !== 'sym') throw new AcError('define needs a name, e.g. (define lower (make-controller \'(40 50)))');
  const v = expr ? evaluate(expr, ctx, scope) : NIL;
  // An optional comment (window size and position are accepted and ignored).
  if (commentV) {
    const c = evaluate(commentV, ctx, scope);
    if (c.t === 'str') ctx.env.comments.set(nameV.name, c.v);
  }
  if (v.t === 'obj') {
    const named: ObjV = { ...v, name: nameV.name };
    ctx.env.setObject(named);
    return named;
  }
  ctx.env.globals.set(nameV.name, v);
  return v;
});

void given;

define({
  name: 'get-comment', kind: 'tool', family: 'inspection', params: ['name'],
  summary: 'The comment given to an object with DEFINE.',
  impl: (a, ctx) => {
    const n = a.name!.t === 'sym' ? a.name!.name : a.name!.t === 'obj' ? a.name!.name : '';
    return { t: 'str', v: ctx.env.comments.get(n.toLowerCase()) ?? '' };
  },
});
