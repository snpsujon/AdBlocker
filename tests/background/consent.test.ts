import { CONSENT_NS, consentEnabledFor, createConsentHandler } from '../../src/background/consent';
import { mergeSettings, type Settings } from '../../src/shared/settings';

const page = 'https://www.news.com/article';

describe('consentEnabledFor', () => {
  test.each<[string, Partial<Settings>, string, boolean]>([
    ['on by default', {}, page, true],
    ['switch off', { cookieAutoReject: false }, page, false],
    ['protection off', { protectionEnabled: false }, page, false],
    ['site paused', { allowlist: ['news.com'] }, page, false],
    ['relaxed site', { siteLevels: { 'news.com': 'relaxed' } }, page, false],
    ['strict site', { siteLevels: { 'news.com': 'strict' } }, page, true],
    ['not a web page', {}, 'chrome://settings', false],
  ])('%s', (_n, s, url, want) => expect(consentEnabledFor(mergeSettings(s), url)).toBe(want));
});

function setup(settings: Partial<Settings> = {}) {
  const sent: { tabId: number; frameId: number; msg: any }[] = [];
  const runSnippet = vi.fn(async (_t: number, _f: number, id: string) => {
    if (id !== 'EVAL_OK') throw new Error('unknown snippet');
    return true;
  });
  const rulesFor = vi.fn(async () => ({ autoconsent: [], compact: { v: 1 } }));
  const handle = createConsentHandler({
    loadSettings: async () => mergeSettings(settings),
    rulesFor,
    runSnippet,
    sendToFrame: async (tabId, frameId, wrapped: any) => { expect(wrapped.ns).toBe(CONSENT_NS); sent.push({ tabId, frameId, msg: wrapped.msg }); },
    runtimeId: 'me',
  });
  const from = { id: 'me', tab: { id: 7 } as chrome.tabs.Tab, frameId: 3, url: page };
  return { handle, sent, runSnippet, rulesFor, from };
}
const wrap = (msg: unknown) => ({ ns: CONSENT_NS, msg });

test('init answers the same frame with rules and an enabled opt-out config', async () => {
  const { handle, sent, rulesFor, from } = setup();
  await handle(wrap({ type: 'init', url: page }), from);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ tabId: 7, frameId: 3, msg: { type: 'initResp', config: { enabled: true, autoAction: 'optOut', heuristicMode: 'reject' } } });
  expect(rulesFor).toHaveBeenCalledWith(page, false);
});

test('init on a paused site answers disabled without loading rules', async () => {
  const { handle, sent, rulesFor, from } = setup({ allowlist: ['news.com'] });
  await handle(wrap({ type: 'init', url: page }), from);
  expect(sent[0].msg.config.enabled).toBe(false);
  expect(rulesFor).not.toHaveBeenCalled();
});

test('eval runs only a named bundled snippet and echoes the id; unknown snippets answer false', async () => {
  const { handle, sent, runSnippet, from } = setup();
  await handle(wrap({ type: 'eval', id: 'a', code: 'ignored', snippetId: 'EVAL_OK' }), from);
  await handle(wrap({ type: 'eval', id: 'b', code: 'alert(1)', snippetId: 'nope' }), from);
  expect(runSnippet).toHaveBeenNthCalledWith(1, 7, 3, 'EVAL_OK');
  expect(sent.map((s) => s.msg)).toEqual([
    { type: 'evalResp', id: 'a', result: true },
    { type: 'evalResp', id: 'b', result: false },
  ]);
});

test('eval without a snippet id never runs anything', async () => {
  const { handle, sent, runSnippet, from } = setup();
  await handle(wrap({ type: 'eval', id: 'a', code: 'alert(1)' }), from);
  expect(runSnippet).not.toHaveBeenCalled();
  expect(sent).toHaveLength(0);
});

test('ignores other messages and refuses senders that are not our content scripts', async () => {
  const { handle, sent, from } = setup();
  expect(handle({ type: 'init' }, from)).toBeUndefined();
  expect(handle({ ns: 'app', type: 'getStatus' }, from)).toBeUndefined();
  await handle(wrap({ type: 'init', url: page }), { ...from, id: 'other' });
  await handle(wrap({ type: 'init', url: page }), { ...from, tab: undefined });
  expect(sent).toHaveLength(0);
});
