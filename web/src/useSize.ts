import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Layout size of an element (clientWidth/clientHeight), tracked with ResizeObserver.
 * Layout sizes ignore CSS transforms, so the canvas zoom never changes the result.
 * getBoundingClientRect() must not be used here: it includes the board's scale,
 * and ResizeObserver does not fire on a zoom change, so a chart mounted at 30%
 * zoom would stay drawn at 30% of its box forever.
 */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}
