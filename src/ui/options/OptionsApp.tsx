import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { EXTENSION_NAME } from '../../shared/brand';
import { sendApp, type AppRequest, type StatusResponse, type UpdateResult } from '../../shared/messages';
import { mergeSettings, type Settings } from '../../shared/settings';
import type { EngineIssue, RuleError } from '../../shared/types';
import { Mark } from '../Mark';
import { applyTheme } from '../theme';
import { TABS, tabFromHash, type TabId } from './logic';
import { About } from './tabs/About';
import { Backup } from './tabs/Backup';
import { Allowlist } from './tabs/Allowlist';
import { CustomRules } from './tabs/CustomRules';
import { Distractions } from './tabs/Distractions';
import { FilterLists } from './tabs/FilterLists';
import { General } from './tabs/General';
import type { TabProps } from './tabs/types';

export function OptionsApp() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [issues, setIssues] = useState<EngineIssue[]>([]);
  const [ruleErrors, setRuleErrors] = useState<RuleError[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [updates, setUpdates] = useState({ available: false, at: null as number | null });
  const [tab, setTab] = useState<TabId>(() => tabFromHash(location.hash));
  const busyRef = useRef(false);

  useEffect(() => {
    const onHash = (): void => setTab(tabFromHash(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [s, status] = await Promise.all([
          sendApp<Settings>({ ns: 'app', type: 'getSettings' }),
          sendApp<StatusResponse>({ ns: 'app', type: 'getStatus' }),
        ]);
        if (cancelled) return;
        setSettings(s);
        setIssues(status.issues);
        setUpdates({ available: status.updatesAvailable, at: status.rulesUpdatedAt });
        applyTheme(s.theme);
      } catch (e) {
        console.error('[options] load failed', e);
        if (!cancelled) setError('Could not load settings — try reopening this page.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // I2: follow changes made elsewhere (popup pause, picker rule, another options tab).
  useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
      if (area !== 'local' || !('settings' in changes)) return;
      const next = mergeSettings(changes.settings.newValue);
      setSettings(next);
      applyTheme(next.theme);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  const send = useCallback(async (req: AppRequest): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await sendApp<UpdateResult>(req);
      setSettings(r.settings);
      setIssues(r.issues);
      setRuleErrors(r.ruleErrors);
      setError(null);
      applyTheme(r.settings.theme);
      return r.ruleErrors.length === 0;
    } catch (e) {
      console.error('[options] save failed', e);
      setError("Couldn't save your change — try again.");
      if (settings) applyTheme(settings.theme);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [settings]);

  const save = useCallback<TabProps['save']>((patch) => send({ ns: 'app', type: 'updateSettings', patch }), [send]);
  const change = useCallback<TabProps['change']>((req) => send(req), [send]);

  function selectTab(id: TabId): void {
    location.hash = id;
    setTab(id);
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>): void {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = i;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    else return;
    e.preventDefault();
    selectTab(TABS[next].id);
    document.getElementById(`tab-${TABS[next].id}`)?.focus();
  }

  const props: TabProps | null = settings ? { settings, busy, save, change, ruleErrors, updatesAvailable: updates.available } : null;

  return (
    <div className="options">
      <aside className="sidebar">
        <h1 className="wordmark brand"><Mark size={20} />{EXTENSION_NAME}</h1>
        <p className="rail-caption caps">Settings</p>
        <div className="tabs" role="tablist" aria-label="Settings sections" aria-orientation="vertical" onKeyDown={onKeyDown}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className="tab"
              onClick={() => selectTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </aside>
      <main className="content">
        {issues.length > 0 ? (
          <div className="banner" role="alert">
            <span className="banner-title caps">Needs attention</span>
            {issues.map((i) => (
              <p key={`${i.kind}:${i.message}`}>
                {i.kind === 'limit' && i.message.startsWith("Chrome's rule limit")
                  ? `${i.message}. Another content blocker may be using Chrome's shared rule space.`
                  : i.kind === 'updates'
                    ? i.message
                    : <>Some rules couldn&apos;t be applied: {i.message}</>}
              </p>
            ))}
          </div>
        ) : null}
        {error ? <p className="error inline-error" role="alert">{error}</p> : null}
        {props ? (
          <>
            <div role="tabpanel" id="panel-general" aria-labelledby="tab-general" hidden={tab !== 'general'}><General {...props} /></div>
            <div role="tabpanel" id="panel-lists" aria-labelledby="tab-lists" hidden={tab !== 'lists'}><FilterLists {...props} /></div>
            <div role="tabpanel" id="panel-distractions" aria-labelledby="tab-distractions" hidden={tab !== 'distractions'}><Distractions {...props} /></div>
            <div role="tabpanel" id="panel-allowlist" aria-labelledby="tab-allowlist" hidden={tab !== 'allowlist'}><Allowlist {...props} /></div>
            <div role="tabpanel" id="panel-rules" aria-labelledby="tab-rules" hidden={tab !== 'rules'}><CustomRules {...props} /></div>
            <div role="tabpanel" id="panel-backup" aria-labelledby="tab-backup" hidden={tab !== 'backup'}><Backup {...props} /></div>
            <div role="tabpanel" id="panel-about" aria-labelledby="tab-about" hidden={tab !== 'about'}><About updatesAvailable={updates.available} updatesEnabled={settings?.ruleUpdatesEnabled === true} updatedAt={updates.at} /></div>
          </>
        ) : error ? null : (
          <div className="skeleton sk-panel" aria-busy="true" />
        )}
      </main>
    </div>
  );
}
