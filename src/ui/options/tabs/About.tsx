import { EXTENSION_NAME, SOURCE_URL } from '../../../shared/brand';

export function About() {
  return (
    <section>
      <h2>About</h2>
      <div className="card prose">
        <p><strong>{EXTENSION_NAME}</strong> version {chrome.runtime.getManifest().version}</p>
        <p>
          Free and open source (GPL-3.0).
          {SOURCE_URL ? <> <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">Source code</a></> : null}
        </p>
        <p>Filtering engine and filter lists by AdGuard (GPL-3.0).</p>
        <p>This extension collects no data and makes no network requests.</p>
      </div>
    </section>
  );
}
