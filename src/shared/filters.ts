export type FilterGroup = 'ads' | 'privacy' | 'security' | 'distractions' | 'regional';

export interface FilterDef {
  id: number;
  title: string;
  group: FilterGroup;
  defaultOn: boolean;
}

export interface DistractionCategory {
  key: 'cookies' | 'popups' | 'widgets' | 'appBanners' | 'other';
  title: string;
  description: string;
  filterId: number;
}

export const FILTER_CATALOG: readonly FilterDef[] = [
  { id: 2, title: 'Ads (AdGuard Base, includes EasyList)', group: 'ads', defaultOn: true },
  { id: 11, title: 'Mobile ads', group: 'ads', defaultOn: false },

  { id: 3, title: 'Tracking protection', group: 'privacy', defaultOn: true },
  { id: 17, title: 'Tracking parameters in links', group: 'privacy', defaultOn: true },
  { id: 4, title: 'Social media buttons', group: 'privacy', defaultOn: false },

  { id: 208, title: 'Malicious sites', group: 'security', defaultOn: true },
  { id: 255, title: 'Phishing sites', group: 'security', defaultOn: true },
  { id: 256, title: 'Scam sites', group: 'security', defaultOn: false },

  { id: 18, title: 'Cookie banners', group: 'distractions', defaultOn: true },
  { id: 19, title: 'Popups & subscribe nags', group: 'distractions', defaultOn: true },
  { id: 22, title: 'Chat bubbles & social widgets', group: 'distractions', defaultOn: true },
  { id: 20, title: "'Open in app' banners", group: 'distractions', defaultOn: true },
  { id: 21, title: 'Other annoyances (floating videos, surveys)', group: 'distractions', defaultOn: true },

  { id: 1, title: 'Russian', group: 'regional', defaultOn: false },
  { id: 6, title: 'German', group: 'regional', defaultOn: false },
  { id: 7, title: 'Japanese', group: 'regional', defaultOn: false },
  { id: 8, title: 'Dutch', group: 'regional', defaultOn: false },
  { id: 9, title: 'Spanish/Portuguese', group: 'regional', defaultOn: false },
  { id: 13, title: 'Turkish', group: 'regional', defaultOn: false },
  { id: 16, title: 'French', group: 'regional', defaultOn: false },
  { id: 23, title: 'Ukrainian', group: 'regional', defaultOn: false },
  { id: 224, title: 'Chinese', group: 'regional', defaultOn: false },
];

export const DEFAULT_FILTER_IDS: readonly number[] = FILTER_CATALOG.filter(f => f.defaultOn).map(f => f.id);

const titleOf = (id: number): string => FILTER_CATALOG.find(f => f.id === id)?.title ?? String(id);

export const DISTRACTION_CATEGORIES: readonly DistractionCategory[] = [
  { key: 'cookies', title: titleOf(18), description: 'Hides cookie consent notices and banners.', filterId: 18 },
  { key: 'popups', title: titleOf(19), description: 'Blocks newsletter, subscribe and other overlay popups.', filterId: 19 },
  { key: 'widgets', title: titleOf(22), description: 'Removes chat bubbles, social share and comment widgets.', filterId: 22 },
  { key: 'appBanners', title: titleOf(20), description: 'Hides banners that push you to install a mobile app.', filterId: 20 },
  { key: 'other', title: titleOf(21), description: 'Removes floating videos, surveys and similar annoyances.', filterId: 21 },
];
