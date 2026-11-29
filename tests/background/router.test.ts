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
  expect(res).toEqual({ issues: [{ kind: 'limit', message: 'b' }] });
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

test('openPicker is a stub returning ok', async () => {
  expect(await createRouter(makeDeps() as any)(app({ type: 'openPicker', tabId: 1 }), {})).toEqual({ ok: true });
});

test('unknown app message type rejects', async () => {
  await expect(createRouter(makeDeps() as any)(app({ type: 'nope' }), {})).rejects.toThrow();
});
