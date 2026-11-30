// Cookie-consent popups: DuckDuckGo's autoconsent finds known consent dialogs and answers them with
// "Reject all". Messages to and from the background are wrapped as { ns: 'consent', msg }.
import AutoConsent from '@duckduckgo/autoconsent';

const NS = 'consent';

const consent = new AutoConsent((msg) => chrome.runtime.sendMessage({ ns: NS, msg }).then(() => undefined, () => undefined));

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (typeof message !== 'object' || message === null || (message as { ns?: unknown }).ns !== NS) return undefined;
  void consent.receiveMessageCallback((message as { msg: Parameters<AutoConsent['receiveMessageCallback']>[0] }).msg);
  return undefined;
});
