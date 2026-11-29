import { collectRedirectPaths } from '../../scripts/redirects';

test('collects distinct redirect extensionPaths and ignores other rules', () => {
  expect(collectRedirectPaths([
    { action: { type: 'redirect', redirect: { extensionPath: '/web-accessible-resources/redirects/a.js' } } },
    { action: { type: 'block' } },
    { action: { type: 'redirect', redirect: { extensionPath: '/web-accessible-resources/redirects/b.js' } } },
    { action: { type: 'redirect', redirect: { extensionPath: '/web-accessible-resources/redirects/a.js' } } },
  ])).toEqual(['/web-accessible-resources/redirects/a.js', '/web-accessible-resources/redirects/b.js']);
});
