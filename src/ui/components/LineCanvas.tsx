import { useEffect, useRef, useState } from 'react';

/** Points drawn on the canvas: this many, each 0-100. */
export const DRAW_POINTS = 100;

interface Props {
  /** one line (shape) or two (mask: top, bottom) */
  lines: number[][];
  /** when given, the user can draw; called with the line index and its new points */
  onDraw?: (line: number, points: number[]) => void;
  /** which line a drag edits (masks) */
  active?: number;
  height?: number;
  ariaLabel: string;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Shows a shape or mask; in draw mode, dragging redraws the active line. */
export function LineCanvas({ lines, onDraw, active = 0, height = 180, ariaLabel }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(400);
  const drag = useRef<{ pts: number[]; last?: number } | null>(null);
  const [live, setLive] = useState<number[] | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(120, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = live ? lines.map((l, i) => (i === active ? live : l)) : lines;
  // Drawing works on a fixed 0-100 scale; a shape that was specified or generated
  // is shown between its own minimum and maximum.
  const all = shown.flat();
  const [lo, hi] = onDraw || all.length === 0 ? [0, 100] : [Math.min(...all), Math.max(...all)];

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr; c.height = height * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const pad = 6;
    const X = (i: number, n: number) => pad + (n > 1 ? (i / (n - 1)) * (width - 2 * pad) : (width - 2 * pad) / 2);
    const Y = (v: number) => height - pad - (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * (height - 2 * pad);
    g.strokeStyle = css('--border'); g.lineWidth = 1;
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const y = Math.round(pad + f * (height - 2 * pad)) + 0.5;
      g.beginPath(); g.moveTo(pad, y); g.lineTo(width - pad, y); g.stroke();
    }
    // A mask's field between the lines.
    if (shown.length === 2 && shown[0].length && shown[1].length) {
      const [t, b] = shown;
      g.fillStyle = css('--accent-soft');
      g.beginPath();
      t.forEach((v, i) => (i ? g.lineTo(X(i, t.length), Y(v)) : g.moveTo(X(i, t.length), Y(v))));
      for (let i = b.length - 1; i >= 0; i--) g.lineTo(X(i, b.length), Y(b[i]));
      g.closePath(); g.fill();
    }
    shown.forEach((l, k) => {
      if (!l.length) return;
      g.strokeStyle = k === active || !onDraw ? css('--accent') : css('--muted');
      g.lineWidth = k === active && onDraw ? 2 : 1.5;
      g.beginPath();
      l.forEach((v, i) => (i ? g.lineTo(X(i, l.length), Y(v)) : g.moveTo(X(i, l.length), Y(v))));
      if (l.length === 1) g.lineTo(width - pad, Y(l[0]));
      g.stroke();
    });
    g.fillStyle = css('--muted'); g.font = '10.5px system-ui, sans-serif';
    g.fillText(String(Math.round(hi * 100) / 100), pad + 2, pad + 10);
    g.fillText(String(Math.round(lo * 100) / 100), pad + 2, height - pad - 3);
  }, [shown, width, height, lo, hi, active, onDraw]);

  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left - 6) / (r.width - 12)));
    const fy = Math.min(1, Math.max(0, (e.clientY - r.top - 6) / (r.height - 12)));
    return { i: Math.round(fx * (DRAW_POINTS - 1)), v: Math.round((1 - fy) * 100) };
  };

  const paint = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const { i, v } = at(e);
    const from = d.last ?? i;
    const fromV = d.last !== undefined ? d.pts[d.last] : v;
    const [a, b] = from < i ? [from, i] : [i, from];
    for (let k = a; k <= b; k++) {
      const f = i === from ? 1 : (k - from) / (i - from);
      d.pts[k] = Math.round(fromV + (v - fromV) * f);
    }
    d.last = i;
    setLive([...d.pts]);
  };

  const start = (e: React.PointerEvent) => {
    if (!onDraw) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const cur = lines[active] ?? [];
    const pts = cur.length === DRAW_POINTS ? [...cur] : Array.from({ length: DRAW_POINTS }, (_, i) => cur.length ? cur[Math.floor((i * cur.length) / DRAW_POINTS)] : 50);
    drag.current = { pts };
    paint(e);
  };

  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d && onDraw) onDraw(active, d.pts);
    setLive(null);
  };

  return (
    <div ref={wrap} className={`line-canvas ${onDraw ? 'drawing' : ''}`}>
      <canvas
        ref={canvas}
        style={{ width: '100%', height }}
        role="img"
        aria-label={ariaLabel}
        onPointerDown={start}
        onPointerMove={paint}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}

/** Space-separated numbers from a field, ignoring anything that isn't a plain number. */
export function parseNumbers(text: string | undefined): number[] {
  if (!text) return [];
  return text.replace(/^'?\(|\)$/g, ' ').split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
}
