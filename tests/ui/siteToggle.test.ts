import { describe, expect, it } from 'vitest';
import { siteToggleView } from '../../src/ui/popup/siteToggle';

const base = { domain: 'example.com', siteEnabled: true, protectionEnabled: true };

describe('siteToggleView', () => {
  it('on', () => expect(siteToggleView(base)).toEqual({ label: 'Blocking on this site', tone: 'on', disabled: false }));
  it('paused', () =>
    expect(siteToggleView({ ...base, siteEnabled: false })).toEqual({ label: 'Paused on this site', tone: 'paused', disabled: false }));
  it('off when global protection is off', () =>
    expect(siteToggleView({ ...base, protectionEnabled: false })).toEqual({ label: 'Protection is off', tone: 'off', disabled: true }));
  it('unavailable wins', () =>
    expect(siteToggleView({ ...base, domain: null, protectionEnabled: false })).toEqual({
      label: 'Unavailable on this page',
      tone: 'unavailable',
      disabled: true,
    }));
});
