import type { Config } from '@duckduckgo/autoconsent';
import { isSiteEnabled } from './allowlist';
import { getRegistrableDomain } from '../shared/domain';
import { siteLevelOf } from '../shared/levels';
import type { Settings } from '../shared/settings';

/** Messages between our consent content script and the background are wrapped in this namespace. */
export const CONSENT_NS = 'consent';

/** Autoconsent settings: answer "Reject all" on known consent popups, no prompts, quiet logs. */
export function consentConfig(enabled: boolean): Config {
  return {
    enabled,
    autoAction: 'optOut',
    disabledCmps: [] as string[],
    enablePrehide: true,
    enableCosmeticRules: true,
    enableGeneratedRules: true,
    detectRetries: 20,
    isMainWorld: false,
    prehideTimeout: 2000,
    // Heuristics only ever press a button whose text reads as "reject"; never "accept" or "OK".
    enableHeuristicDetection: true,
    enablePopupMutationObserver: false,
    heuristicMode: 'reject',
    heuristicPopupSearchTimeout: 3000,
    enableHeuristicHitTest: true,
    performanceLoggingEnabled: false,
    visualTest: false,
    logs: { lifecycle: false, rulesteps: false, detectionsteps: false, evals: false, errors: false, messages: false, waits: false },
  };
}

/** Rejection runs only where the user would expect the extension to act on the page. */
export function consentEnabledFor(s: Settings, url: string): boolean {
  if (!s.protectionEnabled || !s.cookieAutoReject) return false;
  const domain = getRegistrableDomain(url);
  if (domain === null) return false;
  return isSiteEnabled(s, domain) && siteLevelOf(s, domain) !== 'relaxed';
}

export interface ConsentDeps {
  loadSettings: () => Promise<Settings>;
  /** The rule bundle for one frame (`{ autoconsent, compact }`), already filtered for its URL. */
  rulesFor: (url: string, mainFrame: boolean) => Promise<unknown>;
  /** Runs one of autoconsent's bundled snippet functions in the page's main world; unknown ids reject. */
  runSnippet: (tabId: number, frameId: number, snippetId: string) => Promise<unknown>;
  sendToFrame: (tabId: number, frameId: number, msg: unknown) => Promise<unknown>;
  runtimeId: string;
}

type Sender = Pick<chrome.runtime.MessageSender, 'id' | 'tab' | 'frameId' | 'url' | 'origin'>;

/**
 * Background side of autoconsent. Returns a promise for consent messages from our own content
 * scripts in web pages, and undefined for anything else so other handlers can take it.
 */
export function createConsentHandler(deps: ConsentDeps): (message: unknown, sender: Sender) => Promise<void> | undefined {
  return (message, sender) => {
    if (typeof message !== 'object' || message === null || (message as { ns?: unknown }).ns !== CONSENT_NS) return undefined;
    const tabId = sender.tab?.id;
    const frameId = sender.frameId ?? 0;
    // Only our own content scripts, running in a tab, may use this channel.
    if (sender.id !== deps.runtimeId || tabId === undefined || tabId < 0) return Promise.resolve();
    const msg = (message as { msg?: unknown }).msg as { type?: unknown; id?: unknown; snippetId?: unknown; url?: unknown } | undefined;
    if (!msg || typeof msg.type !== 'string') return Promise.resolve();
    const url = sender.url || (sender.origin ? `${sender.origin}/` : '');

    if (msg.type === 'init') {
      return (async () => {
        const enabled = consentEnabledFor(await deps.loadSettings(), url);
        const rules = enabled ? await deps.rulesFor(url, frameId === 0) : { autoconsent: [] };
        await deps.sendToFrame(tabId, frameId, { ns: CONSENT_NS, msg: { type: 'initResp', rules, config: consentConfig(enabled) } });
      })();
    }
    if (msg.type === 'eval') {
      if (typeof msg.id !== 'string' || typeof msg.snippetId !== 'string') return Promise.resolve();
      const { id, snippetId } = msg;
      return (async () => {
        let result: unknown = false;
        try {
          result = await deps.runSnippet(tabId, frameId, snippetId);
        } catch {
          result = false; // unknown snippet or frame gone: the rule step simply fails
        }
        await deps.sendToFrame(tabId, frameId, { ns: CONSENT_NS, msg: { type: 'evalResp', id, result } });
      })();
    }
    // Detection/result reports need no answer.
    return Promise.resolve();
  };
}
