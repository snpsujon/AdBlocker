import { useEffect, useState } from 'react';
import { syncRules, type RulesSync } from '../logic';
import type { TabProps } from './types';

const EXAMPLES = [
  '||ads.example.com^        block a domain and its subdomains',
  '@@||example.com^          never block this domain',
  'example.com##.banner      hide an element on a site',
  '##.sponsored              hide an element everywhere',
].join('\n');

export function CustomRules({ settings, busy, save, ruleErrors }: TabProps) {
  const [sync, setSync] = useState<RulesSync>({ text: settings.customRules, base: settings.customRules, external: false });
  // I2: stored rules can change while this tab is open (element picker, another options tab).
  useEffect(() => setSync((cur) => syncRules(cur, settings.customRules)), [settings.customRules]);
  const { text, external } = sync;
  const setText = (t: string): void => setSync((cur) => ({ ...cur, text: t }));
  const dirty = text !== settings.customRules;

  return (
    <section>
      <h2>Custom rules</h2>
      <p className="hint">One rule per line. Lines starting with ! are comments.</p>
      <label htmlFor="rules" className="sr-only">Custom rules</label>
      <textarea
        id="rules"
        className="rules"
        spellCheck={false}
        value={text}
        placeholder="||ads.example.com^"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="add-row">
        <button type="button" className="btn primary" disabled={busy || !dirty} onClick={() => void save({ customRules: text })}>
          Save
        </button>
        <span className="hint" role="status">{dirty ? 'Unsaved changes' : 'Saved'}</span>
      </div>
      {external ? (
        <p className="notice" role="status">
          Rules were changed elsewhere — reload to see them.{' '}
          <button
            type="button"
            className="btn"
            onClick={() => setSync({ text: settings.customRules, base: settings.customRules, external: false })}
          >
            Reload rules
          </button>
        </p>
      ) : null}
      {ruleErrors.length > 0 ? (
        <ul className="rule-errors" role="alert">
          {ruleErrors.map((e) => (
            <li key={`${e.line}:${e.message}`}>Line {e.line}: {e.message}</li>
          ))}
        </ul>
      ) : null}
      <h3>Examples</h3>
      <pre className="examples">{EXAMPLES}</pre>
    </section>
  );
}
