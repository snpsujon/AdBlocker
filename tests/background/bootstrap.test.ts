import { bootstrap } from '../../src/background/bootstrap';
import { EngineController } from '../../src/background/engine';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

test('bootstrap starts engine without an install event', async () => {
  const apply = vi.fn().mockResolvedValue([]);
  await bootstrap({ controller: { apply } as any, loadSettings: async () => DEFAULT_SETTINGS });
  expect(apply).toHaveBeenCalledWith(DEFAULT_SETTINGS);
});

test('EngineController calls start once then configure', async () => {
  const engine = {
    initStorage: vi.fn().mockResolvedValue({}),
    start: vi.fn().mockResolvedValue({}),
    configure: vi.fn().mockResolvedValue({}),
    stop: vi.fn().mockResolvedValue({}),
    getMessageHandler: vi.fn(),
    openAssistant: vi.fn().mockResolvedValue({}),
    onAssistantCreateRule: {} as any,
  };
  const controller = new EngineController(engine as any);
  await controller.apply(DEFAULT_SETTINGS);
  await controller.apply({ ...DEFAULT_SETTINGS, protectionEnabled: false });

  expect(engine.initStorage).toHaveBeenCalledTimes(1);
  expect(engine.start).toHaveBeenCalledTimes(1);
  expect(engine.configure).toHaveBeenCalledTimes(1);
  expect(engine.initStorage.mock.invocationCallOrder[0]).toBeLessThan(engine.start.mock.invocationCallOrder[0]);
  expect(engine.start.mock.invocationCallOrder[0]).toBeLessThan(engine.configure.mock.invocationCallOrder[0]);
  expect(engine.configure.mock.calls[0][0].settings.filteringEnabled).toBe(false);
  await expect(controller.ready).resolves.toBeUndefined();
});

test('EngineController serialises concurrent applies', async () => {
  let releaseStart!: () => void;
  const engine = {
    initStorage: vi.fn().mockResolvedValue(undefined),
    start: vi.fn(() => new Promise((r) => { releaseStart = () => r({}); })),
    configure: vi.fn().mockResolvedValue({}),
    stop: vi.fn(),
    getMessageHandler: vi.fn(),
    openAssistant: vi.fn(),
    onAssistantCreateRule: {} as any,
  };
  const controller = new EngineController(engine as any);
  const a = controller.apply(DEFAULT_SETTINGS);
  const b = controller.apply(DEFAULT_SETTINGS);
  await vi.waitFor(() => expect(engine.start).toHaveBeenCalled());
  expect(engine.configure).not.toHaveBeenCalled();
  releaseStart();
  await Promise.all([a, b]);
  expect(engine.start).toHaveBeenCalledTimes(1);
  expect(engine.configure).toHaveBeenCalledTimes(1);
});

test('EngineController records issues from the engine result', async () => {
  const engine = {
    initStorage: vi.fn().mockResolvedValue(undefined),
    start: vi.fn().mockResolvedValue({ staticFiltersStatus: { errors: [new Error('boom')] } }),
    configure: vi.fn(),
    stop: vi.fn(),
    getMessageHandler: vi.fn(),
    openAssistant: vi.fn(),
    onAssistantCreateRule: {} as any,
  };
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const controller = new EngineController(engine as any);
  const issues = await controller.apply(DEFAULT_SETTINGS);
  expect(issues).toEqual([{ kind: 'staticFilters', message: 'boom' }]);
  expect(controller.lastIssues).toEqual(issues);
  err.mockRestore();
});

const failingEngine = (startImpl: () => Promise<unknown>) => ({
  initStorage: vi.fn().mockResolvedValue(undefined),
  start: vi.fn(startImpl),
  configure: vi.fn().mockResolvedValue({}),
  stop: vi.fn(),
  getMessageHandler: vi.fn(),
  openAssistant: vi.fn(),
  onAssistantCreateRule: {} as any,
});

test("a rejected apply doesn't block the next apply", async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  let n = 0;
  const engine = failingEngine(async () => {
    if (n++ === 0) throw new Error('start exploded');
    return {};
  });
  const controller = new EngineController(engine as any);
  const first = await controller.apply(DEFAULT_SETTINGS);
  expect(first).toEqual([{ kind: 'engine', message: 'start exploded' }]);
  const second = await controller.apply(DEFAULT_SETTINGS);
  expect(second).toEqual([]);
  expect(engine.start).toHaveBeenCalledTimes(2);
  err.mockRestore();
});

test('ready resolves after a failed first apply', async () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const controller = new EngineController(failingEngine(async () => { throw new Error('nope'); }) as any);
  await controller.apply(DEFAULT_SETTINGS);
  await expect(controller.ready).resolves.toBeUndefined();
  expect(controller.lastIssues).toEqual([{ kind: 'engine', message: 'nope' }]);
  err.mockRestore();
});
