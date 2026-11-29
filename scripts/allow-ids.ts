/** Ids of DNR rules whose action is an exception (allow / allowAllRequests). */
export function extractAllowIds(rules: Array<{ id: number; action: { type: string } }>): number[] {
  return rules
    .filter(r => r.action.type === 'allow' || r.action.type === 'allowAllRequests')
    .map(r => r.id);
}
