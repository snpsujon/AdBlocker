import { download } from '../../scripts/fetch-filters';

const ok = () => new Response('||ads.example^\n', { status: 200 });
const quiet = () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
};
afterEach(() => vi.restoreAllMocks());

test('retries dropped connections and 5xx, then succeeds', async () => {
  quiet();
  const f = vi.fn()
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(ok());
  expect(await download('https://x/2.txt', { delayMs: 0, fetchImpl: f })).toBe('||ads.example^\n');
  expect(f).toHaveBeenCalledTimes(3);
});

test('gives up after the last attempt', async () => {
  quiet();
  const f = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
  await expect(download('https://x/2.txt', { attempts: 3, delayMs: 0, fetchImpl: f })).rejects.toThrow('after 3 attempts');
  expect(f).toHaveBeenCalledTimes(3);
});

test('404 and empty bodies fail at once, without retrying', async () => {
  const notFound = vi.fn().mockResolvedValue(new Response('', { status: 404 }));
  await expect(download('https://x/2.txt', { delayMs: 0, fetchImpl: notFound })).rejects.toThrow('HTTP 404');
  expect(notFound).toHaveBeenCalledTimes(1);
  const empty = vi.fn().mockResolvedValue(new Response('  \n', { status: 200 }));
  await expect(download('https://x/2.txt', { delayMs: 0, fetchImpl: empty })).rejects.toThrow('empty body');
  expect(empty).toHaveBeenCalledTimes(1);
});
