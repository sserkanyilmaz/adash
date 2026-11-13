/** Small UI pieces shared by the v2 widgets (color swatches, URL prompt, link card, preview hook). */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { safeHttpUrl } from '../../../../shared/embed';
import type { CanvasColor, PreviewResponse } from '../../../../shared/types';
import { fetchPreview } from '../../api';
import { CANVAS_COLORS, COLOR_NAMES_TR } from './colors';
import { createPreviewCache } from './previewCache';
import { hostLabel, normalizeUrlInput } from './url';

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

const previews = createPreviewCache(fetchPreview);

/**
 * /api/preview for `url` (must already be a safe http(s) href, or null to skip).
 * undefined = loading, null = request failed (endpoint missing / unreachable).
 */
export function usePreview(url: string | null): PreviewResponse | null | undefined {
  const [state, setState] = useState<{ url: string | null; value: PreviewResponse | null | undefined }>(() => ({
    url,
    value: url ? previews.peek(url) : undefined,
  }));
  useEffect(() => {
    if (!url) return;
    let live = true;
    const known = previews.peek(url);
    if (known !== undefined) {
      setState({ url, value: known });
      return;
    }
    setState({ url, value: undefined });
    void previews.get(url).then((v) => live && setState({ url, value: v }));
    return () => {
      live = false;
    };
  }, [url]);
  return state.url === url ? state.value : undefined;
}

// ---------------------------------------------------------------------------
// Color swatches
// ---------------------------------------------------------------------------

export function ColorSwatches({
  value,
  onChange,
  className,
}: {
  value: CanvasColor;
  onChange: (c: CanvasColor) => void;
  className?: string;
}) {
  return (
    <div className={`v2-swatches no-drag ${className ?? ''}`} role="radiogroup" aria-label="Renk">
      {CANVAS_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          aria-label={COLOR_NAMES_TR[c]}
          title={COLOR_NAMES_TR[c]}
          className={`v2-swatch paper-${c} ${c === value ? 'on' : ''}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (c !== value) onChange(c);
          }}
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// URL prompt (empty / invalid URL state of embed, web, link, image)
// ---------------------------------------------------------------------------

export function UrlPrompt({
  icon,
  title,
  hint,
  initial,
  placeholder = 'https://…',
  invalid,
  onSubmit,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  initial?: string;
  placeholder?: string;
  /** The stored URL is set but unusable (e.g. not http(s)). */
  invalid?: boolean;
  onSubmit: (url: string) => void;
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(initial ?? '');
  const [bad, setBad] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const url = normalizeUrlInput(draft);
    if (!url) {
      setBad(true);
      return;
    }
    setBad(false);
    onSubmit(url);
  };
  return (
    <form className="v2-prompt no-drag" onSubmit={submit}>
      <div className="v2-prompt-icon" aria-hidden="true">
        {icon}
      </div>
      <div className="v2-prompt-title">{title}</div>
      {(invalid || hint) && (
        <div className={`v2-prompt-hint ${invalid ? 'warn' : ''}`}>
          {invalid ? 'Bu adres açılamıyor. Yalnızca http(s) bağlantıları çalışır.' : hint}
        </div>
      )}
      <div className="v2-prompt-row">
        <input
          className={`field v2-prompt-input ${bad ? 'bad' : ''}`}
          value={draft}
          placeholder={placeholder}
          aria-label="Bağlantı adresi"
          aria-invalid={bad || undefined}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          onChange={(e) => {
            setDraft(e.target.value);
            if (bad) setBad(false);
          }}
          onPaste={(e) => e.stopPropagation()}
        />
        <button type="submit" className="btn-pill" disabled={!draft.trim()}>
          Ekle
        </button>
      </div>
      {bad && <div className="v2-prompt-hint warn">Geçerli bir http(s) adresi yaz.</div>}
      {children}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Link card (link widget + web fallback)
// ---------------------------------------------------------------------------

export function LinkCard({
  url,
  title,
  description,
  image,
  loading,
  note,
  big,
}: {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  loading?: boolean;
  /** Extra line under the card (e.g. why the page is not shown inline). */
  note?: string;
  /** Large layout (web fallback): image on top, centered. */
  big?: boolean;
}) {
  const href = safeHttpUrl(url);
  const img = image ? safeHttpUrl(image) : null;
  // Remember which src failed, so a new image URL gets a fresh try.
  const [failedImg, setFailedImg] = useState<string | null>(null);
  const host = href ? hostLabel(href) : url;
  const showImg = !!img && failedImg !== img;
  return (
    <div className={`v2-link ${big ? 'big' : ''} ${showImg ? 'has-img' : ''} ${loading ? 'loading' : ''}`}>
      {showImg ? (
        <img
          className="v2-link-img"
          src={img}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedImg(img)}
        />
      ) : (
        <div className="v2-link-glyph" aria-hidden="true">
          {(host[0] ?? '·').toUpperCase()}
        </div>
      )}
      <div className="v2-link-text">
        {loading && !title ? (
          <>
            <span className="v2-skel w70" />
            <span className="v2-skel w90" />
          </>
        ) : (
          <>
            <div className="v2-link-title">{title || host}</div>
            {description && <div className="v2-link-desc">{description}</div>}
          </>
        )}
        <div className="v2-link-host">
          <GlobeIcon />
          <span>{host}</span>
        </div>
        {note && <div className="v2-link-note">{note}</div>}
      </div>
      {href && (
        <a
          className={`v2-link-open no-drag ${big ? 'btn-pill' : ''}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${title || host} yeni sekmede aç`}
          title="Yeni sekmede aç"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {big ? 'Yeni sekmede aç' : <ExternalIcon />}
        </a>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

export function GlobeIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M1.5 8h13M8 1.5c2 2 2.8 4.2 2.8 6.5S10 12.5 8 14.5M8 1.5C6 3.5 5.2 5.7 5.2 8S6 12.5 8 14.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function ExternalIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ReloadIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.2 6.5A5.5 5.5 0 1 0 13.5 9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M13.5 2.5v4h-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="2" y="5" width="24" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 10.5v7l6-3.5z" fill="currentColor" />
    </svg>
  );
}

export function LinkIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
      <path d="M12 16a4.5 4.5 0 0 0 6.4 0l3.5-3.5a4.5 4.5 0 0 0-6.4-6.4L14 7.6M16 12a4.5 4.5 0 0 0-6.4 0l-3.5 3.5a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function BrowserIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="3" y="5" width="22" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M3 10.5h22" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="6.8" cy="7.8" r="0.9" fill="currentColor" />
      <circle cx="9.6" cy="7.8" r="0.9" fill="currentColor" />
    </svg>
  );
}

export function PhotoIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="3" y="5" width="22" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="10" cy="11" r="2" fill="currentColor" />
      <path d="m4 20 6-5.5 4 3.5 4-3 6 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}
