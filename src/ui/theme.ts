import type { Theme } from '../shared/settings';

/** Explicit themes set `data-theme`; 'system' removes it so the OS preference applies. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = theme;
}
