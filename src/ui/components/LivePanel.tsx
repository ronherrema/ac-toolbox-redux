import { useEffect, useState } from 'react';
import { Ctx, evalAll, formatError, newLive, print, SLIDERS, TEST_VALUES, type Environment } from '../../engine/index.js';
import { listenControllers, listInputs, midiSupported, requestAccess, type PortInfo } from '../../io/webmidi.js';

interface Props {
  env: Environment;
  onClose: () => void;
  notify: (s: string) => void;
}

const INPUT_KEY = 'data-sections.midi-input';

/**
 * Live input for streams: the stream sliders (slider-value), the test values
 * (test-value) and a MIDI input whose controllers external-value reads.
 */
export function LivePanel({ env, onClose, notify }: Props) {
  const live = (env.live ??= newLive());
  const [, setV] = useState(0);
  const bump = () => setV((v) => v + 1);
  const [inputs, setInputs] = useState<PortInfo[]>([]);
  const [inputId, setInputId] = useState<string>(() => { try { return localStorage.getItem(INPUT_KEY) ?? ''; } catch { return ''; } });
  const [texts, setTexts] = useState<string[]>(() => live.test.map((v) => print(v)));
  const [lastCC, setLastCC] = useState('');

  useEffect(() => {
    if (!inputId || !midiSupported()) return;
    let on = true;
    requestAccess().then(() => {
      if (!on) return;
      setInputs(listInputs());
      listenControllers(inputId, (ch, cc, value) => {
        live.cc[cc] = value;
        live.ccByChannel[ch] = value;
        setLastCC(`controller ${cc} = ${value} (channel ${ch})`);
      });
    }).catch((e) => notify(e instanceof Error ? e.message : String(e)));
    return () => { on = false; listenControllers(undefined, () => {}); };
  }, [inputId]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async () => {
    try { await requestAccess(); const ins = listInputs(); setInputs(ins); if (!ins.length) notify('No MIDI inputs found.'); } catch (e) { notify(e instanceof Error ? e.message : String(e)); }
  };

  const send = (i: number) => {
    const text = texts[i]?.trim() || '0';
    try {
      live.test[i] = evalAll(text, new Ctx(env));
      notify(`Test value ${i} = ${text}`);
    } catch (e) { notify(`Test value ${i}: ${formatError(e, text)}`); }
    bump();
  };

  return (
    <aside className="live-panel" aria-label="Live input for streams">
      <div className="live-head">
        <h2>Live input</h2>
        <span className="muted small">read by streams while they play</span>
        <span className="spacer" />
        <button className="quiet" onClick={onClose} aria-label="Close live input">×</button>
      </div>
      <div className="live-body">
        <section>
          <h3>Stream sliders <span className="muted small">(slider-value n low high)</span></h3>
          <div className="sliders">
            {Array.from({ length: SLIDERS }, (_, k) => k + 1).map((i) => (
              <label key={i} className="slider">
                <span className="mono">{i}</span>
                <input type="range" min={0} max={1000} value={Math.round(live.sliders[i] * 1000)}
                  onChange={(e) => { live.sliders[i] = Number(e.target.value) / 1000; bump(); }} aria-label={`Stream slider ${i}`} />
                <span className="mono small">{live.sliders[i].toFixed(2)}</span>
              </label>
            ))}
          </div>
        </section>
        <section>
          <h3>Test values <span className="muted small">(test-value n); a number, list or generator</span></h3>
          <div className="test-values">
            {Array.from({ length: TEST_VALUES }, (_, k) => k + 1).map((i) => (
              <form key={i} className="test-value" onSubmit={(e) => { e.preventDefault(); send(i); }}>
                <span className="mono">{i}</span>
                <input className="mono" value={texts[i] ?? ''} onChange={(e) => setTexts((t) => { const n = [...t]; n[i] = e.target.value; return n; })} aria-label={`Test value ${i}`} />
                <button type="submit">Send</button>
              </form>
            ))}
          </div>
        </section>
        <section>
          <h3>MIDI input <span className="muted small">(external-value n low high)</span></h3>
          {inputs.length === 0 && <button onClick={connect}>List MIDI inputs</button>}
          {inputs.length > 0 && (
            <select value={inputId} onChange={(e) => { setInputId(e.target.value); try { localStorage.setItem(INPUT_KEY, e.target.value); } catch { /* private mode */ } }} aria-label="MIDI input">
              <option value="">No input</option>
              {inputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <label className="inline">
            external-value reads
            <select value={live.ccMode} onChange={(e) => { live.ccMode = e.target.value as 'numbers' | 'channels'; bump(); }}>
              <option value="numbers">controller numbers</option>
              <option value="channels">channels (any controller)</option>
            </select>
          </label>
          <p className="muted small">{lastCC || 'No controller received yet.'}</p>
        </section>
      </div>
    </aside>
  );
}
