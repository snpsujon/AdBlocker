import { DISTRACTION_CATEGORIES } from '../../../shared/filters';
import { Toggle } from '../Toggle';
import { toggleFilterId } from '../logic';
import type { TabProps } from './types';

export function Distractions({ settings, busy, save }: TabProps) {
  return (
    <section>
      <h2>Distractions</h2>
      <p className="hint">Hide the things that get in the way of reading, beyond ads.</p>
      <div className="card">
        {DISTRACTION_CATEGORIES.map((c) => (
          <Toggle
            key={c.key}
            label={c.title}
            description={c.description}
            checked={settings.enabledFilterIds.includes(c.filterId)}
            disabled={busy}
            onChange={(on) => void save({ enabledFilterIds: toggleFilterId(settings.enabledFilterIds, c.filterId, on) })}
          />
        ))}
      </div>
    </section>
  );
}
