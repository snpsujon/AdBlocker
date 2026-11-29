import { TsWebExtension, type Message } from '@adguard/tswebextension/mv3';
import { bootstrap } from './bootstrap';
import { EngineController } from './engine';
import { StatsTracker, applyBadgeSetting, makeIsAllowRule } from './stats';
import { loadSettings, saveSettings } from './storage';
import { createRouter } from './router';
import { createSettingsMutator } from './mutator';
import { createPicker } from './picker';
import type { Settings } from '../shared/settings';

const engine = new TsWebExtension('/web-accessible-resources/redirects');
const controller = new EngineController(engine);
const handleEngineMessage = engine.getMessageHandler();

// --- Stats ---------------------------------------------------------------
let staticAllowIds: Record<string, number[]> = {};
let dynamicAllowIds = new Set<number>();
let sessionAllowIds = new Set<number>();
let isAllowRule = makeIsAllowRule(staticAllowIds, dynamicAllowIds, sessionAllowIds);
const rebuildIsAllowRule = () => { isAllowRule = makeIsAllowRule(staticAllowIds, dynamicAllowIds, sessionAllowIds); };

const STATS_KEY = 'stats';
const baselineKey = (tabId: number) => `tabBaseline:${tabId}`;
const tracker = new StatsTracker({
  // Chrome names the list `rulesMatchedInfo`; the tracker's interface calls it `rulesInfo`.
  getMatchedRules: async (f) => ({
    rulesInfo: (await chrome.declarativeNetRequest.getMatchedRules(f)).rulesMatchedInfo,
  }),
  isAllowRule: (rulesetId, ruleId) => isAllowRule(rulesetId, ruleId),
  storage: {
    get: async () => (await chrome.storage.local.get(STATS_KEY))[STATS_KEY] as { total: number; lastPoll: number } | undefined,
    set: (v) => chrome.storage.local.set({ [STATS_KEY]: v }),
  },
  baselines: {
    get: async (tabId) => (await chrome.storage.session.get(baselineKey(tabId)))[baselineKey(tabId)] as number | undefined,
    set: (tabId, ts) => chrome.storage.session.set({ [baselineKey(tabId)]: ts }),
  },
  now: () => Date.now(),
  ready: () => allowIdsReady,
});

const loadStaticAllowIds = async () => {
  try {
    const res = await fetch(chrome.runtime.getURL('filters/allow-ids.json')); // local extension file
    staticAllowIds = (await res.json()) as Record<string, number[]>;
    rebuildIsAllowRule();
  } catch (e) {
    console.error('[stats] failed to load allow-ids.json:', e);
  }
};

const refreshDynamicAllowIds = async () => {
  try {
    const isAllow = (r: chrome.declarativeNetRequest.Rule) =>
      r.action.type === 'allow' || r.action.type === 'allowAllRequests';
    dynamicAllowIds = new Set((await chrome.declarativeNetRequest.getDynamicRules()).filter(isAllow).map((r) => r.id));
    sessionAllowIds = new Set((await chrome.declarativeNetRequest.getSessionRules()).filter(isAllow).map((r) => r.id));
    rebuildIsAllowRule();
  } catch (e) {
    console.error('[stats] failed to read dynamic/session rules:', e);
  }
};

// Static ids + first dynamic/session refresh; stats paths await this so allow matches are never counted as blocks.
const allowIdsReady: Promise<void> = Promise.all([loadStaticAllowIds(), refreshDynamicAllowIds()]).then(() => undefined);

const applyAndRefresh = async (settings: Settings) => {
  const issues = await controller.apply(settings);
  await refreshDynamicAllowIds();
  return issues;
};

// All registered synchronously at top level so events that wake the worker are not lost.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'stats') void tracker.poll();
});
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId === 0) tracker.onNavigate(d.tabId, d.timeStamp).catch((e: unknown) => console.error('[stats] onNavigate failed:', e));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(baselineKey(tabId)).catch((e: unknown) => console.error('[stats] baseline cleanup failed:', e));
});

// Read-only debugging hooks (used by scripts/smoke.ts via the worker console).
Object.defineProperties(self, {
  __lastIssues: { get: () => controller.lastIssues },
  __engineReady: { get: () => controller.ready },
});

// One serialised write path shared by the router and the element picker (no lost updates).
const mutator = createSettingsMutator({
  loadSettings,
  saveSettings,
  apply: applyAndRefresh,
  afterApply: applyBadgeSetting,
});
const picker = createPicker({ mutate: mutator.mutate, openAssistant: (tabId) => engine.openAssistant(tabId) });

engine.onAssistantCreateRule.subscribe((rule) => {
  controller.ready
    .then(() => picker.onPickerRule(rule))
    .catch((e: unknown) => console.error('[picker] failed to save picked rule:', e));
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'block-element', title: 'Block this element', contexts: ['all'] }, () => {
    if (chrome.runtime.lastError) console.error('[picker] context menu failed:', chrome.runtime.lastError.message);
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'block-element' || tab?.id === undefined) return;
  controller.ready
    .then(() => picker.startPicker(tab.id as number))
    .catch((e: unknown) => console.error('[picker] failed to open picker:', e));
});

const router = createRouter({
  ready: controller.ready,
  loadSettings,
  saveSettings,
  apply: applyAndRefresh,
  getIssues: () => controller.lastIssues,
  pageCount: (tabId) => tracker.pageCount(tabId),
  total: () => tracker.total(),
  applyBadge: applyBadgeSetting,
  mutator,
  startPicker: picker.startPicker,
  isTrustedSender: (sender) => sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL('')),
});

// Registered synchronously at top level so messages that wake the worker are not lost.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const r = router(message, sender);
  if (r) {
    r.then(sendResponse, (e: unknown) => {
      console.error('[background] app message failed:', e);
      sendResponse({ error: e instanceof Error ? e.message : String(e) });
    });
    return true;
  }
  controller.ready
    .then(() => handleEngineMessage(message as Message, sender as Parameters<typeof handleEngineMessage>[1]))
    .then(sendResponse, (e: unknown) => {
      console.error('[background] message handling failed:', e);
      sendResponse(undefined);
    });
  return true;
});

// Every worker boot, not just onInstalled: MV3 workers are terminated and restarted constantly.
chrome.alarms
  .get('stats')
  .then((a) => (a ? undefined : chrome.alarms.create('stats', { periodInMinutes: 1 })))
  .catch((e: unknown) => console.error('[stats] alarm setup failed:', e));
loadSettings().then(applyBadgeSetting).catch((e: unknown) => console.error('[stats] badge init failed:', e));

bootstrap({ controller: { apply: applyAndRefresh }, loadSettings })
  .catch((e: unknown) => console.error('[background] bootstrap failed:', e));
