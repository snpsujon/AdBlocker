import { brokenSiteReportUrl } from '../../src/ui/popup/report';

const info = { domain: 'example.com', version: '0.3.0', level: 'strict', siteEnabled: true };

test('builds a prefilled GitHub issue link with the domain and extension state only', () => {
  const url = new URL(brokenSiteReportUrl('https://github.com/snpsujon/AdBlocker', info)!);
  expect(url.origin + url.pathname).toBe('https://github.com/snpsujon/AdBlocker/issues/new');
  expect(url.searchParams.get('title')).toBe('Broken site: example.com');
  const body = url.searchParams.get('body')!;
  expect(body).toContain('**Site:** example.com');
  expect(body).toContain('Clearweb 0.3.0 · strength: strict · protection on for this site');
});

test('no repository link configured (or not a GitHub repo) -> null', () => {
  expect(brokenSiteReportUrl('', info)).toBeNull();
  expect(brokenSiteReportUrl('https://evil.example/x/y', info)).toBeNull();
  expect(brokenSiteReportUrl('https://github.com/a/b/issues', info)).toBeNull();
});
