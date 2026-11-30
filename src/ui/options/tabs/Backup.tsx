import { useEffect, useRef, useState } from 'react';
import { backupFileName, makeBackup } from '../../../shared/backup';
import { sendApp, type StatusResponse, type UpdateResult } from '../../../shared/messages';
import type { RuleError } from '../../../shared/types';
import { Toggle } from '../Toggle';
import type { TabProps } from './types';

export function Backup({ settings, busy, save }: TabProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [ruleErrors, setRuleErrors] = useState<RuleError[]>([]);

  // The background reports why the last sync push failed (e.g. too large); re-check when sync changes.
  useEffect(() => {
    let cancelled = false;
    const check = (): void => {
      sendApp<StatusResponse>({ ns: 'app', type: 'getStatus' })
        .then((s) => { if (!cancelled) setSyncError(s.syncError); })
        .catch(() => undefined);
    };
    check();
    const t = setTimeout(check, 1500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [settings.syncEnabled, settings.customRules]);

  function exportFile(): void {
    const now = new Date();
    const url = URL.createObjectURL(new Blob([makeBackup(settings, now)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFileName(now);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote({ kind: 'ok', text: `Saved ${a.download} to your downloads.` });
  }

  async function importFile(file: File): Promise<void> {
    setNote(null);
    setRuleErrors([]);
    setImporting(true);
    try {
      const text = await file.text();
      // The background parses and checks the file; a bad file comes back as an error message.
      // On success the page picks up the new settings through its storage listener.
      const res = await sendApp<UpdateResult>({ ns: 'app', type: 'importSettings', text });
      setRuleErrors(res.ruleErrors);
      const ok = res.ruleErrors.length === 0;
      setNote(ok
        ? { kind: 'ok', text: `Imported settings from ${file.name}.` }
        : { kind: 'error', text: 'Nothing was imported: the custom rules in this file have errors (listed below).' });
    } catch (e) {
      setNote({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  return (
    <section>
      <h2>Backup &amp; sync</h2>
      <p className="hint">Keep your allowlist, custom rules and choices when you switch computers or reinstall.</p>
      <div className="card">
        <Toggle
          label="Sync across your computers"
          description="Uses your Chrome account's sync storage (Google). Nothing goes to us. Protection on/off stays per computer."
          checked={settings.syncEnabled}
          disabled={busy}
          onChange={(v) => void save({ syncEnabled: v })}
        />
        <div className="toggle-row">
          <div className="toggle-text">
            <span className="toggle-label">Backup file</span>
            <span className="toggle-desc">Export your settings to a file, or restore them from one.</span>
          </div>
          <div className="btn-row">
            <button type="button" className="btn" onClick={exportFile}>Export</button>
            <button type="button" className="btn" disabled={busy || importing} onClick={() => fileInput.current?.click()}>
              Import…
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
              }}
            />
          </div>
        </div>
      </div>
      {settings.syncEnabled && syncError ? <p className="error inline-error" role="alert">{syncError}</p> : null}
      {note ? <p className={note.kind === 'error' ? 'error inline-error' : 'hint'} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p> : null}
      {note?.kind === 'error' && ruleErrors.length > 0 ? (
        <ul className="rule-errors">
          {ruleErrors.map((r) => <li key={`${r.line}:${r.message}`}>Line {r.line}: {r.message}</li>)}
        </ul>
      ) : null}
    </section>
  );
}
