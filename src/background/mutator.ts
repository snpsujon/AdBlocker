import type { UpdateResult } from '../shared/messages';
import type { Settings } from '../shared/settings';
import { userVisibleIssues, type EngineIssue } from '../shared/types';

export interface MutatorDeps {
  loadSettings: () => Promise<Settings>;
  saveSettings: (s: Settings) => Promise<void>;
  /** Must be the apply that also refreshes dynamic/session allow ids. */
  apply: (s: Settings) => Promise<EngineIssue[]>;
  /** Runs after a successful save, before apply (e.g. cache invalidation). */
  afterSave?: (s: Settings) => void;
  /** Runs after apply, still inside the queue. */
  afterApply?: (s: Settings) => Promise<void>;
}

/** A mutation returns the next settings, or an UpdateResult to short-circuit without saving. */
export type Mutation = (s: Settings) => Settings | UpdateResult;

export interface SettingsMutator {
  mutate: (fn: Mutation) => Promise<UpdateResult>;
}

const isShortCircuit = (r: Settings | UpdateResult): r is UpdateResult => 'ruleErrors' in r && 'issues' in r;

/** The single serialised load -> change -> save -> apply path; a rejection does not poison the queue. */
export function createSettingsMutator(deps: MutatorDeps): SettingsMutator {
  let queue: Promise<unknown> = Promise.resolve();
  const serialised = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    mutate: (fn) =>
      serialised(async () => {
        const out = fn(await deps.loadSettings());
        if (isShortCircuit(out)) return out;
        await deps.saveSettings(out);
        deps.afterSave?.(out);
        const issues = await deps.apply(out);
        await deps.afterApply?.(out);
        return { settings: out, issues: userVisibleIssues(issues), ruleErrors: [] };
      }),
  };
}
