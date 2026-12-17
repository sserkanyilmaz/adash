/**
 * Mini browser: URL bar + reload + open-in-new-tab over a sandboxed iframe.
 * Used by the web widget and by the embed widget for non-player URLs.
 * The iframe is rendered ONLY for cross-origin http(s) URLs that /api/preview
 * did not mark as unframeable (see webMode in ./url.ts).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { safeHttpUrl } from '../../../../shared/embed';
import { BrowserIcon, ExternalIcon, LinkCard, ReloadIcon, UrlPrompt, usePreview } from './parts';
import { WEB_SANDBOX, hostLabel, normalizeUrlInput, webMode } from './url';

const ownOrigin = () => (typeof window === 'undefined' ? '' : window.location.origin);

export function WebView({
  url: rawUrl,
  title,
  onNavigate,
  promptTitle = 'Open a web page',
  promptHint = 'Type or paste an address; the page opens inside this card.',
}: {
  url: string;
  title: string;
  onNavigate: (url: string) => void;
  promptTitle?: string;
  promptHint?: string;
}) {
  const url = safeHttpUrl(rawUrl);
  const sameOrigin = !!url && webMode(url, ownOrigin(), null) === 'same-origin';
  const preview = usePreview(url && !sameOrigin ? url : null);
  const mode = webMode(rawUrl, ownOrigin(), preview);
  const [reloadKey, setReloadKey] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => setLoaded(false), [url, reloadKey]);

  if (mode === 'empty' || !url) {
    return (
      <div className="v2-web">
        <UrlPrompt
          icon={<BrowserIcon />}
          title={promptTitle}
          hint={promptHint}
          initial={rawUrl}
          invalid={rawUrl.trim() !== ''}
          onSubmit={onNavigate}
        />
      </div>
    );
  }

  return (
    <div className="v2-web">
      <div className="v2-chrome no-drag">
        <button
          type="button"
          className="v2-chrome-btn"
          aria-label="Reload"
          title="Reload"
          disabled={mode !== 'frame'}
          onClick={() => setReloadKey((k) => k + 1)}
        >
          <ReloadIcon />
        </button>
        <AddressBar url={url} onNavigate={onNavigate} />
        <a
          className="v2-chrome-btn"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open in new tab"
          title="Open in new tab"
        >
          <ExternalIcon />
        </a>
      </div>
      <div className="v2-web-view">
        {mode === 'frame' && (
          <>
            {!loaded && <div className="v2-web-loading" aria-hidden="true" />}
            <iframe
              key={`${url}#${reloadKey}`}
              className={`v2-web-frame ${loaded ? 'loaded' : ''}`}
              src={url}
              title={title || hostLabel(url)}
              sandbox={WEB_SANDBOX}
              referrerPolicy="no-referrer"
              loading="lazy"
              onLoad={() => setLoaded(true)}
            />
          </>
        )}
        {mode === 'checking' && (
          <div className="v2-web-checking" role="status">
            <span className="v2-spinner" aria-hidden="true" />
            <span>Preparing page…</span>
          </div>
        )}
        {(mode === 'card' || mode === 'same-origin') && (
          <div className="v2-web-fallback">
            <LinkCard
              big
              url={url}
              title={preview?.title}
              description={preview?.description}
              image={preview?.image}
              note={
                mode === 'same-origin'
                  ? "For security, the board's own address doesn't open inside a card."
                  : "This site doesn't allow itself to be shown inside other pages."
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** Rounded URL field. Shows the host when idle, the full URL while focused; Enter navigates, Esc reverts. */
function AddressBar({ url, onNavigate }: { url: string; onNavigate: (url: string) => void }) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(url);
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  // A live update (agent changed the URL) refreshes the field unless the user is typing in it.
  useEffect(() => {
    if (!focused) setDraft(url);
  }, [url, focused]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeUrlInput(draft);
    if (!next) {
      setBad(true);
      return;
    }
    setBad(false);
    ref.current?.blur();
    if (next !== url) onNavigate(next);
  };

  const secure = url.startsWith('https:');
  return (
    <form className={`v2-address ${focused ? 'focused' : ''} ${bad ? 'bad' : ''}`} onSubmit={submit}>
      {!focused && (
        <span className={`v2-address-lock ${secure ? '' : 'insecure'}`} aria-hidden="true">
          {secure ? (
            <svg width="9" height="11" viewBox="0 0 9 11">
              <rect x="0.5" y="4.5" width="8" height="6" rx="1.5" fill="currentColor" />
              <path d="M2.2 4.6V3.2a2.3 2.3 0 0 1 4.6 0v1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          ) : (
            '!'
          )}
        </span>
      )}
      <input
        ref={ref}
        className="v2-address-input"
        value={focused ? draft : hostLabel(url)}
        aria-label="Page address"
        aria-invalid={bad || undefined}
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="go"
        onFocus={(e) => {
          setFocused(true);
          setDraft(url);
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onBlur={() => {
          setFocused(false);
          setBad(false);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          if (bad) setBad(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(url);
            e.currentTarget.blur();
          }
        }}
        onPaste={(e) => e.stopPropagation()}
      />
    </form>
  );
}
