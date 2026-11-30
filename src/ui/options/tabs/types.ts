import type { AppRequest } from '../../../shared/messages';
import type { Settings } from '../../../shared/settings';
import type { RuleError } from '../../../shared/types';

export interface TabProps {
  settings: Settings;
  busy: boolean;
  /** Saves a patch through the background; resolves true when the save was accepted. */
  save: (patch: Partial<Omit<Settings, 'version'>>) => Promise<boolean>;
  /**
   * Sends a delta change (one allowlist entry, one list toggle) that the background applies to the
   * settings current at that moment, so this page's possibly stale snapshot can't overwrite them.
   */
  change: (req: DeltaRequest) => Promise<boolean>;
  ruleErrors: RuleError[];
  /** True when this build can download rule updates (a feed URL is configured). */
  updatesAvailable: boolean;
}

export type DeltaRequest = Extract<AppRequest, { type: 'setSiteEnabled' | 'setFilterEnabled' | 'setSiteLevel' }>;
