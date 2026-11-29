/** The extension's mark (same geometry as src/static/icons/icon.svg): a tile with the ad struck out. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect className="mark-tile" width="16" height="16" rx="3.5" />
      <rect className="mark-bar" x="3" y="6" width="10" height="4" />
    </svg>
  );
}
