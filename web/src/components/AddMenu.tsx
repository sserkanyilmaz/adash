import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { WIDGET_GROUPS, WIDGET_TYPE_NAMES_TR, type WidgetType } from '../../../shared/types';
import { WIDGETS_BY_GROUP, WIDGET_REGISTRY } from '../widgets/registry';

const GLYPHS: Record<WidgetType, ReactNode> = {
  log: (
    <path d="M7 8h10M7 12h10M7 16h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
  ),
  stat: (
    <text x="12" y="16.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor">
      42
    </text>
  ),
  chart: (
    <path
      d="M5 16l4-4 3 2.5L19 7"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  ),
  note: (
    <path d="M7 7h10M7 11h10M7 15h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
  ),
  table: (
    <path
      d="M5 8.5h14M5 12.5h14M5 16.5h14M10 6v12"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      fill="none"
    />
  ),
  custom: (
    <path
      d="M9 8l-4 4 4 4M15 8l4 4-4 4"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  ),
  image: (
    <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <rect x="4.5" y="6" width="15" height="12" rx="2" />
      <path d="M5 16l4.5-4 3 2.5 2.5-2 4 3.5" strokeLinecap="round" />
    </g>
  ),
  embed: (
    <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <rect x="4" y="6" width="16" height="12" rx="3" />
      <path d="M10.5 9.5v5l4-2.5z" fill="currentColor" />
    </g>
  ),
  web: (
    <g fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="12" cy="12" r="7" />
      <path d="M5 12h14M12 5c-2.5 2.5-2.5 11.5 0 14M12 5c2.5 2.5 2.5 11.5 0 14" strokeLinecap="round" />
    </g>
  ),
  link: (
    <path
      d="M10.5 13.5l3-3M9 11l-1.8 1.8a2.6 2.6 0 003.7 3.7L12.7 15M15 13l1.8-1.8a2.6 2.6 0 00-3.7-3.7L11.3 9"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      fill="none"
    />
  ),
  todo: (
    <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.5 8.5l1.5 1.5 2.5-2.5M5.5 14.5l1.5 1.5 2.5-2.5M12 9h6.5M12 15h6.5" />
    </g>
  ),
  sticky: (
    <path
      d="M6 5.5h12v8l-4.5 5H6z M13.5 18.5v-5h4.5"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      fill="none"
    />
  ),
  frame: (
    <rect
      x="4.5"
      y="5.5"
      width="15"
      height="13"
      rx="2.5"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeDasharray="3 2.2"
      fill="none"
    />
  ),
};

export function TypeGlyph({ type }: { type: WidgetType }) {
  return (
    <svg className={`glyph glyph-${type}`} width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      {GLYPHS[type]}
    </svg>
  );
}

const MENU_W = 300;
const EDGE = 10;

/**
 * Add menu, opened at a screen point (double-click on the board, or the "+"
 * button at the viewport center). Lists all widget types grouped Veri / Medya /
 * Plan; picking one creates it right there. On a phone it is a bottom sheet.
 */
export function AddMenu({
  at,
  onPick,
  onClose,
  closing = false,
}: {
  /** Viewport (client) coordinates the menu opens at. */
  at: { x: number; y: number };
  onPick: (type: WidgetType) => void;
  onClose: () => void;
  /** Playing its exit (usePresence); it takes no input any more. */
  closing?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // A pointer click counts only if its press started inside the menu. On a phone
  // the menu opens on the second tap's pointerup, and the browser's follow-up
  // compatibility click lands on whatever item is now under the finger.
  const pressedInside = useRef(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(EDGE, at.x), Math.max(EDGE, vw - MENU_W - EDGE));
    const top = Math.min(Math.max(EDGE, at.y), Math.max(EDGE, vh - h - EDGE));
    setPos({ left, top });
  }, [at.x, at.y]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button.add-item')?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (closing) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closing]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button.add-item') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus();
  };

  return (
    <div className={`add-catcher ${closing ? 'is-closing' : ''}`} onPointerDown={closing ? undefined : onClose}>
      <div
        ref={ref}
        className={`add-menu ${closing ? 'is-closing' : ''}`}
        role="menu"
        aria-label="Widget ekle"
        style={pos ? { left: pos.left, top: pos.top } : { left: at.x, top: at.y, visibility: 'hidden' }}
        onPointerDown={(e) => {
          e.stopPropagation();
          pressedInside.current = true;
        }}
        onKeyDown={onKeyDown}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        {WIDGET_GROUPS.map((g) => (
          <section key={g} className="add-group" aria-label={g}>
            <h3 className="add-group-title">{g}</h3>
            {WIDGETS_BY_GROUP[g].map((t) => (
              <button key={t} type="button" role="menuitem" className="add-item" onClick={(e) => {
                  // detail 0 = keyboard activation (Enter/Space), always allowed.
                  if (e.detail !== 0 && !pressedInside.current) return;
                  onPick(t);
                }}
              >
                <TypeGlyph type={t} />
                <span className="add-item-text">
                  <span className="add-item-name">{WIDGET_TYPE_NAMES_TR[t]}</span>
                  <span className="add-item-desc">{WIDGET_REGISTRY[t].description}</span>
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
