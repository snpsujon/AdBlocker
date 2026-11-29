// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyTheme } from '../../src/ui/theme';

describe('applyTheme', () => {
  it('sets data-theme for explicit themes', () => {
    const el = document.createElement('div');
    applyTheme('dark', el);
    expect(el.dataset.theme).toBe('dark');
    applyTheme('light', el);
    expect(el.dataset.theme).toBe('light');
  });

  it('removes data-theme for system', () => {
    const el = document.createElement('div');
    applyTheme('dark', el);
    applyTheme('system', el);
    expect(el.hasAttribute('data-theme')).toBe(false);
  });
});
