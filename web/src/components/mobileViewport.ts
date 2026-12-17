import { pageIsPinchZoomed } from '../canvas/pageZoom';

/**
 * Phone / tablet viewport glue (iOS Safari and the Home Screen app).
 *
 * - Publishes the visual viewport as CSS vars (--vv-top, --vv-h) so sheets and
 *   menus can sit in the part of the screen the on-screen keyboard leaves free.
 * - Puts the page back at 0,0 when iOS left it scrolled after the keyboard closed:
 *   the fixed top bar otherwise stays shifted and its buttons end up off-screen.
 * - Blocks page pinch-zoom before it starts (iOS ignores user-scalable=no), except
 *   while the page is already zoomed, so pinching back out still works.
 */
export function installMobileViewport(): () => void {
  if (typeof window === 'undefined') return () => {};
  const root = document.documentElement;
  const vv = window.visualViewport;
  let raf = 0;

  const editableFocused = () => {
    const a = document.activeElement;
    return a instanceof HTMLElement && (a.isContentEditable || a.matches('input, textarea, select'));
  };

  const unscroll = () => {
    if (editableFocused() || pageIsPinchZoomed()) return;
    if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
    // The layout viewport itself never scrolls (html/body overflow: hidden), but iOS can still shift it.
    if (document.scrollingElement && document.scrollingElement.scrollTop !== 0) document.scrollingElement.scrollTop = 0;
  };

  const publish = () => {
    raf = 0;
    if (!vv) return;
    if (Math.abs(vv.scale - 1) > 0.01) {
      // Pinch-zoomed page: the vars describe the unzoomed screen.
      root.style.removeProperty('--vv-top');
      root.style.removeProperty('--vv-h');
      return;
    }
    root.style.setProperty('--vv-top', `${Math.max(0, Math.round(vv.offsetTop))}px`);
    root.style.setProperty('--vv-h', `${Math.round(vv.height)}px`);
    unscroll();
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(publish);
  };

  let blurTimer = 0;
  const onFocusOut = () => {
    window.clearTimeout(blurTimer);
    // Wait for the keyboard to finish closing (and for focus to land on a next field, if any).
    blurTimer = window.setTimeout(() => {
      unscroll();
      schedule();
    }, 120);
  };

  const onGestureStart = (e: Event) => {
    if (!pageIsPinchZoomed()) e.preventDefault();
  };
  // Two-finger touchmove: no page zoom. The board reads pointer events, which this does not cancel.
  const onTouchMove = (e: TouchEvent) => {
    const scale = (e as TouchEvent & { scale?: number }).scale;
    if (e.touches.length > 1 && e.cancelable && !pageIsPinchZoomed() && (scale === undefined || scale !== 1)) e.preventDefault();
  };

  publish();
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  window.addEventListener('orientationchange', schedule);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('gesturestart', onGestureStart);
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(blurTimer);
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    window.removeEventListener('orientationchange', schedule);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('gesturestart', onGestureStart);
    document.removeEventListener('touchmove', onTouchMove);
  };
}
