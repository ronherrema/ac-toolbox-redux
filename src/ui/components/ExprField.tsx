import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { StreamLanguage, bracketMatching, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { commonLisp } from '@codemirror/legacy-modes/mode/commonlisp';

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
}

const theme = EditorView.theme({
  '&': { fontSize: '13px', background: 'var(--field-bg)', color: 'var(--text)', borderRadius: '6px', border: '1px solid var(--border)' },
  '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-1px' },
  '.cm-content': { fontFamily: 'var(--mono)', padding: '6px 2px', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0 6px' },
  '.cm-matchingBracket, .cm-nonmatchingBracket': { background: 'transparent', outline: 'none' },
  '&.cm-focused .cm-matchingBracket': { background: 'var(--accent-soft)', outline: '1px solid var(--accent)' },
  '&.cm-focused .cm-nonmatchingBracket': { background: 'var(--error-soft)' },
  '.cm-placeholder': { color: 'var(--muted)' },
});

/** A Lisp expression editor with bracket matching. */
export function ExprField({ value, onChange, onSubmit, placeholder, multiline = true, ariaLabel, clearOnSubmit = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>();
  const cb = useRef({ onChange, onSubmit });
  cb.current = { onChange, onSubmit };

  // Clearing here, not through the parent's state: if React batches the typing and the
  // reset together, the value prop never changes and the field would keep its text.
  const submit = (v: EditorView) => {
    const text = v.state.doc.toString();
    cb.current.onSubmit?.(text);
    if (clearOnSubmit && text.trim()) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: '' } });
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
            ...(multiline ? [] : [{ key: 'Enter', run: (v: EditorView) => submit(v) }]),
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          StreamLanguage.define(commonLisp),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          bracketMatching(),
          EditorView.lineWrapping,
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
