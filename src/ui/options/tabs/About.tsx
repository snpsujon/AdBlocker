import { formatUpdatedAt } from '../logic';
import { EXTENSION_NAME, SOURCE_URL, TAGLINE } from '../../../shared/brand';

interface Props {
  updatesAvailable: boolean;
  updatesEnabled: boolean;
  updatedAt: number | null;
}

export function About({ updatesAvailable, updatesEnabled, updatedAt }: Props) {
  return (
    <section>
      <h2>About</h2>
      <div className="card prose">
        <p><strong>{EXTENSION_NAME}</strong> version {chrome.runtime.getManifest().version}</p>
        <p className="toggle-desc">{TAGLINE}</p>
        {updatesAvailable ? (
          <p className="toggle-desc">
            {updatesEnabled ? `Rules ${formatUpdatedAt(updatedAt, Date.now()).toLowerCase()}` : 'Rule updates are off'}
          </p>
        ) : null}
        <p>
          Free and open source (GPL-3.0).
          {SOURCE_URL ? <> <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">Source code</a></> : null}
        </p>
        <p>Filtering engine and filter lists by AdGuard (GPL-3.0). Cookie-popup rules by DuckDuckGo autoconsent (MPL-2.0).</p>
        <p>This extension collects no data. {updatesAvailable ? 'It only contacts the rules server, and only to download updates.' : 'It makes no network requests.'}</p>
      </div>
    </section>
  );
}
