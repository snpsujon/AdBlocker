import { buildManifest } from '../../scripts/manifest';
import { EXTENSION_NAME } from '../../src/shared/brand';

test('builds an MV3 manifest with engine requirements', () => {
  const m = buildManifest({ version: '0.1.0', rulesetIds: [2, 3] });
  expect(m.manifest_version).toBe(3);
  expect(m.name).toBe(EXTENSION_NAME);
  expect(m.minimum_chrome_version).toBe('121');
  expect(m.background).toEqual({ service_worker: 'background.js' });
  expect(m.host_permissions).toEqual(['<all_urls>']);
  expect(m.permissions).toEqual(expect.arrayContaining([
    'declarativeNetRequest', 'declarativeNetRequestFeedback', 'storage', 'unlimitedStorage',
    'scripting', 'tabs', 'webNavigation', 'webRequest', 'alarms', 'contextMenus', 'cookies',
  ]));
  // M4: redundant with <all_urls> host access.
  expect(m.permissions).not.toContain('activeTab');
  expect(m.permissions).not.toContain('privacy');
  expect(m.declarative_net_request!.rule_resources).toEqual([
    { id: 'ruleset_2', enabled: false, path: 'filters/declarative/ruleset_2/ruleset_2.json' },
    { id: 'ruleset_3', enabled: false, path: 'filters/declarative/ruleset_3/ruleset_3.json' },
  ]);
  expect(m.content_scripts).toEqual([{
    js: ['content-script.js'], all_frames: true, match_about_blank: true,
    matches: ['http://*/*', 'https://*/*'], run_at: 'document_start',
  }, {
    js: ['consent.js'], all_frames: true, matches: ['http://*/*', 'https://*/*'], run_at: 'document_start',
  }]);
  expect(m.web_accessible_resources).toEqual([{
    resources: ['/web-accessible-resources/*'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true,
  }]);
  expect(m.action!.default_popup).toBe('popup.html');
  expect(m.options_page).toBe('options.html');
});

test('manifest declares no remote code or external hosts', () => {
  const json = JSON.stringify(buildManifest({ version: '0.1.0', rulesetIds: [2] }));
  expect(json).not.toMatch(/https?:\/\/(?!\*)/);
});
