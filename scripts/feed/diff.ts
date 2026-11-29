/** Rule lines of a filter list: no blanks, `!` comments or `[Adblock...]` headers. */
function ruleLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line === '' || line.startsWith('!') || /^\[adblock/i.test(line)) continue;
    out.push(line);
  }
  return out;
}

/** Rules present in `current` but not in `snapshot`, in the order of `current`. */
export function addedRules(current: string, snapshot: string): string[] {
  const old = new Set(ruleLines(snapshot));
  const seen = new Set<string>();
  const added: string[] = [];
  for (const rule of ruleLines(current)) {
    if (old.has(rule) || seen.has(rule)) continue;
    seen.add(rule);
    added.push(rule);
  }
  return added;
}
