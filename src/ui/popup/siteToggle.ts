import type { PopupState } from '../../shared/messages';

export type SiteTone = 'on' | 'paused' | 'off' | 'unavailable';

/** What the big site toggle shows. Precedence: unavailable page, then global off, then pause state. */
export function siteToggleView(
  state: Pick<PopupState, 'domain' | 'siteEnabled' | 'protectionEnabled'>,
): { label: string; tone: SiteTone; disabled: boolean } {
  if (state.domain === null) return { label: 'Unavailable on this page', tone: 'unavailable', disabled: true };
  if (!state.protectionEnabled) return { label: 'Protection is off', tone: 'off', disabled: true };
  if (!state.siteEnabled) return { label: 'Paused on this site', tone: 'paused', disabled: false };
  return { label: 'Blocking on this site', tone: 'on', disabled: false };
}
