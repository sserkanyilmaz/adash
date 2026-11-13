import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../canvas/dom';

/** Exit duration of menus and settings panels (styles.css --dur-menu-exit). */
export const EXIT_MS = 150;

/**
 * Keeps a value mounted for `ms` after it turns null/false, so the element can
 * play its exit animation. `closing` is true during that window. With reduced
 * motion the value unmounts at once.
 *
 *   const menu = usePresence(menuState);
 *   {menu.value && <Menu {...menu.value} closing={menu.closing} />}
 */
export function usePresence<T>(value: T | null | undefined | false, ms = EXIT_MS): { value: T | null; closing: boolean } {
  const live = value === false || value === undefined ? null : value;
  const [kept, setKept] = useState<T | null>(live);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (live !== null) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      setKept(live);
      return;
    }
    if (prefersReducedMotion()) {
      setKept(null);
      return;
    }
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setKept(null);
    }, ms);
    return () => window.clearTimeout(timer.current);
  }, [live, ms]);

  if (live !== null) return { value: live, closing: false };
  return { value: kept, closing: kept !== null };
}
