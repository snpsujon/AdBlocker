import type { Settings, Theme } from './settings';
import type { LevelChoice } from './levels';
import type { EngineIssue, RuleError } from './types';

export interface PopupState {
  domain: string | null;
  siteEnabled: boolean;
  /** This site's blocking strength ('standard' when not overridden). */
  siteLevel: LevelChoice;
  protectionEnabled: boolean;
  pageBlocked: number;
  totalBlocked: number;
  theme: Theme;
  /** Short notices for the popup, e.g. lists turned off by Chrome's rule limit. */
  warnings: string[];
}

/** `getStatus` response. */
export interface StatusResponse {
  issues: EngineIssue[];
  /** True when this build has a rule-feed URL (background updates possible). */
  updatesAvailable: boolean;
  /** Time of the last successful feed fetch that left a feed in use, or null. */
  rulesUpdatedAt: number | null;
  /** Why the last sync attempt failed, or null. */
  syncError: string | null;
}

export interface UpdateResult {
  settings: Settings;
  issues: EngineIssue[];
  ruleErrors: RuleError[];
}

export type AppRequest =
  | { ns: 'app'; type: 'getPopupState'; tabId: number; url: string }
  | { ns: 'app'; type: 'setSiteEnabled'; domain: string; enabled: boolean }
  | { ns: 'app'; type: 'setSiteLevel'; domain: string; level: LevelChoice }
  | { ns: 'app'; type: 'setFilterEnabled'; filterId: number; enabled: boolean }
  | { ns: 'app'; type: 'getSettings' }
  | { ns: 'app'; type: 'updateSettings'; patch: Partial<Omit<Settings, 'version'>> }
  | { ns: 'app'; type: 'openPicker'; tabId: number }
  | { ns: 'app'; type: 'getStatus' } // -> StatusResponse
  | { ns: 'app'; type: 'importSettings'; text: string }; // -> UpdateResult (ruleErrors when the file's rules don't parse)

/** Router failures arrive as `{ error: string }`; this wrapper rethrows them as Errors. */
export async function sendApp<T>(req: AppRequest): Promise<T> {
  const res: unknown = await chrome.runtime.sendMessage(req);
  if (typeof res === 'object' && res !== null && 'error' in res && typeof (res as { error: unknown }).error === 'string') {
    throw new Error((res as { error: string }).error);
  }
  return res as T;
}
