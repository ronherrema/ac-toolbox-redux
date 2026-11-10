import { useEffect, useRef, useState } from 'react';

/** A modal <dialog> that is open while mounted. */
function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="save-dialog" aria-label={label} onClose={onClose} onCancel={onClose}>
      {children}
    </dialog>
  );
}

/** change-object-order: the objects in the order they were made, to rearrange. */
export function ObjectOrderDialog({ names, onSet, onClose }: { names: string[]; onSet: (order: string[]) => void; onClose: () => void }) {
  const [order, setOrder] = useState(names);
  const [sel, setSel] = useState(0);
  const move = (d: number) => {
    const j = sel + d;
    if (j < 0 || j >= order.length) return;
    const o = [...order];
    [o[sel], o[j]] = [o[j], o[sel]];
    setOrder(o);
    setSel(j);
  };
  return (
    <Modal label="Object order" onClose={onClose}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); onSet(order); onClose(); }}>
        <h2>Object order</h2>
        <p className="muted small">The order the objects were made in, which is the order they are saved in. Choose one and move it.</p>
        <ul className="choose-list order-list" role="listbox" aria-label="Objects">
          {order.map((n, i) => (
            <li key={n} role="option" aria-selected={i === sel} className={i === sel ? 'active' : ''} onClick={() => setSel(i)}>
              <span className="mono">{n}</span>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <button type="button" onClick={() => move(-1)} disabled={sel === 0}>Up</button>
          <button type="button" onClick={() => move(1)} disabled={sel >= order.length - 1}>Down</button>
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Set</button>
        </div>
      </form>
    </Modal>
  );
}

export const FONT_KEY = 'data-sections.editor-font';
export const savedEditorFont = (): number => { try { return Number(localStorage.getItem(FONT_KEY)) || 13; } catch { return 13; } };
export function applyEditorFont(px: number) {
  document.documentElement.style.setProperty('--editor-font-size', `${px}px`);
}

/** pick-editor-font: the size of the fixed-width font in the fields. */
export function EditorFontDialog({ onClose }: { onClose: () => void }) {
  const [size, setSize] = useState(savedEditorFont());
  useEffect(() => applyEditorFont(size), [size]);
  return (
    <Modal label="Editor font" onClose={onClose}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); try { localStorage.setItem(FONT_KEY, String(size)); } catch { /* private mode */ } onClose(); }}>
        <h2>Editor font</h2>
        <label className="stack">
          Size of the fixed-width font in the fields: {size} px
          <input type="range" min={10} max={28} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </label>
        <div className="dialog-actions">
          <button type="button" onClick={() => { const s = savedEditorFont(); applyEditorFont(s); onClose(); }}>Cancel</button>
          <button type="submit" className="primary">Use</button>
        </div>
      </form>
    </Modal>
  );
}
