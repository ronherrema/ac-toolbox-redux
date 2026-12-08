import { useEffect, useRef, useState } from 'react';
import {
  conflicts, loadProject, parseProject, ProjectError, PROJECT_EXTENSION, serializeProject, type Environment,
} from '../../engine/index.js';
import { openTextFile, safeFileName, saveTextFile } from '../files.js';

interface Props {
  env: Environment;
  name: string;
  dirty: boolean;
  /** after anything changed the environment or project state */
  onProject: (p: { name: string; dirty: boolean; reset?: boolean }) => void;
  notify: (msg: string) => void;
}

/** Project name, New / Open / Add objects / Save, and the save dialog. */
export function ProjectBar({ env, name, dirty, onProject, notify }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saveName, setSaveName] = useState(name);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const all = [...env.records.values()].map((r) => r.name).sort((a, b) => a.localeCompare(b));

  const askDiscard = (what: string) =>
    !dirty || confirm(`${name} has unsaved changes. ${what} anyway? (Save first to keep them.)`);

  const openSave = () => {
    setSaveName(name);
    setChosen(new Set(all));
    dialog.current?.showModal();
  };

  // Cmd/Ctrl-S opens the save dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); openSave(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const doSave = async () => {
    const pname = saveName.trim() || 'untitled';
    const only = chosen.size === all.length ? undefined : [...chosen];
    const text = serializeProject(env, pname, __APP_VERSION__, only);
    const file = await saveTextFile(text, safeFileName(pname) + PROJECT_EXTENSION, 'AC Toolbox Redux project');
    if (!file) return;
    dialog.current?.close();
    const partial = only ? ` (${only.length} of ${all.length} objects)` : '';
    // Saving a subset does not make the whole open project "saved".
    onProject({ name: only ? name : pname, dirty: only ? dirty : false });
    notify(`Saved ${file}${partial}.`);
  };

  const doOpen = async (mode: 'replace' | 'merge') => {
    if (mode === 'replace' && !askDiscard('Open another project')) return;
    const f = await openTextFile();
    if (!f) return;
    try {
      const proj = parseProject(f.text);
      if (mode === 'merge') {
        const clash = conflicts(env, proj);
        if (clash.length && !confirm(`These objects already exist and will be replaced: ${clash.join(', ')}. Continue?`)) return;
        const r = loadProject(env, proj, 'merge');
        onProject({ name, dirty: true });
        notify(`Added ${r.added.length} object${r.added.length === 1 ? '' : 's'} from ${f.name}${r.replaced.length ? `, replaced ${r.replaced.join(', ')}` : ''}.`);
      } else {
        loadProject(env, proj, 'replace');
        onProject({ name: proj.name, dirty: false, reset: true });
        notify(`Opened ${proj.name}: ${proj.records.length} objects.`);
      }
    } catch (e) {
      notify(e instanceof ProjectError ? e.message : `Could not open ${f.name}: ${String(e)}`);
    }
  };

  const doNew = () => {
    if (!askDiscard('Start a new project')) return;
    loadProject(env, { format: 'data-sections-project', version: 1, app: '', name: 'untitled', savedAt: '', prefs: env.prefs, records: [] }, 'replace');
    onProject({ name: 'untitled', dirty: false, reset: true });
    notify('New project.');
  };

  return (
    <div className="project-bar">
      <span className="project-name" title={dirty ? 'Unsaved changes' : 'Saved'}>
        {name}{dirty && <span className="dirty" aria-label="unsaved changes"> •</span>}
      </span>
      <button onClick={doNew}>New</button>
      <button onClick={() => doOpen('replace')}>Open…</button>
      <button onClick={() => doOpen('merge')} title="Add the objects from a project file to this one">Add from…</button>
      <button onClick={openSave} title="Cmd/Ctrl-S">Save…</button>

      <dialog ref={dialog} className="save-dialog" aria-label="Save project">
        <form method="dialog" onSubmit={(e) => { e.preventDefault(); void doSave(); }}>
          <h2>Save project</h2>
          <label className="stack">
            Project name
            <input value={saveName} onChange={(e) => setSaveName(e.target.value)} autoFocus />
          </label>
          <div className="choose-head">
            <span>Objects to include ({chosen.size} of {all.length})</span>
            <span>
              <button type="button" className="quiet" onClick={() => setChosen(new Set(all))}>All</button>
              <button type="button" className="quiet" onClick={() => setChosen(new Set())}>None</button>
            </span>
          </div>
          <ul className="choose-list">
            {all.map((n) => {
              const r = env.records.get(n.toLowerCase())!;
              return (
                <li key={n}>
                  <label>
                    <input
                      type="checkbox"
                      checked={chosen.has(n)}
                      onChange={(e) => {
                        const next = new Set(chosen);
                        if (e.target.checked) next.add(n); else next.delete(n);
                        setChosen(next);
                      }}
                    />
                    <span className="mono">{n}</span>
                    <span className="badge">{r.type === 'data-section' ? 'section' : r.type}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="dialog-actions">
            <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="primary" disabled={chosen.size === 0}>Save</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
