import { useEffect, useState } from 'react';
import { isPinchZoomed } from '../canvas/pageZoom';

/** Phones: no page pinch-zoom (Android honours it; iOS ignores user-scalable but resets on maximum-scale). */
export const VIEWPORT_CONTENT = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';

/** Make sure the viewport meta forbids page zoom (index.html stays the source of the rest). */
export function lockViewportMeta(): void {
  if (typeof document === 'undefined') return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'viewport';
    document.head.appendChild(meta);
  }
  if (meta.content !== VIEWPORT_CONTENT) meta.content = VIEWPORT_CONTENT;
}

interface VV {
  scale: number;
  left: number;
  top: number;
  width: number;
}

function readVV(): VV | null {
  const v = window.visualViewport;
  if (!v) return null;
  return { scale: v.scale, left: v.offsetLeft, top: v.offsetTop, width: v.width };
}

/**
 * Recovery when the browser zoomed the page itself (pinch over an iframe, a
 * double-tap, a gesture before the app loaded): a small pill pinned to the
 * visual viewport, drawn at constant size whatever the page scale. "Sıfırla"
 * re-applies the viewport meta (resets the zoom on iOS/Android); on desktop the
 * board stops eating pinches while the page is zoomed, so pinching out works,
 * and the pill says so if the reset could not be done by script.
 */
export function PageZoomPill() {
  const [vv, setVv] = useState<VV | null>(() => (typeof window === 'undefined' ? null : readVV()));
  const [hint, setHint] = useState(false);

  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      setVv(readVV());
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    v.addEventListener('resize', schedule);
    v.addEventListener('scroll', schedule);
    return () => {
      v.removeEventListener('resize', schedule);
      v.removeEventListener('scroll', schedule);
      cancelAnimationFrame(raf);
    };
  }, []);

  const zoomed = !!vv && isPinchZoomed(vv);
  useEffect(() => {
    if (!zoomed) setHint(false);
  }, [zoomed]);
  if (!vv || !zoomed) return null;

  const reset = () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) {
      // Changing the content makes mobile browsers re-apply it (and its maximum-scale) right away.
      meta.content = `${VIEWPORT_CONTENT}, minimum-scale=1`;
      window.setTimeout(lockViewportMeta, 50);
    }
    window.scrollTo(0, 0);
    window.setTimeout(() => {
      if (isPinchZoomed({ scale: window.visualViewport?.scale ?? 1 })) setHint(true);
    }, 300);
  };

  return (
    <div
      className="page-zoom-pill"
      role="status"
      style={{
        left: vv.left + vv.width / 2,
        top: vv.top,
        transform: `scale(${1 / vv.scale}) translate(-50%, 12px)`,
      }}
    >
      <span>{hint ? 'Sayfa yakınlaştırılmış — iki parmakla uzaklaştır' : 'Sayfa yakınlaştırılmış'}</span>
      {!hint && (
        <button type="button" className="page-zoom-reset" onClick={reset}>
          Sıfırla
        </button>
      )}
    </div>
  );
}
