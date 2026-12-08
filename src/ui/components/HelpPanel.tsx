import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lookupFn, type Environment } from '../../engine/index.js';
import { isSpecial } from '../../engine/eval.js';
import { LineCanvas } from './LineCanvas.js';

export interface HelpEntry {
  name: string;
  kind: 'function' | 'topic';
  signatures: string[];
  paragraphs: string[];
  examples: { n: number; expr: string }[];
}

interface Props {
  open: boolean;
  /** the entry to show, as asked for (a function, alias or topic name) */
  topic?: string;
  onClose: () => void;
  onNavigate: (name: string) => void;
  /** evaluate an example; returns the text to show */
  run: (expr: string) => { out: string; error?: boolean; plot?: number[][] };
  /** help added for the project's own functions (add-new-generator and the like) */
  extra?: HelpEntry[];
  /** put an example in the expression box */
  copy: (expr: string) => void;
}

let cache: Promise<HelpEntry[]> | undefined;
export const loadHelp = () => (cache ??= import('../help/help-data.json').then((m) => (m.default ?? m) as HelpEntry[]));

/** Help for things this app adds to the original. */
const APP_ENTRIES: HelpEntry[] = [{
  name: 'rhythm names', kind: 'topic', signatures: [],
  paragraphs: [
    'Rhythm values can be written as note-value names instead of numbers, anywhere a number is expected (in a rhythm field, a list, or as an argument). They count in quarters: a quarter is 1, so the clock is the length of a quarter in milliseconds; (mm 120) gives a clock of 500.',
    'w whole (4), h half (2), q quarter (1), e eighth (1/2), s sixteenth (1/4), x thirty-second (1/8).',
    'A dot after the name makes it dotted, two dots double-dotted: q. is 1.5, q.. is 1.75. A t before the name makes it a triplet: te is 1/3, tq is 2/3 (t on its own is still true).',
    'A minus in front makes a rest: -q, -h. Names joined with + are tied: h+e is 2.5, q+te is 1 1/3.',
    "A star and a count repeat a name or number: e*5 is five eighths. In a quoted list it is spliced in, '(q e*5 h) being (q e e e e e h); on its own, e*5 is the list (e e e e e). It works for rests, dots, ties and numbers too: -e*2, q.*3, 1/3*3.",
    "An object with the same name as a rhythm name comes first. This is an addition of this app; the original's rhythms are numbers.",
  ],
  examples: [
    { n: 1, expr: "'(q e e -q te te te h.)" },
    { n: 2, expr: "(for-example (random-choice '(q e e s -e)))" },
    { n: 3, expr: "(fill-template data-section rhythm-names (mm 120) 8 '(q e e -q te te te h.) (walk c4 2) mf 1)" },
    { n: 4, expr: "'(q e*5 -e s*4 h)" },
  ],
}];

/** Help entries made with add-new-generator / -tool / -transformer and the -brief tools. */
export function userHelpEntries(env: Environment): HelpEntry[] {
  return [...env.userHelp].map(([name, h]) => {
    const lines = (h.text ?? '').split('\n');
    const sig = lines[0]?.startsWith('(') ? [lines.shift()!] : [];
    const paras = lines.join('\n').replace(/@[h\/p]/g, '\n\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const examples = (h.examples ?? '').split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x.startsWith('(')).map((expr, i) => ({ n: i + 1, expr }));
    return { name, kind: 'function' as const, signatures: sig, paragraphs: [...(h.brief ? [h.brief] : []), ...paras, `(Your own ${h.kind}.)`], examples };
  });
}

/** Functions this app has (by name or alias), and the special forms. */
let userNames = new Set<string>();
const works = (name: string) => !!lookupFn(name) || isSpecial(name) || userNames.has(name);

/** The entry for a name: the entry itself, the entry of the function an alias names, or a topic. */
export function findEntry(entries: HelpEntry[], name: string): HelpEntry | undefined {
  const n = name.toLowerCase().trim().replace(/^#/, '');
  return entries.find((e) => e.name === n)
    ?? entries.find((e) => e.name === lookupFn(n)?.name)
    ?? entries.find((e) => e.kind === 'topic' && e.name.includes(n));
}

export function HelpPanel({ open, topic, onClose, onNavigate, run, copy, extra = [] }: Props) {
  const [base, setEntries] = useState<HelpEntry[] | null>(null);
  userNames = new Set(extra.map((e) => e.name));
  const extraKey = JSON.stringify(extra);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => (base ? [...base.filter((e) => !userNames.has(e.name)), ...APP_ENTRIES, ...extra].sort((a, b) => a.name.localeCompare(b.name)) : null), [base, extraKey]);
  const [query, setQuery] = useState('');
  const [onlyWorking, setOnlyWorking] = useState(false);
  const [results, setResults] = useState<Record<string, { out: string; error?: boolean; plot?: number[][] }>>({});
  const article = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open && !base) loadHelp().then(setEntries); }, [open, base]);
  useEffect(() => { if (open && !topic) search.current?.focus(); }, [open, topic]);

  const entry = entries && topic ? findEntry(entries, topic) : undefined;
  useEffect(() => { article.current?.scrollTo(0, 0); setResults({}); }, [entry?.name]);

  const names = useMemo(() => new Set((entries ?? []).map((e) => e.name)), [entries]);

  const list = useMemo(() => {
    if (!entries) return { byName: [], byText: [] };
    const q = query.toLowerCase().trim();
    const keep = (e: HelpEntry) => !onlyWorking || e.kind === 'topic' || works(e.name);
    const byName = entries.filter((e) => keep(e) && (!q || e.name.includes(q) || lookupFn(q)?.name === e.name));
    const byText = q.length >= 3
      ? entries.filter((e) => keep(e) && !byName.includes(e) && e.paragraphs.some((p) => p.toLowerCase().includes(q)))
      : [];
    return { byName, byText };
  }, [entries, query, onlyWorking]);

  if (!open) return null;

  /** Text with links: NAMES IN CAPITALS that are entries, and "example N" references. */
  const linkify = (text: string): ReactNode[] => {
    const parts = text.split(/(\b[A-Z][A-Z0-9*/>&-]*[A-Z0-9]\b|\bexamples? \d+(?:\s*-\s*\d+)?)/g);
    return parts.map((p, i) => {
      const lower = p.toLowerCase();
      if (/^examples? \d+/.test(p)) {
        const n = Number(/\d+/.exec(p)![0]);
        return <a key={i} href={`#ex-${n}`} onClick={(e) => { e.preventDefault(); document.getElementById(`help-ex-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>{p}</a>;
      }
      if (/^[A-Z]/.test(p) && p.length > 1 && lower !== entry?.name && (names.has(lower) || (lookupFn(lower) && names.has(lookupFn(lower)!.name)))) {
        return <a key={i} href={`#${lower}`} onClick={(e) => { e.preventDefault(); onNavigate(lower); }}>{p}</a>;
      }
      return <Fragment key={i}>{p}</Fragment>;
    });
  };

  const item = (e: HelpEntry) => (
    <li key={e.name}>
      <button className={`help-item ${entry?.name === e.name ? 'active' : ''}`} onClick={() => onNavigate(e.name)}>
        <span className={e.kind === 'topic' ? 'topic-name' : 'mono'}>{e.name}</span>
        {e.kind === 'function' && !works(e.name) && <span className="badge" title="Not part of this app (yet)">n/a</span>}
      </button>
    </li>
  );

  return (
    <div className="help-overlay" role="dialog" aria-label="Help" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="help-panel">
        <div className="help-index">
          <input ref={search} className="filter" placeholder="Search functions and topics" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search help" />
          <label className="inline small"><input type="checkbox" checked={onlyWorking} onChange={(e) => setOnlyWorking(e.target.checked)} /> Only what works here</label>
          {!entries ? <p className="empty">Loading…</p> : (
            <ul>
              {list.byName.map(item)}
              {list.byText.length > 0 && <li className="help-divider">Mentioned in</li>}
              {list.byText.map(item)}
              {list.byName.length + list.byText.length === 0 && <li className="empty">Nothing matches.</li>}
            </ul>
          )}
        </div>
        <article ref={article} className="help-article">
          <button className="help-close" onClick={onClose} aria-label="Close help" title="Close (Esc)">×</button>
          {!entries ? null : !entry ? (
            topic ? <p className="empty">No help for “{topic}”. Try the search on the left.</p> : (
              <div className="help-intro">
                <h2>Help</h2>
                <p className="muted">AC Toolbox Redux is an independent browser rebuild of Paul Berg&apos;s AC Toolbox, made with his permission. The help texts are from the original&apos;s function reference.</p>
                <p>{entries.filter((e) => e.kind === 'function').length} functions and {entries.filter((e) => e.kind === 'topic').length} topics from the function reference. Search on the left, or:</p>
                <ul>
                  <li>type <code>(show-help 'random-value)</code> in the expressions box;</li>
                  <li>put the cursor on a name in any field and press <kbd>Alt-/</kbd> (Option-/ on a Mac);</li>
                  <li>click a NAME IN CAPITALS in a help text to follow it.</li>
                </ul>
                <p>Each example has <strong>Run</strong>, which shows the result here, and <strong>Copy</strong>, which puts it in the expressions box to edit. Examples that make objects (<code>fill-template</code>) add them to your project, so run them in order.</p>
                <h3>Keyboard</h3>
                <ul>
                  <li><kbd>Alt-P</kbd> play or stop · <kbd>Esc</kbd> stop · <kbd>Alt-L</kbd> loop on or off</li>
                  <li><kbd>Alt-.</kbd> all notes off on every channel (stuck notes)</li>
                  <li><kbd>Ctrl/Cmd-Enter</kbd> in a field: make · Ctrl/Cmd-click Make: specify without making</li>
                  <li><kbd>Alt-/</kbd> help for the name at the cursor (or this window)</li>
                  <li><kbd>Up</kbd> / <kbd>Down</kbd> in the expressions box: earlier entries, as in a terminal</li>
                  <li><strong>Live</strong> (top right): stream sliders, test values and a MIDI input for streams</li>
                  <li>Alt is Option on a Mac. No shortcut uses Ctrl/Cmd letters or function keys.</li>
                </ul>
                <p className="muted">Entries marked n/a are not part of this app: Csound and OSC are left out. Tools that read a file ask you to choose it the first time; it is then kept with the project.</p>
              </div>
            )
          ) : (
            <>
              <h2 className={entry.kind === 'function' ? 'mono' : ''}>{entry.name}</h2>
              {entry.kind === 'function' && !works(entry.name) && <p className="help-na">Not available in this app: Csound and OSC are left out.</p>}
              {entry.signatures.map((s) => <pre key={s} className="help-sig">{s}</pre>)}
              {entry.paragraphs.map((p, i) => <p key={i} className="help-para">{linkify(p)}</p>)}
              {entry.examples.length > 0 && <h3>Examples</h3>}
              {entry.examples.map((ex, i) => {
                const key = `${i}`;
                const r = results[key];
                return (
                  <div key={key} id={`help-ex-${ex.n}`} className="help-example">
                    <div className="help-example-head">
                      <span className="muted">Example {ex.n}</span>
                      <span className="spacer" />
                      <button onClick={() => setResults((rs) => ({ ...rs, [key]: run(ex.expr) }))}>Run</button>
                      <button onClick={() => copy(ex.expr)}>Copy</button>
                    </div>
                    <pre className="mono">{ex.expr}</pre>
                    {r?.plot && <div className="help-plot"><LineCanvas lines={r.plot} height={150} ariaLabel={`Plot of example ${ex.n}`} /></div>}
                    {r && <pre className={`help-result mono ${r.error ? 'error-text' : ''}`}>{r.out}</pre>}
                  </div>
                );
              })}
            </>
          )}
        </article>
      </div>
    </div>
  );
}
