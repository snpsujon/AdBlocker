import type { Settings } from '../../../shared/settings';
import type { RuleError } from '../../../shared/types';

export interface TabProps {
  settings: Settings;
  busy: boolean;
  /** Saves a patch through the background; resolves true when the save was accepted. */
  save: (patch: Partial<Omit<Settings, 'version'>>) => Promise<boolean>;
  ruleErrors: RuleError[];
}
