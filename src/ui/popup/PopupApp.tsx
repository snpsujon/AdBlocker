import { useCallback, useEffect, useState } from 'react';
import { EXTENSION_NAME, SOURCE_URL } from '../../shared/brand';
import { LEVEL_CHOICES, LEVEL_TEXT, type LevelChoice } from '../../shared/levels';
import { sendApp, type PopupState, type UpdateResult } from '../../shared/messages';
import { Mark } from '../Mark';
import { applyTheme } from '../theme';
import { siteToggleView, type SiteTone } from './siteToggle';
import { brokenSiteReportUrl } from './report';

const ERROR_TEXT = 'Something went wrong — try reopening';
const RELOAD_TEXT = 'Saved — reload the page to apply';

function Header() {
  return (
    <div className="header">
      <h1 className="wordmark">
        <Mark size={20} />
        {EXTENSION_NAME}
      </h1>
      <button type="button" className="icon-btn" aria-label="Settings" title="Settings" onClick={() => void chrome.runtime.openOptionsPage()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
      <div className="sk-hero">
        <div className="skeleton sk-domain" />
        <div className="skeleton sk-count" />
        <div className="skeleton sk-label" />
        <div className="skeleton sk-total" />
      </div>
      <div className="skeleton sk-toggle" />
      <div className="skeleton sk-row" />
    </div>
  );
}

/** Presentation of the site toggle: names the domain where siteToggleView says "this site". */
function SiteToggleLabel({ tone, label, domain }: { tone: SiteTone; label: string; domain: string | null }) {
  if (domain && tone === 'on') {
    return (
      <>
        <span className="st-main">Blocking on <span className="st-domain">{domain}</span></span>
        <span className="st-sub">Click to pause on this site</span>
      </>
    );
  }
  if (domain && tone === 'paused') {
    return (
      <>
        <span className="st-main">Paused on <span className="st-domain">{domain}</span></span>
        <span className="st-sub">Click to resume</span>
      </>
    );
  }
  return <span className="st-main">{label}</span>;
}

function Crosshair() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="3.75" y="3.75" width="8.5" height="8.5" rx="1" />
      <path d="M8 0.5v3.25M8 12.25v3.25M0.5 8h3.25M12.25 8h3.25" />
    </svg>
  );
}

interface Props {
  /** Dev-only screenshot mode (popup.html?preview=...): render this state, never talk to the worker. */
  preview?: { state: PopupState; tabId: number | null };
}

export function PopupApp({ preview }: Props = {}) {
  const [state, setState] = useState<PopupState | null>(preview?.state ?? null);
  const [tabId, setTabId] = useState<number | null>(preview?.tabId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (preview) return;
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
          setError(ERROR_TEXT);
          setLoadFailed(true);
          setState({ domain: null, siteEnabled: true, siteLevel: 'standard', protectionEnabled: true, pageBlocked: 0, totalBlocked: 0, theme: 'system', warnings: [] });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preview]);

  const toggleSite = useCallback(async () => {
    if (!state || state.domain === null || busy) return;
    setError(null);
    setBusy(true);
    let saved = false;
    try {
      const enabled = !state.siteEnabled;
      await sendApp<UpdateResult>({ ns: 'app', type: 'setSiteEnabled', domain: state.domain, enabled });
      saved = true;
      setState({ ...state, siteEnabled: enabled });
      if (tabId !== null) await chrome.tabs.reload(tabId);
    } catch {
      setError(saved ? RELOAD_TEXT : ERROR_TEXT);
    } finally {
      setBusy(false);
    }
  }, [state, tabId, busy]);

  const toggleProtection = useCallback(async () => {
    if (!state || busy) return;
    setError(null);
    setBusy(true);
    try {
      const protectionEnabled = !state.protectionEnabled;
      await sendApp<UpdateResult>({ ns: 'app', type: 'updateSettings', patch: { protectionEnabled } });
      setState({ ...state, protectionEnabled });
    } catch {
      setError(ERROR_TEXT);
    } finally {
      setBusy(false);
    }
  }, [state, busy]);

  const changeLevel = useCallback(async (level: LevelChoice) => {
    if (!state || state.domain === null || busy || level === state.siteLevel) return;
    setError(null);
    setBusy(true);
    let saved = false;
    try {
      await sendApp<UpdateResult>({ ns: 'app', type: 'setSiteLevel', domain: state.domain, level });
      saved = true;
      setState({ ...state, siteLevel: level });
      if (tabId !== null) await chrome.tabs.reload(tabId);
    } catch {
      setError(saved ? RELOAD_TEXT : ERROR_TEXT);
    } finally {
      setBusy(false);
    }
  }, [state, tabId, busy]);

  const reportUrl = state && state.domain !== null && !preview
    ? brokenSiteReportUrl(SOURCE_URL, {
        domain: state.domain,
        version: chrome.runtime.getManifest().version,
        level: state.siteLevel,
        siteEnabled: state.siteEnabled,
      })
    : null;

  const pickElement = useCallback(async () => {
    if (tabId === null || busy) return;
    setError(null);
    setBusy(true);
    try {
      await sendApp<{ ok: true }>({ ns: 'app', type: 'openPicker', tabId });
      window.close();
    } catch {
      setError(ERROR_TEXT);
    } finally {
      setBusy(false);
    }
  }, [tabId, busy]);

  if (!state) return <Skeleton />;
  const unavailable = state.domain === null;
  const view = siteToggleView(state);

  return (
    <div className="popup">
      <Header />
      <div className="stats">
        <div className="domain">{unavailable ? 'Not available on this page' : state.domain}</div>
        <span className={`count${view.tone === 'off' || view.tone === 'unavailable' ? ' idle' : ''}`}>{state.pageBlocked.toLocaleString()}</span>
        <div className="count-label caps">
          <span className={`lamp${view.tone === 'on' ? ' on' : ''}`} aria-hidden="true" />
          Blocked on this page
        </div>
        <p className="total">
          <span className="n">{state.totalBlocked.toLocaleString()}</span> blocked since install
        </p>
      </div>
      <button
        type="button"
        className={`site-toggle ${view.tone}`}
        aria-pressed={view.tone === 'on'}
        disabled={view.disabled || busy}
        onClick={() => void toggleSite()}
      >
        <SiteToggleLabel tone={view.tone} label={view.label} domain={state.domain} />
      </button>
      {view.tone === 'on' ? (
        <div className="levels">
          <div className="seg" role="radiogroup" aria-label="Blocking strength on this site">
            {LEVEL_CHOICES.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={state.siteLevel === l}
                className="seg-btn"
                disabled={busy}
                onClick={() => void changeLevel(l)}
              >
                {LEVEL_TEXT[l].label}
              </button>
            ))}
          </div>
          <p className="seg-desc">{LEVEL_TEXT[state.siteLevel].description}</p>
        </div>
      ) : null}
      <div className="row">
        <button type="button" className="action" disabled={view.disabled || tabId === null || busy} onClick={() => void pickElement()}>
          <Crosshair />
          Block an element
        </button>
        <button type="button" className="switch" aria-labelledby="global-label" aria-pressed={state.protectionEnabled} disabled={busy || loadFailed} onClick={() => void toggleProtection()}>
          <span id="global-label" className="sw-label">Global protection</span>
          <span className="sw-track" aria-hidden="true"><span className="sw-knob" /></span>
        </button>
      </div>
      {state.warnings.map((w) => (
        <p key={w} className="warning" role="status">{w}</p>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
      {reportUrl ? (
        <button type="button" className="report" onClick={() => { void chrome.tabs.create({ url: reportUrl }); window.close(); }}>
          Site broken or ads showing? Report it
        </button>
      ) : null}
    </div>
  );
}
