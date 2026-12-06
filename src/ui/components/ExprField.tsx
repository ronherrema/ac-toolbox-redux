import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { StreamLanguage, bracketMatching, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { commonLisp } from '@codemirror/legacy-modes/mode/commonlisp';
import { javascript } from '@codemirror/legacy-modes/mode/javascript';

interface Props {
  value: string;
  onChange: (v: string) => void;
  /** Cmd/Ctrl-Enter (or Enter on single-line fields); receives the current text */
  onSubmit?: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  ariaLabel: string;
  /** empty the field after submitting (the expression box) */
  clearOnSubmit?: boolean;
  /** Alt-/ (Option-/): help for the name at the cursor */
  onHelp?: (word: string) => void;
  /** syntax colouring: the toolbox's Lisp (default) or JavaScript (code objects) */
  language?: 'lisp' | 'javascript';
  /** a taller editor, for code */
  tall?: boolean;
  /**
   * Up / Down on a single-line field: earlier (-1) or later (+1) entries, as in a terminal.
   * Returns the text to show, or undefined to leave the field alone.
   */
  onHistory?: (dir: -1 | 1, current: string) => string | undefined;
}

/** The name around the cursor, e.g. random-value in (random-value 1 10). */
function wordAt(v: EditorView): string {
  const doc = v.state.doc.toString();
  const pos = v.state.selection.main.head;
  const isName = (c: string | undefined) => !!c && !/[\s()'"`,;]/.test(c);
  let a = pos, b = pos;
  while (isName(doc[a - 1])) a--;
  while (isName(doc[b])) b++;
  if (a === b && doc[pos - 1] === ')') {
    // Just after a closing parenthesis: the function of the form it closes.
    let depth = 0;
    for (let i = pos - 1; i >= 0; i--) {
      if (doc[i] === ')') depth++;
      else if (doc[i] === '(' && --depth === 0) { let j = i + 1; while (isName(doc[j])) j++; return doc.slice(i + 1, j); }
    }
  }
  if (a === b) {
    // On an opening parenthesis or space: the function of the enclosing form.
    let depth = 0;
    for (let i = pos - 1; i >= 0; i--) {
      if (doc[i] === ')') depth++;
      else if (doc[i] === '(') { if (depth === 0) { let j = i + 1; while (isName(doc[j])) j++; return doc.slice(i + 1, j); } depth--; }
    }
  }
  return doc.slice(a, b).replace(/^#'/, '');
}

const theme = EditorView.theme({
  '&': { fontSize: 'var(--editor-font-size, 13px)', background: 'var(--field-bg)', color: 'var(--text)', borderRadius: '6px', border: '1px solid var(--border)' },
  '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-1px' },
  '.cm-content': { fontFamily: 'var(--mono)', padding: '6px 2px', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0 6px' },
  '.cm-matchingBracket, .cm-nonmatchingBracket': { background: 'transparent', outline: 'none' },
  '&.cm-focused .cm-matchingBracket': { background: 'var(--accent-soft)', outline: '1px solid var(--accent)' },
  '&.cm-focused .cm-nonmatchingBracket': { background: 'var(--error-soft)' },
  '.cm-placeholder': { color: 'var(--muted)' },
});

/** A Lisp expression editor with bracket matching. */
export function ExprField({ value, onChange, onSubmit, placeholder, multiline = true, ariaLabel, clearOnSubmit = false, onHelp, language = 'lisp', tall = false, onHistory }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>();
  const cb = useRef({ onChange, onSubmit, onHelp, onHistory });
  cb.current = { onChange, onSubmit, onHelp, onHistory };

  // Clearing here, not through the parent's state: if React batches the typing and the
  // reset together, the value prop never changes and the field would keep its text.
  const submit = (v: EditorView) => {
    const text = v.state.doc.toString();
    cb.current.onSubmit?.(text);
    if (clearOnSubmit && text.trim()) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: '' } });
    return true;
  };

  /** Replace the text with an earlier or later entry, the cursor at its end. */
  const browse = (v: EditorView, dir: -1 | 1) => {
    const text = cb.current.onHistory?.(dir, v.state.doc.toString());
    if (text === undefined) return false;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: text.length } });
    return true;
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([
            { key: 'Mod-Enter', run: (v) => submit(v) },
            ...(multiline ? [] : [
              { key: 'Enter', run: (v: EditorView) => submit(v) },
              { key: 'ArrowUp', run: (v: EditorView) => browse(v, -1) },
              { key: 'ArrowDown', run: (v: EditorView) => browse(v, 1) },
            ]),
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          StreamLanguage.define(language === 'javascript' ? javascript : commonLisp),
          ...(tall ? [EditorView.theme({ '.cm-content': { minHeight: '260px' } })] : []),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          bracketMatching(),
          EditorView.lineWrapping,
          // By key position (e.code): on a Mac, Option-/ types a character instead of '/'.
          EditorView.domEventHandlers({
            keydown: (e, v) => {
              if (!(e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'Slash') || !cb.current.onHelp) return false;
              e.preventDefault();
              cb.current.onHelp(wordAt(v));
              return true;
            },
          }),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
          cmPlaceholder(placeholder ?? ''),
          theme,
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow outside changes (selecting another object).
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  return <div ref={host} className="expr-field" />;
}
