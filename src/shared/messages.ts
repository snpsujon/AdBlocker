import type { Settings, Theme } from './settings';
import type { EngineIssue, RuleError } from './types';

export interface PopupState {
  domain: string | null;
  siteEnabled: boolean;
  protectionEnabled: boolean;
  pageBlocked: number;
  totalBlocked: number;
  theme: Theme;
}

export interface UpdateResult {
  settings: Settings;
  issues: EngineIssue[];
  ruleErrors: RuleError[];
}

export type AppRequest =
  | { ns: 'app'; type: 'getPopupState'; tabId: number; url: string }
  | { ns: 'app'; type: 'setSiteEnabled'; domain: string; enabled: boolean }
  | { ns: 'app'; type: 'getSettings' }
  | { ns: 'app'; type: 'updateSettings'; patch: Partial<Omit<Settings, 'version'>> }
  | { ns: 'app'; type: 'openPicker'; tabId: number }
  | { ns: 'app'; type: 'getStatus' }; // -> { issues: EngineIssue[] }

/** UI-side wrapper around chrome.runtime.sendMessage. */
export function sendApp<T>(req: AppRequest): Promise<T> {
  return chrome.runtime.sendMessage(req) as Promise<T>;
}
