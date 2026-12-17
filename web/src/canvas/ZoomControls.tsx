import { useSyncExternalStore } from 'react';
import type { ViewportStore } from './viewport';

/** Floating zoom bar: −, percentage (click = 100%), +, and "Fit all". Only this re-renders on zoom. */
export function ZoomControls({
  store,
  onZoomIn,
  onZoomOut,
  onReset,
  onFit,
}: {
  store: ViewportStore;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onFit: () => void;
}) {
  const pct = useSyncExternalStore(store.subscribe, () => Math.round(store.get().zoom * 100));
  return (
    <div className="zoom-bar cv-ui" role="toolbar" aria-label="Zoom">
      <button type="button" className="zoom-btn" onClick={onZoomOut} aria-label="Zoom out" title="Zoom out (⌘−)">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M3 7h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      <button type="button" className="zoom-pct" onClick={onReset} title="Reset to 100%" aria-label={`Zoom ${pct}%, reset to 100%`}>
        {pct}%
      </button>
      <button type="button" className="zoom-btn" onClick={onZoomIn} aria-label="Zoom in" title="Zoom in (⌘+)">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M7 3v8M3 7h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      <span className="zoom-sep" aria-hidden="true" />
      <button type="button" className="zoom-fit" onClick={onFit} title="Fit all (⌘0)">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path
            d="M2 5V2.8c0-.4.4-.8.8-.8H5M9 2h2.2c.4 0 .8.4.8.8V5M12 9v2.2c0 .4-.4.8-.8.8H9M5 12H2.8c-.4 0-.8-.4-.8-.8V9"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
        <span>Fit all</span>
      </button>
    </div>
  );
}
