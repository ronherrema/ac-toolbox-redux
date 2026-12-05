import { useEffect, useRef, useState } from 'react';
import { pitchesOf, type Ctrl, type Note } from '../../engine/index.js';
import { noteName, type Prefs } from '../../engine/symbols.js';

interface Props {
  notes: Note[];
  /** controller values and program changes, drawn along the bottom */
  ctrl?: Ctrl[];
  duration: number;
  prefs: Prefs;
  /** current playback position in ms, or undefined */
  position: () => number | undefined;
  selection?: [number, number];
  onSelect: (sel: [number, number] | undefined) => void;
}

const CHANNEL_COLOURS = 16;
const PAD = { l: 44, r: 12, t: 10, b: 22 };

function cssVar(el: Element, name: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || '#888';
}

/** Pitch over time, coloured by channel; drag to select a range for Play. */
export function PianoRoll({ notes, ctrl = [], duration, prefs, position, selection, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 320 });
  const [hover, setHover] = useState<string>('');
  const drag = useRef<number | undefined>();

  const all = notes.flatMap(pitchesOf);
  const lo = all.length ? Math.floor(Math.min(...all)) - 2 : 48;
  const hi = all.length ? Math.ceil(Math.max(...all)) + 2 : 72;
  const total = Math.max(duration, ...notes.map((n) => n.start + n.dur), ...ctrl.map((c) => c.start + 1), 1);
  // Controller values take a lane at the bottom (the whole height when there are no notes).
  const lane = ctrl.length ? (notes.length ? 60 : size.h - PAD.t - PAD.b) : 0;

  const x = (ms: number) => PAD.l + (ms / total) * (size.w - PAD.l - PAD.r);
  const msAt = (px: number) => Math.max(0, Math.min(total, ((px - PAD.l) / (size.w - PAD.l - PAD.r)) * total));
  const rowH = (size.h - PAD.t - PAD.b - lane) / (hi - lo + 1);
  const y = (p: number) => PAD.t + (hi - p) * rowH;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(160, e.contentRect.height) }));
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let yyPrev = 0;
    const draw = () => {
      const c = canvas.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) { c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr); }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size.w, size.h);
      const grid = cssVar(c, '--grid'), muted = cssVar(c, '--muted');
      g.font = '11px system-ui, sans-serif';
      // octave lines at each C
      for (let p = lo; p <= hi && notes.length; p++) {
        if (((p % 12) + 12) % 12 !== 0) continue;
        g.strokeStyle = grid; g.lineWidth = 1;
        g.beginPath(); g.moveTo(PAD.l, y(p) + rowH / 2); g.lineTo(size.w - PAD.r, y(p) + rowH / 2); g.stroke();
        g.fillStyle = muted; g.textAlign = 'right'; g.fillText(noteName(p, prefs), PAD.l - 6, y(p) + rowH / 2 + 4);
      }
      // seconds along the bottom
      const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => (total / 1000) / s <= 12) ?? 600;
      g.textAlign = 'center';
      for (let s = 0; s * 1000 <= total; s += step) {
        g.fillStyle = muted; g.fillText(`${s}s`, x(s * 1000), size.h - 6);
        g.strokeStyle = grid; g.beginPath(); g.moveTo(x(s * 1000), PAD.t); g.lineTo(x(s * 1000), size.h - PAD.b); g.stroke();
      }
      if (selection) {
        g.fillStyle = cssVar(c, '--accent-soft');
        g.fillRect(x(selection[0]), PAD.t, x(selection[1]) - x(selection[0]), size.h - PAD.t - PAD.b);
      }
      for (const n of notes) {
        g.fillStyle = cssVar(c, `--ch${((n.ch - 1) % CHANNEL_COLOURS) + 1}`);
        for (const p of pitchesOf(n)) {
          g.fillRect(x(n.start), y(p) + 0.5, Math.max(1.5, x(n.start + n.dur) - x(n.start) - 1), Math.max(2, rowH - 1));
        }
      }
      if (lane) {
        const top = size.h - PAD.b - lane, bot = size.h - PAD.b;
        g.strokeStyle = grid; g.beginPath(); g.moveTo(PAD.l, top); g.lineTo(size.w - PAD.r, top); g.stroke();
        g.fillStyle = muted; g.textAlign = 'right'; g.fillText('cc', PAD.l - 6, top + 12);
        // One stepped line per controller and channel; program changes as ticks with their number.
        const lines = new Map<string, Ctrl[]>();
        for (const c of ctrl) if (c.type === 'cc') { const k = `${c.ch}:${c.number}`; (lines.get(k) ?? lines.set(k, []).get(k)!).push(c); }
        for (const cs of lines.values()) {
          g.strokeStyle = cssVar(c, `--ch${((cs[0].ch - 1) % CHANNEL_COLOURS) + 1}`); g.lineWidth = 1.5;
          g.beginPath();
          cs.forEach((cc, i) => {
            const yy = bot - 2 - (cc.value / 127) * (lane - 6);
            if (i === 0) g.moveTo(x(cc.start), yy); else { g.lineTo(x(cc.start), yyPrev); g.lineTo(x(cc.start), yy); }
            yyPrev = yy;
          });
          g.lineTo(x(total), yyPrev);
          g.stroke();
        }
        g.textAlign = 'left';
        for (const pc of ctrl) if (pc.type === 'pc') {
          g.fillStyle = cssVar(c, `--ch${((pc.ch - 1) % CHANNEL_COLOURS) + 1}`);
          g.fillRect(x(pc.start), top + 2, 1.5, lane - 4);
          g.fillText(String(pc.value), x(pc.start) + 3, top + 12);
        }
      }
      const pos = position();
      if (pos !== undefined) {
        g.strokeStyle = cssVar(c, '--accent'); g.lineWidth = 2;
        g.beginPath(); g.moveTo(x(pos), PAD.t); g.lineTo(x(pos), size.h - PAD.b); g.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [notes, ctrl, size, lo, hi, total, selection, prefs, position, lane]);

  const local = (e: React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  };

  return (
    <div className="piano-roll">
      <div className="roll-area" ref={wrap}>
      <canvas
        ref={canvas}
        style={{ width: size.w, height: size.h }}
        role="img"
        aria-label={`Piano roll: ${notes.length} notes${ctrl.length ? ` and ${ctrl.length} controller or program messages` : ''} over ${(total / 1000).toFixed(1)} seconds`}
        onMouseDown={(e) => { drag.current = msAt(local(e).px); onSelect(undefined); }}
        onMouseMove={(e) => {
          const { px, py } = local(e);
          const t = msAt(px);
          const p = Math.round(hi - (py - PAD.t) / rowH);
          const near = ctrl.length ? ctrl.reduce<Ctrl | undefined>((b, c) => (c.start <= t && (!b || c.start >= b.start) ? c : b), undefined) : undefined;
          if (lane && py > size.h - PAD.b - lane && near) {
            setHover(`${(near.start / 1000).toFixed(3)}s · ${near.type === 'cc' ? `controller ${near.number} = ${near.value}` : `program ${near.value}`} · ch ${near.ch}`);
            return;
          }
          const hit = notes.find((n) => n.start <= t && t <= n.start + n.dur && pitchesOf(n).some((q) => Math.round(q) === p));
          setHover(hit
            ? `${(hit.start / 1000).toFixed(3)}s · ${pitchesOf(hit).map((q) => Number.isInteger(q) ? noteName(q, prefs) : q.toFixed(2)).join(' ')} · ${Math.round(hit.dur)} ms · vel ${Math.round(hit.vel)} · ch ${hit.ch}`
            : `${(t / 1000).toFixed(2)}s`);
          if (drag.current !== undefined && e.buttons === 1) {
            const a = drag.current;
            if (Math.abs(t - a) > total / 200) onSelect([Math.min(a, t), Math.max(a, t)]);
          }
        }}
        onMouseUp={() => { drag.current = undefined; }}
        onMouseLeave={() => { setHover(''); drag.current = undefined; }}
      />
      </div>
      <div className="roll-readout" aria-live="polite">{hover || 'Drag across the roll to select a range to play'}</div>
    </div>
  );
}
