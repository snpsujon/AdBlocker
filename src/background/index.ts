import { TsWebExtension, type Message } from '@adguard/tswebextension/mv3';
import { bootstrap } from './bootstrap';
import { EngineController } from './engine';
import { loadSettings } from './storage';

const engine = new TsWebExtension('/web-accessible-resources/redirects');
const controller = new EngineController(engine);
const handleEngineMessage = engine.getMessageHandler();

// Read-only debugging hooks (used by scripts/smoke.ts via the worker console).
Object.defineProperties(self, {
  __lastIssues: { get: () => controller.lastIssues },
  __engineReady: { get: () => controller.ready },
});

// Registered synchronously at top level so messages that wake the worker are not lost.
// Task 7 replaces this with a router; for now every message goes to the engine.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  controller.ready
    .then(() => handleEngineMessage(message as Message, sender as Parameters<typeof handleEngineMessage>[1]))
    .then(sendResponse, (e: unknown) => {
      console.error('[background] message handling failed:', e);
      sendResponse(undefined);
    });
  return true;
});

// Every worker boot, not just onInstalled: MV3 workers are terminated and restarted constantly.
bootstrap({ controller, loadSettings }).catch((e: unknown) => console.error('[background] bootstrap failed:', e));
