import { useCallback, useEffect, useState } from 'react';
import { EXTENSION_NAME } from '../../shared/brand';
import { sendApp, type PopupState, type UpdateResult } from '../../shared/messages';
import { applyTheme } from '../theme';

const ERROR_TEXT = 'Something went wrong — try reopening';

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3Z" />
      <path fill="none" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}

function Header() {
  return (
    <div className="header">
      <Logo />
      <h1 className="name">{EXTENSION_NAME}</h1>
      <button type="button" className="icon-btn" aria-label="Settings" title="Settings" onClick={() => void chrome.runtime.openOptionsPage()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
        </svg>
      </button>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="popup" aria-busy="true">
      <Header />
      <div className="skeleton sk-domain" />
      <div className="skeleton sk-stats" />
      <div className="skeleton sk-toggle" />
      <div className="skeleton sk-action" />
      <div className="skeleton sk-row" />
    </div>
  );
}

export function PopupApp() {
  const [state, setState] = useState<PopupState | null>(null);
  const [tabId, setTabId] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const id = tab?.id ?? -1;
        const s = await sendApp<PopupState>({ ns: 'app', type: 'getPopupState', tabId: id, url: tab?.url ?? '' });
        if (cancelled) return;
        applyTheme(s.theme);
        setTabId(tab?.id ?? null);
        setState(s);
      } catch {
        if (!cancelled) {
          setError(true);
          setState({ domain: null, siteEnabled: true, protectionEnabled: true, pageBlocked: 0, totalBlocked: 0, theme: 'system' });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleSite = useCallback(async () => {
    if (!state || state.domain === null || busy) return;
    setBusy(true);
    try {
      const enabled = !state.siteEnabled;
      await sendApp<UpdateResult>({ ns: 'app', type: 'setSiteEnabled', domain: state.domain, enabled });
      setState({ ...state, siteEnabled: enabled });
      if (tabId !== null) await chrome.tabs.reload(tabId);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }, [state, tabId, busy]);

  const toggleProtection = useCallback(async () => {
    if (!state || busy) return;
    setBusy(true);
    try {
      const protectionEnabled = !state.protectionEnabled;
      await sendApp<UpdateResult>({ ns: 'app', type: 'updateSettings', patch: { protectionEnabled } });
      setState({ ...state, protectionEnabled });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }, [state, busy]);

  const pickElement = useCallback(async () => {
    if (tabId === null) return;
    try {
      await sendApp<{ ok: true }>({ ns: 'app', type: 'openPicker', tabId });
      window.close();
    } catch {
      setError(true);
    }
  }, [tabId]);

  if (!state) return <Skeleton />;
  const unavailable = state.domain === null;

  return (
    <div className="popup">
      <Header />
      <div className="domain">{unavailable ? 'Not available on this page' : state.domain}</div>
      <div className="stats">
        <div className="stat">
          <span className="num">{state.pageBlocked.toLocaleString()}</span>
          <span className="label">blocked on this page</span>
        </div>
        <div className="stat secondary">
          <span className="num">{state.totalBlocked.toLocaleString()}</span>
          <span className="label">blocked total</span>
        </div>
      </div>
      <button
        type="button"
        className={`site-toggle${state.siteEnabled ? '' : ' off'}`}
        aria-pressed={state.siteEnabled}
        disabled={unavailable || busy}
        onClick={() => void toggleSite()}
      >
        <span className="dot" aria-hidden="true" />
        {unavailable ? 'Unavailable on this page' : state.siteEnabled ? 'Blocking on this site' : 'Paused on this site'}
      </button>
      <button type="button" className="action" disabled={unavailable || tabId === null} onClick={() => void pickElement()}>
        Block an element
      </button>
      <div className="row">
        <span id="global-label">Global protection</span>
        <button type="button" className="switch" aria-labelledby="global-label" aria-pressed={state.protectionEnabled} disabled={busy} onClick={() => void toggleProtection()}>
          {state.protectionEnabled ? 'ON' : 'OFF'}
        </button>
      </div>
      {error && <p className="error" role="alert">{ERROR_TEXT}</p>}
    </div>
  );
}
