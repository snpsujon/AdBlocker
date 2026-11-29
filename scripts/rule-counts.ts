/** Chrome's global static-rule pool shared by all extensions (beyond each one's 30,000 guaranteed). */
export const DEFAULT_SET_LIMIT = 300_000;

/** Throws when the lists enabled by default would not fit Chrome's static rule budget. */
export function assertDefaultBudget(
  counts: Readonly<Record<number, number>>,
  defaultIds: readonly number[],
  limit: number = DEFAULT_SET_LIMIT,
): number {
  const missing = defaultIds.filter((id) => counts[id] === undefined);
  if (missing.length > 0) throw new Error(`No rule count for default list(s): ${missing.join(', ')}`);
  const total = defaultIds.reduce((sum, id) => sum + counts[id], 0);
  if (total > limit) {
    const detail = defaultIds.map((id) => `${id}=${counts[id]}`).join(', ');
    throw new Error(`Default filter lists need ${total} static rules, over the ${limit} budget (${detail})`);
  }
  return total;
}
