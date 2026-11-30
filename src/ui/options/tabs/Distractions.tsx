import { DISTRACTION_CATEGORIES } from '../../../shared/filters';
import { Toggle } from '../Toggle';
import type { TabProps } from './types';

export function Distractions({ settings, busy, change, save }: TabProps) {
  return (
    <section>
      <h2>Distractions</h2>
      <p className="hint">Hide the things that get in the way of reading, beyond ads.</p>
      <div className="card">
        <Toggle
          label="Reject cookie popups"
          description="Clicks Reject on cookie consent popups for you, so sites don't set tracking cookies. Works on thousands of sites; others are just hidden."
          checked={settings.cookieAutoReject}
          disabled={busy}
          onChange={(on) => void save({ cookieAutoReject: on })}
        />
        {DISTRACTION_CATEGORIES.map((c) => (
          <Toggle
            key={c.key}
            label={c.title}
            description={c.description}
            checked={settings.enabledFilterIds.includes(c.filterId)}
            disabled={busy}
            onChange={(on) => void change({ ns: 'app', type: 'setFilterEnabled', filterId: c.filterId, enabled: on })}
          />
        ))}
      </div>
    </section>
  );
}
