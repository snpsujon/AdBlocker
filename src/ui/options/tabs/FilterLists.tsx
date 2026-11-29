import { FILTER_CATALOG, type FilterGroup } from '../../../shared/filters';
import { Toggle } from '../Toggle';
import { toggleFilterId } from '../logic';
import type { TabProps } from './types';

const GROUPS: { group: FilterGroup; title: string }[] = [
  { group: 'ads', title: 'Ads' },
  { group: 'privacy', title: 'Privacy' },
  { group: 'security', title: 'Security' },
  { group: 'regional', title: 'Regional' },
];

export function FilterLists({ settings, busy, save }: TabProps) {
  return (
    <section>
      <h2>Filter lists</h2>
      {GROUPS.map(({ group, title }) => (
        <div key={group}>
          <h3>{title}</h3>
          <div className="card">
            {FILTER_CATALOG.filter((f) => f.group === group).map((f) => (
              <Toggle
                key={f.id}
                label={f.title}
                checked={settings.enabledFilterIds.includes(f.id)}
                disabled={busy}
                onChange={(on) => void save({ enabledFilterIds: toggleFilterId(settings.enabledFilterIds, f.id, on) })}
              />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
