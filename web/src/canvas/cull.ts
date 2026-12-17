/**
 * Off-screen culling for the board (docs/ARCHITECTURE.md, Performance). Items far outside the
 * viewport get `content-visibility: hidden`: the DOM, React state and iframe
 * documents stay alive, only their layout and paint are skipped.
 */
import { intersects, type Rect, type Viewport } from './geometry';

/** Extra margin around the viewport, in viewport sizes per side. */
export const CULL_MARGIN = 1;
/** During a long pan/zoom, re-cull at most this often. */
export const CULL_INTERVAL_MS = 250;

/** World rect that counts as "near the screen": the viewport grown by `margin` viewports on every side. */
export function cullRect(v: Viewport, size: { w: number; h: number }, margin = CULL_MARGIN): Rect {
  const w = size.w / v.zoom;
  const h = size.h / v.zoom;
  const x = -v.x / v.zoom;
  const y = -v.y / v.zoom;
  return { x: x - w * margin, y: y - h * margin, w: w * (1 + 2 * margin), h: h * (1 + 2 * margin) };
}

/**
 * Ids of items to hide: outside `view` and not in `keep` (selected, being
 * edited or dragged, settings open, or a type that must keep rendering).
 */
export function offscreenIds(
  items: readonly (Rect & { id: string })[],
  view: Rect,
  keep: (id: string) => boolean = () => false,
): Set<string> {
  const out = new Set<string>();
  for (const it of items) {
    if (!intersects(it, view) && !keep(it.id)) out.add(it.id);
  }
  return out;
}

/** Which ids change state between two cull passes. */
export function cullDiff(prev: ReadonlySet<string>, next: ReadonlySet<string>): { hide: string[]; show: string[] } {
  const hide: string[] = [];
  const show: string[] = [];
  for (const id of next) if (!prev.has(id)) hide.push(id);
  for (const id of prev) if (!next.has(id)) show.push(id);
  return { hide, show };
}
