import { EXTENSION_NAME, TAGLINE } from '../src/shared/brand';

type WebAccessibleResource = chrome.runtime.ManifestV3['web_accessible_resources'] extends
  (infer T)[] | undefined ? T & { use_dynamic_url?: boolean } : never;

export type BuiltManifest = Omit<chrome.runtime.ManifestV3, 'web_accessible_resources'> & {
  web_accessible_resources?: WebAccessibleResource[];
};

export function buildManifest(opts: { version: string; rulesetIds: number[] }): BuiltManifest {
  const icons = {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  };
  return {
    manifest_version: 3,
    name: EXTENSION_NAME,
    version: opts.version,
    description: `${TAGLINE} Blocks ads, trackers, cookie banners and distractions. Every feature free, no data collected.`,
    minimum_chrome_version: '121',
    icons,
    background: { service_worker: 'background.js' },
    permissions: [
      'declarativeNetRequest', 'declarativeNetRequestFeedback', 'storage', 'unlimitedStorage',
      'scripting', 'tabs', 'webNavigation', 'webRequest', 'alarms', 'contextMenus', 'cookies',
    ],
    host_permissions: ['<all_urls>'],
    declarative_net_request: {
      rule_resources: opts.rulesetIds.map((id) => ({
        id: `ruleset_${id}`,
        enabled: false,
        path: `filters/declarative/ruleset_${id}/ruleset_${id}.json`,
      })),
    },
    content_scripts: [{
      js: ['content-script.js'],
      all_frames: true,
      match_about_blank: true,
      matches: ['http://*/*', 'https://*/*'],
      run_at: 'document_start',
    }, {
      // Cookie-consent popups ("Reject all"); main frame and iframes, where consent dialogs often live.
      js: ['consent.js'],
      all_frames: true,
      matches: ['http://*/*', 'https://*/*'],
      run_at: 'document_start',
    }],
    web_accessible_resources: [{
      resources: ['/web-accessible-resources/*'],
      matches: ['http://*/*', 'https://*/*'],
      use_dynamic_url: true,
    }],
    action: { default_popup: 'popup.html', default_icon: icons },
    options_page: 'options.html',
  };
}
