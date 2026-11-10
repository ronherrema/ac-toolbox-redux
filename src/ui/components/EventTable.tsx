import { useEffect, useState } from 'react';
import { Ctx, evalAll, formatError, noteName, type Environment } from '../../engine/index.js';
import type { Note } from '../../engine/sections/types.js';

interface Props {
  notes: Note[];
  env: Environment;
  /** save edited notes; throws with a message if they are not valid */
  onChange: (notes: Note[]) => void;
}

const PAGE = 200;
type Col = 'start' | 'dur' | 'pitch' | 'vel' | 'ch';

const COLS: { key: Col; label: string; title: string }[] = [
  { key: 'start', label: 'Start (ms)', title: 'Start time in milliseconds from the beginning' },
  { key: 'dur', label: 'Duration (ms)', title: 'How long the note sounds, in milliseconds' },
  { key: 'pitch', label: 'Pitch', title: 'MIDI number or name (c4, ef3); several for a chord: c4 e4 g4' },
  { key: 'vel', label: 'Velocity', title: '0-127 or ppp ... fff' },
  { key: 'ch', label: 'Channel', title: '1-16' },
];

const round = (x: number) => String(Math.round(x * 1000) / 1000);

function cellText(n: Note, c: Col, env: Environment): string {
  if (c === 'pitch') {
    const ps = Array.isArray(n.pitch) ? n.pitch : [n.pitch];
    return ps.map(round).join(' ');
  }
  return round(n[c] as number);
}

const nameOf = (n: Note, env: Environment) => (Array.isArray(n.pitch) ? n.pitch : [n.pitch]).map((p) => noteName(p, env.prefs)).join(' ');

/** Numbers (or pitch and dynamic names) typed into a cell. */
function parseCell(text: string, env: Environment): number[] {
  const v = evalAll(`(list ${text})`, new Ctx(env, 1));
  if (v.t !== 'list') return [];
  return v.items.map((x) => {
    if (x.t === 'int' || x.t === 'float') return x.v;
    throw new Error(`${text} is not a number`);
  });
}

/** An editable list of a section's notes: change a cell and press Enter (or leave it) to save. */
export function EventTable({ notes, env, onChange }: Props) {
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ row: number; col: Col; text: string } | null>(null);
  const [error, setError] = useState('');
  const pages = Math.max(1, Math.ceil(notes.length / PAGE));
  useEffect(() => { if (page >= pages) setPage(pages - 1); }, [page, pages]);

  const commit = () => {
    if (!editing) return;
    const { row, col, text } = editing;
    setEditing(null);
    if (text.trim() === cellText(notes[row], col, env)) return;
    try {
      const vals = parseCell(text, env);
      if (!vals.length) throw new Error('type a value');
      const next = notes.map((n) => ({ ...n }));
      if (col === 'pitch') next[row].pitch = vals.length === 1 ? vals[0] : vals;
      else next[row][col] = vals[0];
      onChange(next);
      setError('');
    } catch (e) {
      setError(e instanceof Error && !('field' in e) ? e.message : formatError(e));
    }
  };

  const remove = (row: number) => {
    try { onChange(notes.filter((_, i) => i !== row)); setError(''); } catch (e) { setError(formatError(e)); }
  };

  const first = page * PAGE;
  const rows = notes.slice(first, first + PAGE);

  return (
    <div className="event-table">
      <div className="event-table-head">
        <span className="muted small">{notes.length} notes · click a value to change it · Enter saves, Esc cancels</span>
        {error && <span className="error-text small" role="alert">{error}</span>}
        <span className="spacer" />
        {pages > 1 && (
          <span className="pager">
            <button className="quiet" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous notes">‹</button>
            <span className="small">{first + 1}–{Math.min(notes.length, first + PAGE)}</span>
            <button className="quiet" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next notes">›</button>
          </span>
        )}
      </div>
      <div className="event-table-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              {COLS.map((c) => <th key={c.key} title={c.title}>{c.label}</th>)}
              <th>Name</th>
              <th aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((n, k) => {
              const row = first + k;
              return (
                <tr key={row}>
                  <td className="muted">{row + 1}</td>
                  {COLS.map((c) => (
                    <td key={c.key}>
                      {editing && editing.row === row && editing.col === c.key ? (
                        <input
                          autoFocus
                          className="cell-input"
                          value={editing.text}
                          aria-label={`${c.label} of note ${row + 1}`}
                          onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                          onBlur={commit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); commit(); }
                            if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); }
                          }}
                        />
                      ) : (
                        <button className="cell" onClick={() => setEditing({ row, col: c.key, text: cellText(n, c.key, env) })} title={`Change ${c.label.toLowerCase()}`}>
                          {cellText(n, c.key, env)}
                        </button>
                      )}
                    </td>
                  ))}
                  <td className="muted mono">{nameOf(n, env)}</td>
                  <td><button className="quiet small" onClick={() => remove(row)} aria-label={`Delete note ${row + 1}`} title="Delete this note">×</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
