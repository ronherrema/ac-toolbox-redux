import { useRef } from 'react';

interface Props {
  /** what the bar resizes, for screen readers */
  label: string;
  /** the current width of that panel, px */
  value: number;
  min: number;
  max: number;
  /** +1: dragging right widens the panel (it is on the left); -1: dragging right narrows it */
  direction: 1 | -1;
  onChange: (px: number) => void;
  /** double-click: back to the default width */
  onReset: () => void;
  className?: string;
}

/** A vertical bar between two panels: drag it, or focus it and use the arrow keys. */
export function Splitter({ label, value, min, max, direction, onChange, onReset, className = '' }: Props) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.max(min, Math.min(max, w)));
  return (
    <div
      className={`splitter ${className}`}
      role="separator"
      aria-orientation="vertical"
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
        drag.current = { x: e.clientX, w: value };
        document.body.classList.add('resizing');
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) onChange(clamp(d.w + direction * (e.clientX - d.x)));
      }}
      onPointerUp={(e) => {
        drag.current = null;
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        document.body.classList.remove('resizing');
      }}
      onPointerCancel={() => { drag.current = null; document.body.classList.remove('resizing'); }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        if (e.key === 'ArrowLeft') { e.preventDefault(); onChange(clamp(value - direction * step)); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); onChange(clamp(value + direction * step)); }
        else if (e.key === 'Home') { e.preventDefault(); onReset(); }
      }}
    />
  );
}
