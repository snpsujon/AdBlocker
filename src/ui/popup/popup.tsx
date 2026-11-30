import { createRoot } from 'react-dom/client';
import type { PopupState } from '../../shared/messages';
import { PopupApp } from './PopupApp';

/**
 * Dev-only screenshot states (`popup.html?preview=blocking`), used by `pnpm smoke`.
 * Development builds only: the whole branch is compiled out of production builds.
 */
function previewState(): { state: PopupState; tabId: number | null } | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  const name = new URLSearchParams(location.search).get('preview');
  if (!name) return undefined;
  const base: PopupState = {
    domain: 'youtube.com', siteEnabled: true, siteLevel: 'standard', protectionEnabled: true,
    pageBlocked: 37, totalBlocked: 12480, theme: 'system', warnings: [],
  };
  const states: Record<string, PopupState> = {
    blocking: base,
    paused: { ...base, siteEnabled: false, pageBlocked: 0 },
    off: { ...base, protectionEnabled: false, pageBlocked: 0 },
    unavailable: { ...base, domain: null, pageBlocked: 0 },
    strict: { ...base, siteLevel: 'strict' },
    warning: { ...base, warnings: ['Tracking protection was turned off: Chrome’s rule limit was reached'] },
  };
  const state = states[name];
  return state ? { state, tabId: state.domain ? 1 : null } : undefined;
}

createRoot(document.getElementById('root')!).render(<PopupApp preview={previewState()} />);
