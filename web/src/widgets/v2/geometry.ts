/** Pure size/fit helpers for the image and sticky widgets. */
import { DEFAULT_SIZES, MIN_SIZES } from '../../../../shared/types';

/** Longest side a defaulted image widget grows to when matching the photo's aspect ratio. */
export const IMAGE_AUTO_MAX_SIDE = 400;

/**
 * New size for an image widget once the photo's natural size is known, or null
 * to leave it alone. Only a widget still at the default size is resized
 * (docs/SPEC-v2.md: "resizes to the image's aspect ratio after load when the
 * size was defaulted"); a size the user or an agent chose is kept.
 * Landscape keeps the default width; portrait keeps it within IMAGE_AUTO_MAX_SIDE tall.
 */
export function imageAutoSize(
  current: { w: number; h: number },
  natural: { width: number; height: number },
): { w: number; h: number } | null {
  const def = DEFAULT_SIZES.image;
  if (current.w !== def.w || current.h !== def.h) return null;
  const { width, height } = natural;
  if (!(width > 0) || !(height > 0)) return null;
  const aspect = width / height;
  const min = MIN_SIZES.image;
  let w: number;
  let h: number;
  if (aspect >= 1) {
    w = def.w;
    h = def.w / aspect;
  } else {
    h = Math.min(IMAGE_AUTO_MAX_SIDE, def.w / aspect);
    w = h * aspect;
  }
  w = Math.max(min.w, Math.round(w));
  h = Math.max(min.h, Math.round(h));
  // Within a pixel of the default ratio already: no write.
  if (Math.abs(w - current.w) <= 1 && Math.abs(h - current.h) <= 1) return null;
  return { w, h };
}

/**
 * Largest integer font size in [min, max] for which `fits(size)` holds (binary
 * search; `fits` must be monotonic: true for small sizes, false past some size).
 * Returns min when even min does not fit.
 */
export function fitFontSize(fits: (size: number) => boolean, min: number, max: number): number {
  let lo = Math.ceil(min);
  let hi = Math.floor(max);
  if (hi <= lo) return lo;
  if (fits(hi)) return hi;
  let best = lo;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/** Done/total of a todo list for the "3/7" header. */
export function todoProgress(items: ReadonlyArray<{ done?: unknown }> | undefined): { done: number; total: number } {
  const list = Array.isArray(items) ? items : [];
  return { done: list.filter((i) => i.done === true).length, total: list.length };
}
