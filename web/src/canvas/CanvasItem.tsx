import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Widget } from '../../../shared/types';
import type { Actions } from '../useDashboard';
import { WidgetCard } from '../components/WidgetCard';
import { findWidgetMeta, playerProvider } from '../widgets/registry';
import type { Rect } from './geometry';

/** Shared, stable context the board hands every item (never changes identity). */
export interface ItemHost {
  /** Live rects of widgets being dragged/resized right now (world px). */
  live: Map<string, Rect>;
  register(id: string, el: HTMLDivElement | null): void;
  /** Selection overlays (ring + handles), keyed by widget id. */
  registerSel(id: string, el: HTMLDivElement | null): void;
  /** True when a widget mounting now was added after the first load (it pops in). Read once per mount. */
  shouldEnter(id: string): boolean;
}

export function applyRect(el: HTMLElement, r: Rect): void {
  el.style.transform = `translate3d(${r.x}px, ${r.y}px, 0)`;
  el.style.width = `${r.w}px`;
  el.style.height = `${r.h}px`;
}

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;

interface Props {
  widget: Widget;
  selected: boolean;
  zIndex: number;
  actions: Actions;
  settingsOpen: boolean;
  onCloseSettings: () => void;
  host: ItemHost;
  /** Being deleted: plays the exit (canvas.css .is-leaving) before the board drops it. */
  leaving?: boolean;
}

/**
 * One positioned widget in world space. Memoized: panning/zooming never
 * re-renders it, and a drag only writes its style (the board calls applyRect).
 * If a live update re-renders it mid-drag, the layout effect puts the live rect
 * back before paint, so the server value never fights the pointer.
 */
export const CanvasItem = memo(function CanvasItem({
  widget,
  selected,
  zIndex,
  actions,
  settingsOpen,
  onCloseSettings,
  host,
  leaving = false,
}: Props) {
  const meta = findWidgetMeta(widget.type);
  const player = playerProvider(widget);
  const ref = useRef<HTMLDivElement | null>(null);
  const id = widget.id;
  // React owns the class (a className update would drop a classList.add), so entering is state.
  const [entering, setEntering] = useState(() => host.shouldEnter(id));

  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      host.register(id, el);
    },
    [host, id],
  );

  useLayoutEffect(() => {
    const r = host.live.get(id);
    if (r && ref.current) applyRect(ref.current, r);
  });

  const cls = [
    'cv-item',
    `type-${widget.type}`,
    selected ? 'is-selected' : '',
    meta?.noChrome ? 'no-chrome' : 'chrome',
    meta?.dragByBody ? 'drag-body' : '',
    player ? `is-player is-${player}` : '',
    entering ? 'is-entering' : '',
    leaving ? 'is-leaving' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={setRef}
      className={cls}
      data-id={id}
      onAnimationEnd={entering ? (e) => e.animationName === 'cv-add' && setEntering(false) : undefined}
      style={{
        transform: `translate3d(${widget.x}px, ${widget.y}px, 0)`,
        width: widget.w,
        height: widget.h,
        zIndex,
      }}
    >
      <WidgetCard
        widget={widget}
        selected={selected}
        actions={actions}
        settingsOpen={settingsOpen}
        onCloseSettings={onCloseSettings}
      />
      {meta?.hasIframe && <div className="cv-shield" aria-hidden="true" />}
      {/* A player has no header strip: this slim strip is its drag handle once the shield is off (selected). */}
      {player && (
        <div className="cv-grip" title="Move" aria-hidden="true">
          <span />
        </div>
      )}
    </div>
  );
});

/**
 * Selection ring + resize handles for one selected widget. Rendered in its own
 * layer above every widget (not inside the item), so an overlapping widget that
 * paints higher never hides the ring or a corner handle.
 */
export const SelectionFrame = memo(function SelectionFrame({
  widget,
  zIndex,
  host,
}: {
  widget: Widget;
  zIndex: number;
  host: ItemHost;
}) {
  const meta = findWidgetMeta(widget.type);
  const ref = useRef<HTMLDivElement | null>(null);
  const id = widget.id;
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      host.registerSel(id, el);
    },
    [host, id],
  );
  useLayoutEffect(() => {
    const r = host.live.get(id);
    if (r && ref.current) applyRect(ref.current, r);
  });
  return (
    <div
      ref={setRef}
      className={`cv-sel type-${widget.type} ${meta?.noChrome ? 'no-chrome' : 'chrome'}`}
      data-sel={id}
      aria-hidden="true"
      style={{
        transform: `translate3d(${widget.x}px, ${widget.y}px, 0)`,
        width: widget.w,
        height: widget.h,
        zIndex,
      }}
    >
      <div className="cv-ring" />
      {CORNERS.map((c) => (
        <div key={c} className={`cv-handle ${c}`} data-handle={c} />
      ))}
    </div>
  );
});
