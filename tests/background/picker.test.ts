import { appendRule, createPicker } from '../../src/background/picker';
import { createSettingsMutator } from '../../src/background/mutator';
import { createRouter } from '../../src/background/router';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';

test('appendRule to empty customRules has no leading blank line', () => {
  expect(appendRule({ ...DEFAULT_SETTINGS, customRules: '' }, 'a.com##.x').customRules).toBe('a.com##.x');
});

test('appendRule appends on a new line', () => {
  expect(appendRule({ ...DEFAULT_SETTINGS, customRules: 'r1' }, 'a.com##.x').customRules).toBe('r1\na.com##.x');
});

test('appendRule leaves an existing rule unchanged', () => {
  const s = { ...DEFAULT_SETTINGS, customRules: 'r1\na.com##.x' };
  expect(appendRule(s, 'a.com##.x')).toEqual(s);
});

function makeStore() {
  let stored: Settings = DEFAULT_SETTINGS;
  const delay = () => new Promise((r) => setTimeout(r, 5));
  const deps = {
    loadSettings: async () => { await delay(); return stored; },
    saveSettings: async (s: Settings) => { await delay(); stored = s; },
    apply: vi.fn(async () => [] as any[]),
  };
  return { deps, get: () => stored };
}

test('picked rule and a concurrent updateSettings both land', async () => {
  const store = makeStore();
  const mutator = createSettingsMutator(store.deps);
  const router = createRouter({
    ready: Promise.resolve(),
    ...store.deps,
    getIssues: () => [],
    pageCount: async () => 0,
    total: async () => 0,
    applyBadge: async () => {},
    isTrustedSender: () => true,
    mutator,
  } as any);
  const picker = createPicker({ mutate: mutator.mutate, openAssistant: async () => {} });
  await Promise.all([
    picker.onPickerRule('a.com##.x'),
    router({ ns: 'app', type: 'updateSettings', patch: { theme: 'dark' } }, {}),
  ]);
  expect(store.get().customRules).toBe('a.com##.x');
  expect(store.get().theme).toBe('dark');
  expect(store.deps.apply).toHaveBeenCalled();
});

test('invalid picked rule is logged and dropped', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const store = makeStore();
  const picker = createPicker({ mutate: createSettingsMutator(store.deps).mutate, openAssistant: async () => {} });
  await picker.onPickerRule('a.com#%#alert(1)');
  expect(store.get().customRules).toBe('');
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});

test('startPicker opens the assistant for the tab', async () => {
  const openAssistant = vi.fn(async () => {});
  await createPicker({ mutate: vi.fn(), openAssistant }).startPicker(7);
  expect(openAssistant).toHaveBeenCalledWith(7);
});
