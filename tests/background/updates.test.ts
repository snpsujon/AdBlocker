import { describe, it, expect } from 'vitest';
import { canonicalFeedBody, sha256Hex, FEED_MAX_BYTES, type FeedFile } from '../../src/shared/feed';
import { validateFeed, buildOverlay, RuleUpdater, type StoredUpdates } from '../../src/background/updates';

async function makeFeed(over: Partial<Omit<FeedFile, 'sha256'>> = {}): Promise<FeedFile> {
  const base = {
    schema: 1 as const,
    version: '0.1.0',
    generatedAt: '2026-01-01T00:00:00Z',
    lists: { '2': ['||n1^', 'a.com##.x'], '19': ['||n2^'] } as Record<string, string[]>,
    hotfixes: ['||h^', 'h.com##.y'],
    ...over,
  };
  return { ...base, sha256: await sha256Hex(canonicalFeedBody(base)) };
}

describe('validateFeed', () => {
  it('accepts a correct file', async () => {
    const f = await makeFeed();
    const r = await validateFeed(JSON.stringify(f), '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.droppedRules).toBe(0);
  });
  it('rejects non-JSON, wrong schema, wrong version, wrong hash, oversize', async () => {
    expect((await validateFeed('nope', '0.1.0')).ok).toBe(false);
    const f = await makeFeed();
    expect((await validateFeed(JSON.stringify({ ...f, schema: 2 }), '0.1.0')).ok).toBe(false);
    const old = await makeFeed({ version: '0.0.9' });
    expect((await validateFeed(JSON.stringify(old), '0.1.0')).ok).toBe(false);
    expect((await validateFeed(JSON.stringify({ ...f, sha256: 'a'.repeat(64) }), '0.1.0')).ok).toBe(false);
    expect((await validateFeed('x'.repeat(FEED_MAX_BYTES + 1), '0.1.0')).ok).toBe(false);
  });
  it('re-sanitises and counts dropped rules', async () => {
    const f = await makeFeed({ lists: { '2': ['||n1^', 'a.com#%#alert(1)'] } });
    const r = await validateFeed(JSON.stringify(f), '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.droppedRules).toBe(1);
      expect(r.feed.lists['2']).toEqual(['||n1^']);
    }
  });
});

describe('validateFeed hardening', () => {
  it('rejects wrong-typed shapes', async () => {
    const f = await makeFeed();
    const bad = [
      { ...f, lists: { '2': [1] } },
      { ...f, lists: { '2': [['x']] } },
      { ...f, lists: [] },
      { ...f, hotfixes: undefined },
    ];
    for (const b of bad) expect((await validateFeed(JSON.stringify(b), '0.1.0')).ok).toBe(false);
  });
  it('ignores a __proto__ list key without touching prototypes', async () => {
    const base = {
      schema: 1 as const,
      version: '0.1.0',
      generatedAt: 'x',
      lists: JSON.parse('{"__proto__":["||p^"],"2":["||n1^"]}') as Record<string, string[]>,
      hotfixes: [],
    };
    const f = { ...base, sha256: await sha256Hex(canonicalFeedBody(base)) };
    const body = JSON.stringify(f).replace('"lists":{', '"lists":{');
    const r = await validateFeed(body, '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.keys(r.feed.lists)).toEqual(['2']);
      expect(Object.getPrototypeOf(r.feed.lists)).toBeNull();
      expect(({} as Record<string, unknown>).constructor).toBe(Object);
      expect(Array.isArray(Object.getPrototypeOf(r.feed.lists))).toBe(false);
    }
  });
});

describe('buildOverlay', () => {
  it('builds filters for enabled lists plus hotfixes', async () => {
    const o = buildOverlay(await makeFeed(), [2]);
    expect(o.filters.map((f) => f.filterId)).toEqual([100002, 199999]);
    expect(o.filters.every((f) => f.trusted === false)).toBe(true);
    expect(o.droppedNetwork).toBe(0);
    expect(typeof o.networkRules).toBe('number');
  });
  it('caps network rules, hotfixes first; hiding always kept', async () => {
    const feed = await makeFeed();
    const o2 = buildOverlay(feed, [2], { networkCap: 2 });
    const text2 = (id: number) => o2.filters.find((f) => f.filterId === id)!.content;
    expect(text2(199999)).toContain('||h^');
    expect(text2(100002)).toContain('||n1^');
    expect(o2.filters.map((f) => f.content).join(' ').match(/\|\|/g)).toHaveLength(2);
    expect(o2.droppedNetwork).toBe(0);
    const o1 = buildOverlay(feed, [2], { networkCap: 1 });
    const t1 = (id: number) => o1.filters.find((f) => f.filterId === id)!.content;
    expect(t1(199999)).toContain('||h^');
    expect(t1(100002)).not.toContain('||n1^');
    expect(t1(100002)).toContain('a.com##.x');
    expect(t1(199999)).toContain('h.com##.y');
    expect(o1.droppedNetwork).toBe(1);
    expect(o1.networkRules).toBeGreaterThan(0);
  });
  it('includeNetwork:false strips network rules', async () => {
    const o = buildOverlay(await makeFeed(), [2], { includeNetwork: false });
    const all = o.filters.map((f) => f.content).join('\n');
    expect(all).not.toContain('||');
    expect(all).toContain('a.com##.x');
    expect(o.droppedNetwork).toBe(0);
  });
});

const T = 1_000_000_000_000;
const H = 3600_000;

function setup(initial?: StoredUpdates, resp: { status: number; text: string } | Error = { status: 404, text: '' }) {
  let stored = initial;
  const urls: string[] = [];
  let active = 0;
  let maxActive = 0;
  const deps = {
    baseUrl: 'https://feed.example',
    version: '0.1.0',
    now: () => T,
    fetchText: async (url: string) => {
      urls.push(url);
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (resp instanceof Error) throw resp;
      return resp;
    },
    store: {
      get: async () => stored,
      set: async (v: StoredUpdates) => {
        stored = v;
      },
    },
  };
  return { u: new RuleUpdater(deps), get: () => stored, urls, maxActive: () => maxActive };
}

describe('RuleUpdater', () => {
  it('discards stored feed for another version', async () => {
    const f = await makeFeed();
    const { u } = setup({ version: '0.0.9', feed: f, lastAttempt: 1, lastSuccess: 1 });
    expect(await u.current()).toBeNull();
  });
  it('version mismatch resets lastSuccess and refetches on boot', async () => {
    const f = await makeFeed();
    const s = setup(
      { version: '0.0.9', feed: f, lastAttempt: T - 2 * H, lastSuccess: T - H },
      { status: 200, text: JSON.stringify(f) },
    );
    expect(await s.u.shouldFetchOnBoot()).toBe(true);
    expect(await s.u.lastSuccess()).toBeNull();
    await s.u.fetchNow();
    expect(s.get()!.version).toBe('0.1.0');
  });
  it('lastSuccess is null when no feed is stored', async () => {
    const s = setup({ version: '0.1.0', feed: null, lastAttempt: 0, lastSuccess: 5 });
    expect(await s.u.lastSuccess()).toBeNull();
  });
  it('corrupt stored shape is treated as empty', async () => {
    const bad = { version: '0.1.0', feed: { lists: [], hotfixes: 'x' }, lastAttempt: 'a', lastSuccess: 1 } as unknown as StoredUpdates;
    const s = setup(bad);
    expect(await s.u.current()).toBeNull();
    expect(await s.u.shouldFetchOnBoot()).toBe(true);
  });
  it('503 records attempt, keeps feed, no issue', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 5 }, { status: 503, text: '' });
    expect(await s.u.fetchNow()).toEqual({ changed: false });
    expect(s.get()!.lastAttempt).toBe(T);
    expect(s.get()!.feed).toEqual(f);
  });
  it('404 with no feed: unchanged, attempt marked', async () => {
    const s = setup({ version: '0.1.0', feed: null, lastAttempt: 0, lastSuccess: 5 });
    const r = await s.u.fetchNow();
    expect(r.changed).toBe(false);
    expect(s.get()!.lastAttempt).toBe(T);
    expect(s.get()!.lastSuccess).toBe(5);
    expect(s.urls[0]).toBe('https://feed.example/feed/v1/0.1.0.json');
  });
  it('404 with stored feed clears it', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 5 });
    const r = await s.u.fetchNow();
    expect(r.changed).toBe(true);
    expect(s.get()!.feed).toBeNull();
  });
  it('invalid body keeps previous feed and reports an updates issue', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 5 }, { status: 200, text: 'garbage' });
    const r = await s.u.fetchNow();
    expect(r.changed).toBe(false);
    expect(r.issue?.kind).toBe('updates');
    expect(s.get()!.feed).toEqual(f);
  });
  it('valid body is stored and reported changed', async () => {
    const f = await makeFeed();
    const s = setup(undefined, { status: 200, text: JSON.stringify(f) });
    expect((await s.u.fetchNow()).changed).toBe(true);
    expect(s.get()!.lastSuccess).toBe(T);
    expect((await s.u.fetchNow()).changed).toBe(false);
    expect(await s.u.lastSuccess()).toBe(T);
  });
  it('network error records attempt, no issue, no change', async () => {
    const s = setup(undefined, new Error('offline'));
    expect(await s.u.fetchNow()).toEqual({ changed: false });
    expect(s.get()!.lastAttempt).toBe(T);
    expect((await s.u.fetchNow()).changed).toBe(false);
  });
  it('boot fetch respects windows', async () => {
    const mk = (a: number, s: number): StoredUpdates => ({
      version: '0.1.0',
      feed: null,
      lastAttempt: T - a,
      lastSuccess: T - s,
    });
    expect(await setup(mk(0.5 * H, 7 * H)).u.shouldFetchOnBoot()).toBe(false);
    expect(await setup(mk(2 * H, 7 * H)).u.shouldFetchOnBoot()).toBe(true);
    expect(await setup(mk(2 * H, 3 * H)).u.shouldFetchOnBoot()).toBe(false);
    expect(await setup(undefined).u.shouldFetchOnBoot()).toBe(true);
  });
  it('serialises concurrent fetches', async () => {
    const s = setup();
    await Promise.all([s.u.fetchNow(), s.u.fetchNow()]);
    expect(s.urls.length).toBe(2);
    expect(s.maxActive()).toBe(1);
  });
});
