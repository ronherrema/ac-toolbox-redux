import { useRef } from 'react';

interface Props {
  /** what the bar resizes, for screen readers */
  label: string;
  /** a vertical bar between columns (default), or a horizontal one between rows */
  orientation?: 'vertical' | 'horizontal';
  /** the current width (or height) of that panel, px */
  value: number;
  min: number;
  max: number;
  /** +1: dragging right (down) enlarges the panel, which is on the left (above); -1: it shrinks it */
  direction: 1 | -1;
  onChange: (px: number) => void;
  /** double-click: back to the default width */
  onReset: () => void;
  className?: string;
}

/** A bar between two panels: drag it, or focus it and use the arrow keys. */
export function Splitter({ label, orientation = 'vertical', value, min, max, direction, onChange, onReset, className = '' }: Props) {
  const horizontal = orientation === 'horizontal';
  const pos = (e: { clientX: number; clientY: number }) => (horizontal ? e.clientY : e.clientX);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.max(min, Math.min(max, w)));
  return (
    <div
      className={`splitter ${horizontal ? 'splitter-h' : ''} ${className}`}
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize; double-click for the default width"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { x: pos(e), w: value };
        document.body.classList.add(horizontal ? 'resizing-rows' : 'resizing');
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) onChange(clamp(d.w + direction * (pos(e) - d.x)));
      }}
      onPointerUp={(e) => {
        drag.current = null;
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        document.body.classList.remove('resizing', 'resizing-rows');
      }}
      onPointerCancel={() => { drag.current = null; document.body.classList.remove('resizing', 'resizing-rows'); }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        const back = horizontal ? 'ArrowUp' : 'ArrowLeft', fwd = horizontal ? 'ArrowDown' : 'ArrowRight';
        if (e.key === back) { e.preventDefault(); onChange(clamp(value - direction * step)); }
        else if (e.key === fwd) { e.preventDefault(); onChange(clamp(value + direction * step)); }
        else if (e.key === 'Home') { e.preventDefault(); onReset(); }
      }}
    />
  );
}
