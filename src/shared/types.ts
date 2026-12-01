/** A problem reported by the filtering engine (returned, never thrown, by start/configure). */
export type EngineIssue = {
  kind: 'staticFilters' | 'dynamicRules' | 'skippedRule' | 'cspRules' | 'sessionRules' | 'limit' | 'engine' | 'updates';
  message: string;
};

/** A problem with a single user rule, by 1-based line number. */
export interface RuleError {
  line: number;
  message: string;
}

const USER_VISIBLE: readonly EngineIssue['kind'][] = ['engine', 'limit', 'dynamicRules', 'staticFilters', 'updates'];

/** Drops list-internal kinds (skippedRule/cspRules/sessionRules): console-only, not actionable for the user. */
export function userVisibleIssues(issues: EngineIssue[]): EngineIssue[] {
  return issues.filter((i) => USER_VISIBLE.includes(i.kind));
}
