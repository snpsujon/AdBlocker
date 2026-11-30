import { createRouter } from '../../src/background/router';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';

function makeDeps(over: Record<string, unknown> = {}) {
  return {
    ready: Promise.resolve(),
    loadSettings: vi.fn(async (): Promise<Settings> => DEFAULT_SETTINGS),
    saveSettings: vi.fn(async () => {}),
    apply: vi.fn(async () => [] as any[]),
    getIssues: vi.fn(() => [] as any[]),
    pageCount: vi.fn(async () => 7),
    total: vi.fn(async () => 99),
    applyBadge: vi.fn(async () => {}),
    isTrustedSender: vi.fn(() => true),
    now: vi.fn(() => 1000),
    ...over,
  };
}
const app = (r: Record<string, unknown>) => ({ ns: 'app', ...r });

test('routes engine messages away', () => {
  const router = createRouter(makeDeps() as any);
  expect(router({ type: 'whatever' }, {})).toBeUndefined();
  expect(router(null, {})).toBeUndefined();
});

test('waits for engine ready before answering', async () => {
  let release!: () => void;
  const ready = new Promise<void>((r) => { release = r; });
  const router = createRouter(makeDeps({ ready }) as any);
  let settled = false;
  const p = router(app({ type: 'getSettings' }), {})!.then((v) => { settled = true; return v; });
  await new Promise((r) => setTimeout(r, 10));
  expect(settled).toBe(false);
  release();
  expect(await p).toEqual(DEFAULT_SETTINGS);
});

test('setSiteEnabled saves, reapplies, returns UpdateResult', async () => {
  const deps = makeDeps();
  const router = createRouter(deps as any);
  const res: any = await router(app({ type: 'setSiteEnabled', domain: 'a.com', enabled: false }), {});
  expect(deps.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ allowlist: ['a.com'] }));
  expect(deps.apply).toHaveBeenCalledTimes(1);
  expect(res.settings.allowlist).toEqual(['a.com']);
  expect(res.issues).toEqual([]);
  expect(res.ruleErrors).toEqual([]);
});

test('updateSettings with invalid custom rules does not save and returns ruleErrors', async () => {
  const deps = makeDeps();
  const router = createRouter(deps as any);
  const res: any = await router(app({ type: 'updateSettings', patch: { customRules: 'x.com#%#alert(1)' } }), {});
  expect(res.ruleErrors).toHaveLength(1);
  expect(deps.saveSettings).not.toHaveBeenCalled();
  expect(deps.apply).not.toHaveBeenCalled();
});

test('updateSettings returns engine issues but still saves', async () => {
  const issues = [{ kind: 'limit', message: 'm' }];
  const deps = makeDeps({ apply: vi.fn(async () => issues) });
  const router = createRouter(deps as any);
  const res: any = await router(app({ type: 'updateSettings', patch: { theme: 'dark' } }), {});
  expect(deps.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }));
  expect(res.issues).toEqual(issues);
  expect(res.settings.theme).toBe('dark');
});

test('updateSettings filters list-internal issues and sanitises bad types', async () => {
  const deps = makeDeps({
    apply: vi.fn(async () => [{ kind: 'cspRules', message: 'x' }, { kind: 'engine', message: 'y' }]),
  });
  const router = createRouter(deps as any);
  const res: any = await router(app({ type: 'updateSettings', patch: { theme: 'neon', showBadgeCount: false } }), {});
  expect(res.issues).toEqual([{ kind: 'engine', message: 'y' }]);
  expect(res.settings.theme).toBe('system');
  expect(deps.applyBadge).toHaveBeenCalledWith(expect.objectContaining({ showBadgeCount: false }));
});

test('getStatus returns only user-visible issues', async () => {
  const deps = makeDeps({ getIssues: () => [{ kind: 'sessionRules', message: 'a' }, { kind: 'limit', message: 'b' }] });
  const res: any = await createRouter(deps as any)(app({ type: 'getStatus' }), {});
  expect(res).toEqual({ issues: [{ kind: 'limit', message: 'b' }], updatesAvailable: false, rulesUpdatedAt: null, syncError: null });
});

test('getStatus reports update availability and last update time from deps', async () => {
  const deps = makeDeps({ updatesAvailable: true, rulesUpdatedAt: vi.fn(async () => 1234) });
  const res: any = await createRouter(deps as any)(app({ type: 'getStatus' }), {});
  expect(res).toEqual({ issues: [], updatesAvailable: true, rulesUpdatedAt: 1234, syncError: null });
});

test('getPopupState on chrome:// url', async () => {
  const deps = makeDeps();
  const res: any = await createRouter(deps as any)(app({ type: 'getPopupState', tabId: 1, url: 'chrome://extensions' }), {});
  expect(res.domain).toBeNull();
  expect(res.siteEnabled).toBe(false);
  expect(res.pageBlocked).toBe(0);
  expect(res.totalBlocked).toBe(99);
  expect(deps.pageCount).not.toHaveBeenCalled();
});

test('getPopupState reports domain, allowlist state and counts', async () => {
  const deps = makeDeps({ loadSettings: async () => ({ ...DEFAULT_SETTINGS, allowlist: ['paused.com'] }) });
  const router = createRouter(deps as any);
  const a: any = await router(app({ type: 'getPopupState', tabId: 1, url: 'https://www.example.com/x' }), {});
  expect(a).toMatchObject({ domain: 'example.com', siteEnabled: true, pageBlocked: 7, protectionEnabled: true });
  const b: any = await router(app({ type: 'getPopupState', tabId: 2, url: 'https://paused.com/' }), {});
  expect(b.siteEnabled).toBe(false);
});

test('getPopupState carries rule-limit warnings (and only those)', async () => {
  const issues = [
    { kind: 'limit', message: "Chrome's rule limit: Tracking protection turned off" },
    { kind: 'staticFilters', message: 'other' },
  ];
  const deps = makeDeps({ getIssues: () => issues });
  const res: any = await createRouter(deps as any)(app({ type: 'getPopupState', tabId: 1, url: 'https://a.com/' }), {});
  expect(res.warnings).toEqual(["Chrome's rule limit: Tracking protection turned off"]);
  const none: any = await createRouter(makeDeps() as any)(app({ type: 'getPopupState', tabId: 1, url: 'https://a.com/' }), {});
  expect(none.warnings).toEqual([]);
});

test('getPopupState calls pageCount at most once per 5s per tab', async () => {
  let t = 1000;
  const deps = makeDeps({ now: () => t });
  const router = createRouter(deps as any);
  const ask = (tabId: number) => router(app({ type: 'getPopupState', tabId, url: 'https://a.com/' }), {})!;
  await ask(1);
  t += 4000;
  const cached: any = await ask(1);
  expect(deps.pageCount).toHaveBeenCalledTimes(1);
  expect(cached.pageBlocked).toBe(7);
  await ask(2);
  expect(deps.pageCount).toHaveBeenCalledTimes(2);
  t += 1500;
  await ask(1);
  expect(deps.pageCount).toHaveBeenCalledTimes(3);
});

test('openPicker calls startPicker and returns ok', async () => {
  const startPicker = vi.fn(async () => {});
  expect(await createRouter(makeDeps({ startPicker }) as any)(app({ type: 'openPicker', tabId: 1 }), {})).toEqual({ ok: true });
  expect(startPicker).toHaveBeenCalledWith(1);
});

test('openPicker errors propagate', async () => {
  const startPicker = vi.fn(async () => { throw new Error('boom'); });
  await expect(createRouter(makeDeps({ startPicker }) as any)(app({ type: 'openPicker', tabId: 1 }), {})).rejects.toThrow('boom');
});

test('unknown app message type rejects', async () => {
  await expect(createRouter(makeDeps() as any)(app({ type: 'nope' }), {})).rejects.toThrow();
});

test('concurrent mutations are serialised and both land', async () => {
  let stored: Settings = DEFAULT_SETTINGS;
  const delay = () => new Promise((r) => setTimeout(r, 5));
  const deps = makeDeps({
    loadSettings: async () => { await delay(); return stored; },
    saveSettings: async (s: Settings) => { await delay(); stored = s; },
  });
  const router = createRouter(deps as any);
  await Promise.all([
    router(app({ type: 'setSiteEnabled', domain: 'a.com', enabled: false }), {}),
    router(app({ type: 'updateSettings', patch: { theme: 'dark' } }), {}),
  ]);
  expect(stored.allowlist).toEqual(['a.com']);
  expect(stored.theme).toBe('dark');
});

test('a rejected mutation does not block the next one', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const deps = makeDeps({ apply: vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue([]) });
  const router = createRouter(deps as any);
  await expect(router(app({ type: 'updateSettings', patch: { theme: 'dark' } }), {})).rejects.toThrow('x');
  const res: any = await router(app({ type: 'updateSettings', patch: { theme: 'light' } }), {});
  expect(res.settings.theme).toBe('light');
  err.mockRestore();
});

test('untrusted senders get an error and change nothing; engine messages unaffected', async () => {
  const deps = makeDeps({ isTrustedSender: () => false });
  const router = createRouter(deps as any);
  const res = await router(app({ type: 'updateSettings', patch: { theme: 'dark' } }), { id: 'evil' });
  expect(res).toEqual({ error: 'untrusted sender' });
  expect(deps.saveSettings).not.toHaveBeenCalled();
  expect(deps.apply).not.toHaveBeenCalled();
  expect(router({ type: 'engine' }, { id: 'evil' })).toBeUndefined();
});

test('getPopupState falls back to cached value (or 0) when pageCount rejects', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  let t = 1000;
  const pageCount = vi.fn().mockResolvedValueOnce(5).mockRejectedValue(new Error('rate'));
  const router = createRouter(makeDeps({ pageCount, now: () => t }) as any);
  const ask = (url: string, tabId = 1) => router(app({ type: 'getPopupState', tabId, url }), {})! as Promise<any>;
  expect((await ask('https://a.com/')).pageBlocked).toBe(5);
  t += 6000;
  expect((await ask('https://a.com/')).pageBlocked).toBe(5);
  expect((await ask('https://a.com/', 2)).pageBlocked).toBe(0);
  err.mockRestore();
});

test('page count cache is invalidated by domain change and by mutations', async () => {
  const pageCount = vi.fn(async () => 3);
  const router = createRouter(makeDeps({ pageCount }) as any);
  const ask = (url: string) => router(app({ type: 'getPopupState', tabId: 1, url }), {})!;
  await ask('https://a.com/');
  await ask('https://b.com/');
  expect(pageCount).toHaveBeenCalledTimes(2);
  await ask('https://b.com/');
  expect(pageCount).toHaveBeenCalledTimes(2);
  await router(app({ type: 'setSiteEnabled', domain: 'b.com', enabled: false }), {});
  await ask('https://b.com/');
  expect(pageCount).toHaveBeenCalledTimes(3);
});

/** Deps backed by one in-memory settings object, like chrome.storage. */
function storeDeps(initial: Settings) {
  let stored = initial;
  return makeDeps({
    loadSettings: vi.fn(async () => stored),
    saveSettings: vi.fn(async (s: Settings) => { stored = s; }),
    current: () => stored,
  });
}

test('setFilterEnabled toggles one list against the current settings', async () => {
  const deps: any = storeDeps({ ...DEFAULT_SETTINGS, enabledFilterIds: [2, 3] });
  const router = createRouter(deps);
  const on: any = await router(app({ type: 'setFilterEnabled', filterId: 18, enabled: true }), {});
  expect(on.settings.enabledFilterIds).toEqual([2, 3, 18]);
  const off: any = await router(app({ type: 'setFilterEnabled', filterId: 3, enabled: false }), {});
  expect(off.settings.enabledFilterIds).toEqual([2, 18]);
  expect(deps.current().enabledFilterIds).toEqual([2, 18]);
  expect(deps.apply).toHaveBeenCalledTimes(2);
});

test('setFilterEnabled rejects unknown list ids without saving', async () => {
  const deps: any = storeDeps(DEFAULT_SETTINGS);
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(createRouter(deps)(app({ type: 'setFilterEnabled', filterId: 12345, enabled: true }), {})).rejects.toThrow(/unknown filter id/);
  expect(deps.saveSettings).not.toHaveBeenCalled();
  err.mockRestore();
});

test('setSiteEnabled rejects a missing domain', async () => {
  await expect(createRouter(storeDeps(DEFAULT_SETTINGS) as any)(app({ type: 'setSiteEnabled', enabled: false }), {})).rejects.toThrow(/domain/);
});

test('concurrent delta requests from popup and options never clobber each other', async () => {
  const deps: any = storeDeps({ ...DEFAULT_SETTINGS, allowlist: ['old.com'], enabledFilterIds: [2] });
  const router = createRouter(deps);
  await Promise.all([
    router(app({ type: 'setSiteEnabled', domain: 'paused.com', enabled: false }), {}), // popup pause
    router(app({ type: 'setSiteEnabled', domain: 'old.com', enabled: true }), {}), // options: remove entry
    router(app({ type: 'setSiteEnabled', domain: 'added.com', enabled: false }), {}), // options: add entry
    router(app({ type: 'setFilterEnabled', filterId: 18, enabled: true }), {}), // options: list toggle
  ]);
  expect(deps.current().allowlist).toEqual(['paused.com', 'added.com']);
  expect(deps.current().enabledFilterIds).toEqual([2, 18]);
});

describe('importSettings', () => {
  const file = (settings: Record<string, unknown>) => JSON.stringify({ app: 'clearweb', schema: 1, settings });

  test('applies the file\'s portable settings over the current ones and keeps device switches', async () => {
    const deps = makeDeps({ loadSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, protectionEnabled: false })) });
    const router = createRouter(deps as any);
    const res: any = await router(app({ type: 'importSettings', text: file({ theme: 'dark', allowlist: ['a.com'], protectionEnabled: true }) }), {});
    expect(res.settings).toMatchObject({ theme: 'dark', allowlist: ['a.com'], protectionEnabled: false });
    expect(deps.saveSettings).toHaveBeenCalledTimes(1);
  });

  test('a file whose custom rules fail the check changes nothing and returns ruleErrors', async () => {
    const deps = makeDeps();
    const router = createRouter(deps as any);
    const res: any = await router(app({ type: 'importSettings', text: file({ theme: 'dark', customRules: 'x.com#%#alert(1)' }) }), {});
    expect(res.ruleErrors).toHaveLength(1);
    expect(deps.saveSettings).not.toHaveBeenCalled();
  });

  test('a file that is not a backup is refused with a readable error', async () => {
    const router = createRouter(makeDeps() as any);
    await expect(router(app({ type: 'importSettings', text: '{"hello":1}' }), {})).rejects.toThrow("isn't a Clearweb settings backup");
  });
});

test('getStatus reports the last sync error', async () => {
  const router = createRouter(makeDeps({ syncError: () => 'too big' }) as any);
  expect(await router(app({ type: 'getStatus' }), {})).toMatchObject({ syncError: 'too big' });
});

describe('setSiteLevel', () => {
  test('saves the level and the popup state reports it', async () => {
    let stored: Settings = DEFAULT_SETTINGS;
    const deps = makeDeps({
      loadSettings: vi.fn(async () => stored),
      saveSettings: vi.fn(async (s: Settings) => { stored = s; }),
    });
    const router = createRouter(deps as any);
    const res: any = await router(app({ type: 'setSiteLevel', domain: 'shop.com', level: 'relaxed' }), {});
    expect(res.settings.siteLevels).toEqual({ 'shop.com': 'relaxed' });
    const state: any = await router(app({ type: 'getPopupState', tabId: 1, url: 'https://www.shop.com/cart' }), {});
    expect(state.siteLevel).toBe('relaxed');
    await router(app({ type: 'setSiteLevel', domain: 'shop.com', level: 'standard' }), {});
    expect(stored.siteLevels).toEqual({});
  });

  test.each([
    [{ domain: 'a.com^$all', level: 'strict' }, 'needs a domain'],
    [{ domain: 'a.com', level: 'max' }, 'unknown level'],
  ])('rejects %o', async (req, msg) => {
    const router = createRouter(makeDeps() as any);
    await expect(router(app({ type: 'setSiteLevel', ...req }), {})).rejects.toThrow(msg);
  });
});
