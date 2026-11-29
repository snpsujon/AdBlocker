import { countsAsBlock, type RuleActionLike } from '../src/shared/rule-actions';

/** Ids of DNR rules whose matches are not blocks (allow, header/URL changes...); see countsAsBlock. */
export function extractNonBlockIds(rules: Array<{ id: number; action: RuleActionLike }>): number[] {
  return rules.filter((r) => !countsAsBlock(r.action)).map((r) => r.id);
}
