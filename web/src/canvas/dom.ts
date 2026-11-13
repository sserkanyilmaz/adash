/** Small DOM helpers for the board (not unit-tested: they need a real layout engine). */

/** Text-entry focus: the board must not hijack keys or paste here. */
export function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (t as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return false;
}

const INTERACTIVE = 'input, textarea, select, button, a[href], label, [contenteditable=""], [contenteditable="true"], .no-drag, [role="button"], [role="checkbox"], .settings, [role="dialog"]';

/**
 * Click-to-edit surfaces that are also the natural grab point (a selected card's
 * title, a sticky's text). They still drag; a click without movement edits them
 * (the click after a drag is swallowed by the board).
 */
const DRAG_THROUGH = '.card-head .editable, div.v2-sticky-text';

/** Pointer landed on a control inside the widget: it gets the event, the board does not drag. */
export function isInteractive(target: Element, within: Element): boolean {
  const hit = target.closest(INTERACTIVE);
  if (!hit || !within.contains(hit)) return false;
  if (hit.matches(DRAG_THROUGH)) return isInteractive(hit.parentElement ?? within, within);
  return true;
}

/**
 * True when a wheel event over `target` should scroll content inside the
 * selected widget instead of panning the board (some ancestor up to the item
 * can still scroll in the wheel's direction).
 */
export function canScrollInside(target: Element, dx: number, dy: number): boolean {
  const item = target.closest('.cv-item.is-selected');
  if (!item) return false;
  for (let el: Element | null = target; el && el !== item.parentElement; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const st = getComputedStyle(el);
    if (dy !== 0 && /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      if ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
    }
    if (dx !== 0 && /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      if ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true;
    }
    if (el === item) break;
  }
  return false;
}

/** Natural pixel size of an image file, or null when the browser cannot decode it. */
export async function naturalImageSize(file: Blob): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bmp = await createImageBitmap(file);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return null;
  }
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
