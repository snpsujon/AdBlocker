import { isTrustedSender } from '../../src/background/trust';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}/`;

test('accepts our extension pages', () => {
  expect(isTrustedSender({ id: ID, url: `${ORIGIN}options.html#rules` }, ID, ORIGIN)).toBe(true);
  expect(isTrustedSender({ id: ID, url: `${ORIGIN}popup.html` }, ID, ORIGIN)).toBe(true);
});

test('rejects our own content script (same id, web page url)', () => {
  expect(isTrustedSender({ id: ID, url: 'https://example.com/' }, ID, ORIGIN)).toBe(false);
});

test('rejects another extension', () => {
  const other = 'ponmlkjihgfedcbaponmlkjihgfedcba';
  expect(isTrustedSender({ id: other, url: `chrome-extension://${other}/page.html` }, ID, ORIGIN)).toBe(false);
  expect(isTrustedSender({ id: other, url: `${ORIGIN}options.html` }, ID, ORIGIN)).toBe(false);
});

test('rejects a sender without url', () => {
  expect(isTrustedSender({ id: ID }, ID, ORIGIN)).toBe(false);
  expect(isTrustedSender({ id: ID, url: '' }, ID, ORIGIN)).toBe(false);
});
