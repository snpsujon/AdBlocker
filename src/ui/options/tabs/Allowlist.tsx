import { useState } from 'react';
import { LEVEL_TEXT } from '../../../shared/levels';
import { normalizeAllowlistInput } from '../logic';
import type { TabProps } from './types';

export function Allowlist({ settings, busy, change }: TabProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function add(): Promise<void> {
    const domain = normalizeAllowlistInput(value);
    if (!domain) {
      setError('Enter a website address like example.com');
      return;
    }
    setError(null);
    if (settings.allowlist.includes(domain)) {
      setValue('');
      return;
    }
    if (await change({ ns: 'app', type: 'setSiteEnabled', domain, enabled: false })) setValue('');
  }

  return (
    <section>
      <h2>Allowlist</h2>
      <p className="hint">Blocking is turned off on these sites.</p>
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label htmlFor="allow-input" className="sr-only">Website to allow</label>
        <input
          id="allow-input"
          className="input"
          type="text"
          placeholder="example.com"
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'allow-error' : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="btn primary" disabled={busy}>Add</button>
      </form>
      {error ? <p id="allow-error" className="error" role="alert">{error}</p> : null}
      {settings.allowlist.length === 0 ? (
        <p className="hint">No allowed sites yet.</p>
      ) : (
        <ul className="card list">
          {settings.allowlist.map((d) => (
            <li key={d} className="list-row">
              <span className="mono">{d}</span>
              <button
                type="button"
                className="btn"
                disabled={busy}
                aria-label={`Remove ${d}`}
                onClick={() => void change({ ns: 'app', type: 'setSiteEnabled', domain: d, enabled: true })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <h2 className="sub-h">Site strength</h2>
      <p className="hint">Sites where you picked Relaxed or Strict in the toolbar popup. Every other site uses Standard.</p>
      {Object.keys(settings.siteLevels).length === 0 ? (
        <p className="hint">No sites changed yet.</p>
      ) : (
        <ul className="card list">
          {Object.keys(settings.siteLevels).sort().map((d) => (
            <li key={d} className="list-row">
              <span><span className="mono">{d}</span> <span className="toggle-desc">· {LEVEL_TEXT[settings.siteLevels[d]].label}</span></span>
              <button
                type="button"
                className="btn"
                disabled={busy}
                aria-label={`Set ${d} back to Standard`}
                onClick={() => void change({ ns: 'app', type: 'setSiteLevel', domain: d, level: 'standard' })}
              >
                Reset
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
