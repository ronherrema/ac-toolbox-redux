export interface Span { start: number; end: number }

/** An error shown to the user under the field that produced it. */
export class AcError extends Error {
  span?: Span;
  /** The function or form being evaluated when the error happened. */
  where?: string;
  /** The object field the error came from (rhythm, pitch, ...), when known. */
  field?: string;
  constructor(message: string, span?: Span, where?: string) {
    super(message);
    this.name = 'AcError';
    this.span = span;
    this.where = where;
  }
}

/** Line and column (1-based) of an offset, for messages. */
export function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1, col = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') { line++; col = 1; } else col++;
  }
  return { line, col };
}

/** "message (line 2, col 5)" plus a caret line, for REPL and test output. */
export function formatError(e: unknown, text?: string): string {
  if (!(e instanceof AcError)) return e instanceof Error ? e.message : String(e);
  let msg = e.where ? `${e.where}: ${e.message}` : e.message;
  if (e.span && text !== undefined) {
    const { line, col } = lineCol(text, e.span.start);
    msg += ` (line ${line}, col ${col})`;
  }
  return msg;
}
