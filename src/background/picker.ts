import { validateCustomRules } from '../shared/rules';
import type { Settings } from '../shared/settings';
import type { SettingsMutator } from './mutator';

export function appendRule(s: Settings, rule: string): Settings {
  if (s.customRules.split(/\r?\n/).some((l) => l.trim() === rule.trim())) return s;
  const base = s.customRules.replace(/\s+$/, '');
  return { ...s, customRules: base === '' ? rule : `${base}\n${rule}` };
}

export interface PickerDeps {
  mutate: SettingsMutator['mutate'];
  openAssistant: (tabId: number) => Promise<void>;
}

export function createPicker(deps: PickerDeps) {
  return {
    startPicker: (tabId: number): Promise<void> => deps.openAssistant(tabId),
    async onPickerRule(rule: string): Promise<void> {
      const errors = validateCustomRules(rule);
      if (errors.length > 0) {
        console.error('[picker] dropped invalid rule:', rule, errors);
        return;
      }
      await deps.mutate((s) => appendRule(s, rule));
    },
  };
}
