import type { Theme } from '../../../shared/settings';
import { applyTheme } from '../../theme';
import { Toggle } from '../Toggle';
import type { TabProps } from './types';

export function General({ settings, busy, save }: TabProps) {
  return (
    <section>
      <h2>General</h2>
      <p className="hint">How blocking behaves everywhere you browse.</p>
      <div className="card">
        <Toggle
          label="Protection"
          description="Turn all blocking on or off."
          checked={settings.protectionEnabled}
          disabled={busy}
          onChange={(v) => void save({ protectionEnabled: v })}
        />
        <Toggle
          label="Show blocked count on icon"
          checked={settings.showBadgeCount}
          disabled={busy}
          onChange={(v) => void save({ showBadgeCount: v })}
        />
        <div className="toggle-row">
          <label className="toggle-label" htmlFor="theme">Theme</label>
          <select
            id="theme"
            className="select"
            value={settings.theme}
            aria-disabled={busy ? true : undefined}
            onChange={(e) => {
              if (busy) return; // T9: stays focusable while a save is in flight
              const theme = e.target.value as Theme;
              applyTheme(theme);
              void save({ theme });
            }}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </div>
    </section>
  );
}
