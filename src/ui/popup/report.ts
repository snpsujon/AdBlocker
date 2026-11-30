export interface ReportInfo {
  domain: string;
  version: string;
  /** 'standard' when the site has no override. */
  level: string;
  siteEnabled: boolean;
}

/**
 * GitHub's new-issue form, prefilled. Only the site's domain (never the full page address) and the
 * extension's state go into the form, and nothing is sent until the user submits it on GitHub.
 */
export function brokenSiteReportUrl(sourceUrl: string, info: ReportInfo): string | null {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(sourceUrl)) return null;
  const body = [
    `**Site:** ${info.domain}`,
    '',
    '**What is wrong?** (ads still showing, page broken, "turn off your ad blocker" message, cookie popup, other)',
    '',
    '',
    '**Steps to see it** (which page, what you clicked)',
    '',
    '',
    '---',
    `Clearweb ${info.version} · strength: ${info.level} · protection ${info.siteEnabled ? 'on' : 'paused'} for this site`,
  ].join('\n');
  const q = new URLSearchParams({ title: `Broken site: ${info.domain}`, body });
  return `${sourceUrl}/issues/new?${q.toString()}`;
}
