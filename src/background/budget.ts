import { FILTER_CATALOG } from '../shared/filters';
import type { EngineIssue } from '../shared/types';

/**
 * Which lists survive when Chrome's static rule budget is short (most important first):
 * Ads > Security > Distractions > Tracking; anything not listed (Regional) comes last.
 */
export const RULESET_PRIORITY: readonly number[] = [2, 11, 208, 255, 256, 18, 19, 20, 21, 22, 3, 17, 4];

/**
 * Greedy fit of the requested filter lists into `budget` static rules, highest priority first.
 * A list that does not fit is skipped and smaller, lower-priority lists may still fit.
 * Lists with no known count are kept (they cannot be judged). `kept` keeps the requested order.
 */
export function fitRulesets(
  requested: readonly number[],
  counts: Readonly<Record<number, number>>,
  budget: number,
  priority: readonly number[] = RULESET_PRIORITY,
): { kept: number[]; dropped: number[] } {
  const rank = (id: number): number => {
    const i = priority.indexOf(id);
    return i === -1 ? priority.length : i;
  };
  const byPriority = requested
    .map((id, order) => ({ id, order }))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.order - b.order);
  let left = budget;
  const keep = new Set<number>();
  const dropped: number[] = [];
  for (const { id } of byPriority) {
    const n = counts[id] ?? 0;
    if (n <= left) {
      keep.add(id);
      left -= n;
    } else {
      dropped.push(id);
    }
  }
  return { kept: requested.filter((id) => keep.has(id)), dropped };
}

const titleOf = (id: number): string => FILTER_CATALOG.find((f) => f.id === id)?.title ?? `List ${id}`;

/** The user-visible issue for lists turned off because the rule budget ran out. */
export function limitIssue(dropped: readonly number[]): EngineIssue {
  return { kind: 'limit', message: `Chrome's rule limit: ${dropped.map(titleOf).join(', ')} turned off` };
}

/** Where the controller reads the live budget from (chrome.declarativeNetRequest in the worker). */
export interface RuleBudgetSource {
  /** Static rule count per filter id (filters/rule-counts.json). */
  counts: () => Promise<Record<number, number>>;
  /** chrome.declarativeNetRequest.getAvailableStaticRuleCount() */
  available: () => Promise<number>;
  /** chrome.declarativeNetRequest.getEnabledRulesets() — ids like "ruleset_2". */
  enabledRulesetIds: () => Promise<string[]>;
}

/** Rules this extension could have enabled at once: what is left plus what it already uses. */
export async function staticRuleBudget(src: RuleBudgetSource, counts: Record<number, number>): Promise<number> {
  const [available, enabled] = await Promise.all([src.available(), src.enabledRulesetIds()]);
  let used = 0;
  for (const rs of enabled) {
    const m = /^ruleset_(\d+)$/.exec(rs);
    if (m) used += counts[Number(m[1])] ?? 0;
  }
  return available + used;
}
