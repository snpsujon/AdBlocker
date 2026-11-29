/** The parts of a DNR rule action that decide whether a match is a "blocked" request. */
export interface RuleActionLike {
  type: string;
  redirect?: { extensionPath?: string; transform?: unknown; regexSubstitution?: string; url?: string };
}

/**
 * M1: only matches that stop a request count towards the blocked totals: `block`, and redirects
 * to a bundled no-op resource (`redirect.extensionPath`, which replaces an ad script). Allow
 * rules, header changes, scheme upgrades and URL rewrites (transform / regexSubstitution / url,
 * e.g. tracking-parameter removal) are not blocks.
 */
export function countsAsBlock(action: RuleActionLike): boolean {
  if (action.type === 'block') return true;
  if (action.type === 'redirect') {
    const r = action.redirect;
    return !!r?.extensionPath && r.transform === undefined && r.regexSubstitution === undefined && r.url === undefined;
  }
  return false;
}
