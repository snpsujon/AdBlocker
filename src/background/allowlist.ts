import type { Settings } from '../shared/settings';

export function isSiteEnabled(s: Settings, domain: string): boolean {
  return !s.allowlist.includes(domain);
}

/** Returns a new Settings; pausing (enabled=false) adds the domain once, resuming removes it. */
export function setSiteEnabled(s: Settings, domain: string, enabled: boolean): Settings {
  const without = s.allowlist.filter((d) => d !== domain);
  return { ...s, allowlist: enabled ? without : [...without, domain] };
}
