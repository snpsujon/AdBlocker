import { getRegistrableDomain } from '../../src/shared/domain';

test.each([
  ['https://www.youtube.com/watch?v=x', 'youtube.com'],
  ['https://news.bbc.co.uk/a', 'bbc.co.uk'],
  ['http://192.168.1.1/admin', '192.168.1.1'],
  ['http://localhost:3000/', 'localhost'],
  ['https://xn--bcher-kva.example/', 'xn--bcher-kva.example'],
])('%s → %s', (u, d) => expect(getRegistrableDomain(u)).toBe(d));

test.each([
  'chrome://extensions',
  'chrome-extension://abc/popup.html',
  'file:///C:/a.html',
  'about:blank',
  'not a url',
  'https://chromewebstore.google.com/detail/x',
  'https://chrome.google.com/webstore/detail/x',
])('getRegistrableDomain returns null for non-http URLs and the Web Store: %s', (u) =>
  expect(getRegistrableDomain(u)).toBeNull(),
);
