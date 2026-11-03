// Text -> values. Accepts the toolbox's input conventions, including the
// typographic quotes and en dashes that appear in the manual's own examples.

import { AcError, type Span } from './errors.js';
import { float, int, kw, list, NIL, str, sym, type Value } from './values.js';

/** Source positions of read forms (lists and atoms), for error messages. */
export const spans = new WeakMap<object, Span>();

export function spanOf(v: Value): Span | undefined {
  return spans.get(v);
}

const DELIMS = new Set(['(', ')', "'", '`', '"', ';', '‘', '’', '“', '”']);
const isWs = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === ' ';

/** Normalise characters the manual uses in place of ASCII. */
function normalise(text: string): string {
  return text.replace(/[–−]/g, '-');
}

export class Reader {
  private i = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = normalise(text);
  }

  /** Read every form in the text. */
  readAll(): Value[] {
    const out: Value[] = [];
    for (;;) {
      this.skip();
      if (this.i >= this.text.length) return out;
      out.push(this.read());
    }
  }

  private skip() {
    const s = this.text;
    while (this.i < s.length) {
      const c = s[this.i];
      if (isWs(c)) { this.i++; continue; }
      if (c === ';') { while (this.i < s.length && s[this.i] !== '\n') this.i++; continue; }
      if (c === '#' && s[this.i + 1] === '|') {
        const end = s.indexOf('|#', this.i + 2);
        this.i = end < 0 ? s.length : end + 2;
        continue;
      }
      break;
    }
  }

  private mark<V extends Value>(v: V, start: number): V {
    if (typeof v === 'object') spans.set(v, { start, end: this.i });
    return v;
  }

  read(): Value {
    this.skip();
    const s = this.text;
    const start = this.i;
    if (this.i >= s.length) throw new AcError('Unexpected end of input', { start, end: start });
    const c = s[this.i];
    if (c === '(') {
      this.i++;
      const items: Value[] = [];
      for (;;) {
        this.skip();
        if (this.i >= s.length) throw new AcError('Missing ) — this ( is never closed', { start, end: start + 1 });
        if (s[this.i] === ')') { this.i++; break; }
        // dotted pairs are not used by the toolbox; a lone "." is an error
        items.push(this.read());
      }
      return this.mark(items.length ? list(items) : list([]), start);
    }
    if (c === ')') {
      this.i++;
      throw new AcError('Unexpected ) — there is no ( to match it', { start, end: start + 1 });
    }
    if (c === "'" || c === '`' || c === '‘' || c === '’') {
      this.i++;
      const quoted = this.read();
      return this.mark(list([sym('quote'), quoted]), start);
    }
    if (c === '#' && s[this.i + 1] === '\\') {
      // character literal: #\a, #\, or #\Space; read as a one-character string
      let j = this.i + 3;
      while (j < s.length && !isWs(s[j]) && !DELIMS.has(s[j])) j++;
      const name = s.slice(this.i + 2, j);
      this.i = j;
      const named: Record<string, string> = { space: ' ', newline: '\n', tab: '\t', return: '\r' };
      return this.mark(str(name.length === 1 ? name : named[name.toLowerCase()] ?? name), start);
    }
    if (c === '#' && s[this.i + 1] === "'") {
      this.i += 2;
      const f = this.read();
      return this.mark(list([sym('function'), f]), start);
    }
    if (c === '"' || c === '“') {
      const close = c === '"' ? '"' : '”';
      this.i++;
      let out = '';
      while (this.i < s.length && s[this.i] !== close && !(close === '”' && s[this.i] === '"')) {
        if (s[this.i] === '\\' && this.i + 1 < s.length) { out += s[this.i + 1]; this.i += 2; continue; }
        out += s[this.i++];
      }
      if (this.i >= s.length) throw new AcError('Missing closing " in string', { start, end: start + 1 });
      this.i++;
      return this.mark(str(out), start);
    }
    // atom
    let j = this.i;
    while (j < s.length && !isWs(s[j]) && !DELIMS.has(s[j])) j++;
    const tok = s.slice(this.i, j);
    this.i = j;
    return this.mark(parseAtom(tok), start);
  }
}

const INT_RE = /^[+-]?\d+\.?$/;
const FLOAT_RE = /^[+-]?(\d+\.\d*|\.\d+|\d+)([eEdDfF][+-]?\d+)?$/;
const RATIO_RE = /^([+-]?\d+)\/(\d+)$/;

export function parseAtom(tok: string): Value {
  if (INT_RE.test(tok)) return int(parseInt(tok, 10));
  if (FLOAT_RE.test(tok) && /[.eEdDfF]/.test(tok)) {
    return float(parseFloat(tok.replace(/[dDfF]/, 'e')));
  }
  const r = RATIO_RE.exec(tok);
  if (r) {
    const n = parseInt(r[1], 10), d = parseInt(r[2], 10);
    if (d === 0) throw new AcError(`Division by zero in ${tok}`);
    // Common Lisp would keep an exact ratio; we keep integers exact and
    // otherwise use a float (documented deviation).
    return n % d === 0 ? int(n / d) : float(n / d);
  }
  if (tok.startsWith(':') && tok.length > 1) return kw(tok.slice(1));
  if (tok.toLowerCase() === 'nil') return NIL;
  return sym(tok);
}

/** Read exactly one form; error if there is more text. */
export function readOne(text: string): Value {
  const r = new Reader(text);
  const forms = r.readAll();
  if (forms.length === 0) throw new AcError('Empty input');
  if (forms.length > 1) {
    const sp = spans.get(forms[1] as object);
    throw new AcError('Only one expression is allowed here', sp);
  }
  return forms[0];
}

export function readAll(text: string): Value[] {
  return new Reader(text).readAll();
}
