import { buildFeedFile } from '../../scripts/build-feed';
import { canonicalFeedBody, sha256Hex } from '../../src/shared/feed';

const base = { version: '0.1.0', generatedAt: '2026-01-01T00:00:00.000Z' };

test('builds lists from additions, hotfixes, and a valid hash', async () => {
  const { feed, hotfixErrors } = await buildFeedFile({
    ...base,
    current: { 2: '||a^\n||b^\nb.com#%#alert(1)\n' },
    snapshot: { 2: '||a^\n' },
    hotfixesText: '! mine\nx.com##.nag\n',
  });
  expect(hotfixErrors).toEqual([]);
  expect(feed.lists['2']).toEqual(['||b^']);
  expect(feed.hotfixes).toEqual(['x.com##.nag']);
  const { sha256, ...rest } = feed;
  expect(sha256).toBe(await sha256Hex(canonicalFeedBody(rest)));
});

test('omits lists with no added rules', async () => {
  const { feed } = await buildFeedFile({
    ...base,
    current: { 2: '||a^\n', 3: '||c^\n' },
    snapshot: { 2: '||a^\n', 3: '' },
    hotfixesText: '',
  });
  expect(Object.keys(feed.lists)).toEqual(['3']);
});

test('reports rejected hotfix lines with line number', async () => {
  const { hotfixErrors, feed } = await buildFeedFile({
    ...base, current: {}, snapshot: {}, hotfixesText: 'x.com#%#alert(1)\n',
  });
  expect(hotfixErrors).toHaveLength(1);
  expect(hotfixErrors[0]).toMatch(/^line 1: x\.com#%#alert\(1\)/);
  expect(feed.hotfixes).toEqual([]);
});

test('treats a current list with no snapshot as having nothing added', async () => {
  const { feed } = await buildFeedFile({ ...base, current: { 9: '||a^\n' }, snapshot: {}, hotfixesText: '' });
  expect(feed.lists).toEqual({});
});

test('CRLF hotfixes are kept, not silently dropped (I2)', async () => {
  const { feed, hotfixErrors } = await buildFeedFile({
    ...base, current: {}, snapshot: {}, hotfixesText: '! mine\r\nx.com##.nag\r\n||hot.example^\r\n\r\n',
  });
  expect(hotfixErrors).toEqual([]);
  expect(feed.hotfixes).toEqual(['x.com##.nag', '||hot.example^']);
});

test('reports every hotfix line sanitising drops, with the reason (I2)', async () => {
  const { feed, hotfixErrors } = await buildFeedFile({
    ...base,
    current: {},
    snapshot: {},
    hotfixesText: ['x.com##.nag', 'x.com#%#alert(1)', 'x.com##.nag', '##', 'x.com##.a\fx.com#$#abort-on-property-read y', ''].join('\r\n'),
  });
  expect(feed.hotfixes).toEqual(['x.com##.nag']);
  expect(hotfixErrors).toHaveLength(4);
  expect(hotfixErrors[0]).toMatch(/^line 2: .*not an allowed hiding or network rule/);
  expect(hotfixErrors[1]).toMatch(/^line 3: x\.com##\.nag \(duplicate of line 1\)/);
  expect(hotfixErrors[2]).toMatch(/^line 4: ## /);
  expect(hotfixErrors[3]).toMatch(/^line 5: .*control or line-break character/);
});

test('reports lists that have no snapshot for the version (T3)', async () => {
  const { missingSnapshots } = await buildFeedFile({ ...base, current: { 2: '||a^\n', 9: '||b^\n' }, snapshot: { 2: '' }, hotfixesText: '' });
  expect(missingSnapshots).toEqual([9]);
});
