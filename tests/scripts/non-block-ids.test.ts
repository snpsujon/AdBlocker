import { extractNonBlockIds } from '../../scripts/non-block-ids';
import { countsAsBlock } from '../../src/shared/rule-actions';

test('keeps allow and allowAllRequests rule ids, drops block ids', () => {
  expect(extractNonBlockIds([
    { id: 1, action: { type: 'block' } }, { id: 2, action: { type: 'allow' } },
    { id: 3, action: { type: 'allowAllRequests' } },
  ])).toEqual([2, 3]);
});

test('URL-rewriting redirects, header changes and scheme upgrades are not blocks', () => {
  expect(extractNonBlockIds([
    { id: 1, action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: ['utm_source'] } } } } },
    { id: 2, action: { type: 'redirect', redirect: { regexSubstitution: 'https://x.example/' } } },
    { id: 3, action: { type: 'redirect', redirect: { url: 'https://example.org/' } } },
    { id: 4, action: { type: 'modifyHeaders' } },
    { id: 5, action: { type: 'upgradeScheme' } },
    { id: 6, action: { type: 'redirect', redirect: { extensionPath: '/web-accessible-resources/redirects/noopjs.js' } } },
    { id: 7, action: { type: 'block' } },
  ])).toEqual([1, 2, 3, 4, 5]);
});

test('countsAsBlock: block and redirect-to-bundled-resource only', () => {
  expect(countsAsBlock({ type: 'block' })).toBe(true);
  expect(countsAsBlock({ type: 'redirect', redirect: { extensionPath: '/x.js' } })).toBe(true);
  expect(countsAsBlock({ type: 'redirect' })).toBe(false);
  expect(countsAsBlock({ type: 'allow' })).toBe(false);
});
