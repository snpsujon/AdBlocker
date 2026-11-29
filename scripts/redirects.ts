interface RuleWithRedirect {
  action: { type: string; redirect?: { extensionPath?: string } };
}

/** Distinct `action.redirect.extensionPath` values across rules, in first-seen order. */
export function collectRedirectPaths(rules: RuleWithRedirect[]): string[] {
  const paths = new Set<string>();
  for (const r of rules) {
    const p = r.action.redirect?.extensionPath;
    if (p) paths.add(p);
  }
  return [...paths];
}
