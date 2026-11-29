import { useState } from 'react';
import type { TabProps } from './types';

const EXAMPLES = [
  '||ads.example.com^        block a domain and its subdomains',
  '@@||example.com^          never block this domain',
  'example.com##.banner      hide an element on a site',
  '##.sponsored              hide an element everywhere',
].join('\n');

export function CustomRules({ settings, busy, save, ruleErrors }: TabProps) {
  const [text, setText] = useState(settings.customRules);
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
