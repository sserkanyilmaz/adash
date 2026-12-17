import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { SettingsProps, WidgetProps } from './props';
import { stickyColor } from './v2/colors';
import { fitFontSize } from './v2/geometry';
import { ColorSwatches } from './v2/parts';

const MIN_FONT = 12;
const MAX_FONT = 44;

/**
 * Shrinks the text inside `box` until it fits (largest size in [MIN_FONT, MAX_FONT]).
 * Uses layout sizes (clientWidth/scrollHeight), which ignore the canvas zoom transform,
 * and re-fits whenever the box is resized, including resizes the canvas does
 * directly on the DOM without a React render.
 */
function useAutoFit(text: string) {
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState(24);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => {
      const el = textRef.current;
      if (!el) return;
      // Content box of the note (clientWidth/Height include the padding).
      const cs = getComputedStyle(box);
      const maxH = box.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
      const maxW = box.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      if (maxH <= 0 || maxW <= 0) return;
      const prev = el.style.fontSize;
      const prevWrap = el.style.overflowWrap;
      const prevWidth = el.style.width;
      // Probe with normal wrapping: a word wider than the note must overflow
      // (scrollWidth > clientWidth) and push the size down, instead of being broken
      // mid-word. Breaking inside words is only the fallback at MIN_FONT.
      el.style.overflowWrap = 'normal';
      // scrollWidth is a whole number, so a word up to 1px too wide could pass as
      // "fits" and then break mid-word when rendered. Probe 1px narrower than the
      // real box so the rounding can only err toward a slightly smaller font.
      el.style.width = `${Math.max(1, Math.floor(maxW) - 1)}px`;
      const best = fitFontSize(
        (s) => {
          el.style.fontSize = `${s}px`;
          return el.scrollHeight <= maxH + 1 && el.scrollWidth <= el.clientWidth;
        },
        MIN_FONT,
        MAX_FONT,
      );
      el.style.fontSize = prev;
      el.style.overflowWrap = prevWrap;
      el.style.width = prevWidth;
      setSize((cur) => (cur === best ? cur : best));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    });
    ro.observe(box);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [text]);

  return { boxRef, textRef, size };
}

/**
 * "sticky": a paper note in one of six colors (no card chrome; dragged by the
 * whole body). Double-click (or click while selected) to write; the text
 * shrinks to fit the note. The color picker shows on hover and while selected.
 */
export function StickyWidget({ widget, editing, actions }: WidgetProps<'sticky'>) {
  const text = typeof widget.data.text === 'string' ? widget.data.text : '';
  const color = stickyColor(widget.data.color);
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState(text);
  const initial = useRef(text);
  const finished = useRef(false);
  const shown = writing ? draft : text;
  const { boxRef, textRef, size } = useAutoFit(shown || ' ');
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const press = useRef<{ selected: boolean; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!writing) return;
    const el = areaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [writing]);

  const start = () => {
    if (writing) return;
    initial.current = text;
    finished.current = false;
    setDraft(text);
    setWriting(true);
  };
  const finish = (commit: boolean) => {
    if (finished.current) return;
    finished.current = true;
    setWriting(false);
    // Compare with the text when writing began, so an agent's concurrent edit is not overwritten by an unchanged draft.
    if (commit && draft !== initial.current) actions.patchWidget(widget.id, { data: { text: draft } });
  };

  return (
    <div
      className={`v2-sticky paper-${color} ${editing ? 'selected' : ''} ${writing ? 'writing' : ''}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        start();
      }}
      onPointerDownCapture={(e) => {
        // A click starts writing only if the note was already selected before this press
        // and the pointer did not travel (i.e. it was not a drag).
        press.current = { selected: editing, x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        const p = press.current;
        press.current = null;
        if (p && p.selected && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) start();
      }}
    >
      <div className="v2-sticky-box" ref={boxRef}>
        {writing ? (
          <textarea
            ref={(el) => {
              areaRef.current = el;
              textRef.current = el;
            }}
            className="v2-sticky-text v2-sticky-input no-drag"
            style={{ fontSize: size }}
            value={draft}
            aria-label="Note text"
            placeholder="Write something…"
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => finish(true)}
            onPointerDown={(e) => e.stopPropagation()}
            onPaste={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                finish(false);
              } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                finish(true);
              }
            }}
          />
        ) : (
          <div
            ref={(el) => {
              textRef.current = el;
            }}
            className={`v2-sticky-text ${text ? '' : 'is-empty'}`}
            style={{ fontSize: size }}
            role="button"
            tabIndex={0}
            aria-label={text ? `Note: ${text}` : 'Empty note, press Enter to write'}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                start();
              }
            }}
          >
            {text || (editing ? 'Click to write' : 'Double-click to write')}
          </div>
        )}
      </div>
      {!writing && (
        <ColorSwatches
          className="v2-sticky-colors"
          value={color}
          onChange={(c) => actions.patchWidget(widget.id, { data: { color: c } })}
        />
      )}
    </div>
  );
}

/** Text and color are edited on the note itself. */
export const StickySettings: ComponentType<SettingsProps<'sticky'>> | null = null;
