import { SITE_DOMAIN, type Settings, type SiteLevel } from './settings';

export type LevelChoice = SiteLevel | 'standard';
export const LEVEL_CHOICES: readonly LevelChoice[] = ['relaxed', 'standard', 'strict'];

export const LEVEL_TEXT: Record<LevelChoice, { label: string; description: string }> = {
  relaxed: { label: 'Relaxed', description: 'Blocks ads and trackers, but hides nothing on the page and skips cookie popups. Try this if a site breaks.' },
  standard: { label: 'Standard', description: 'Blocks ads, trackers and annoyances.' },
  strict: { label: 'Strict', description: 'Also blocks scripts and frames from other sites. Stops more tracking; may break some pages.' },
};

/**
 * Filter rules for one site's level, added after the user's own rules.
 * Relaxed: no element hiding on that site (network blocking stays). ($jsinject has no DNR form in the engine.)
 * Strict: third-party scripts and frames on that site are blocked.
 * Domains are validated again here because they are written into rule text.
 */
export function siteLevelRules(levels: Settings['siteLevels']): string[] {
  const rules: string[] = [];
  for (const domain of Object.keys(levels).sort()) {
    if (!SITE_DOMAIN.test(domain)) continue;
    if (levels[domain] === 'relaxed') rules.push(`@@||${domain}^$elemhide`);
    else if (levels[domain] === 'strict') rules.push(`*$third-party,script,subdocument,domain=${domain}`);
  }
  return rules;
}

/** The user rules the engine gets: the user's own rules, then the per-site level rules. */
export function effectiveUserRules(s: Pick<Settings, 'customRules' | 'siteLevels'>): string {
  const extra = siteLevelRules(s.siteLevels);
  if (extra.length === 0) return s.customRules;
  const base = s.customRules.replace(/\s+$/, '');
  return base === '' ? extra.join('\n') : `${base}\n${extra.join('\n')}`;
}

/** Sets one site's level; 'standard' removes the override. Returns new settings. */
export function setSiteLevel<S extends Pick<Settings, 'siteLevels'>>(s: S, domain: string, level: LevelChoice): S {
  const next = Object.assign(Object.create(null) as Settings['siteLevels'], s.siteLevels);
  if (level === 'standard') delete next[domain];
  else next[domain] = level;
  return { ...s, siteLevels: next };
}

export function siteLevelOf(s: Pick<Settings, 'siteLevels'>, domain: string | null): LevelChoice {
  return (domain !== null && Object.hasOwn(s.siteLevels, domain) ? s.siteLevels[domain] : undefined) ?? 'standard';
}
