/**
 * Browser page zoom (as opposed to the board's own zoom). adash never wants the
 * page itself zoomed: the bars would slide off-screen. These helpers detect it
 * so the board can step aside and let the browser zoom back out.
 *
 * - Pinch zoom (trackpad pinch that reached the browser, iOS/Android pinch) shows
 *   up as visualViewport.scale != 1.
 * - The browser zoom level (⌘+/⌘-) cannot be read; outer/inner width is a rough hint.
 */

export interface ZoomProbe {
  /** window.visualViewport.scale (1 when unsupported) */
  scale: number;
  outerWidth: number;
  innerWidth: number;
}

const SCALE_EPS = 0.01;
/** outer/inner width differs by more than this: the browser zoom level is probably not 100%. */
const LEVEL_EPS = 0.08;

export function probe(): ZoomProbe {
  return {
    scale: window.visualViewport?.scale ?? 1,
    outerWidth: window.outerWidth,
    innerWidth: window.innerWidth,
  };
}

/** The page is pinch-zoomed (visual viewport scaled). */
export function isPinchZoomed(p: Pick<ZoomProbe, 'scale'>): boolean {
  return Number.isFinite(p.scale) && Math.abs(p.scale - 1) > SCALE_EPS;
}

/** The browser zoom level is probably not 100% (heuristic; a docked side panel can also trip it). */
export function isLevelZoomedLikely(p: ZoomProbe): boolean {
  if (!(p.outerWidth > 0) || !(p.innerWidth > 0)) return false;
  return Math.abs(p.outerWidth / p.innerWidth - 1) > LEVEL_EPS;
}

/**
 * ⌘0 / Ctrl+0 is the browser's own "reset zoom". The board uses it for "fit all",
 * but must leave it to the browser whenever the page itself may be zoomed. A false
 * positive only means the browser resets a zoom that was already 100% (no-op).
 */
export function yieldZoomResetKey(p: ZoomProbe): boolean {
  return isPinchZoomed(p) || isLevelZoomedLikely(p);
}

export function pageIsPinchZoomed(): boolean {
  return isPinchZoomed(probe());
}
