import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Widget } from '../../../../shared/types';
import { api } from '../../api';
import { UndoDeleteContext } from '../../undoDelete';
import { buildSrcdoc, themeOf } from './bootstrap';
import { createBridge, pushLine, type Bridge, type BridgeApi, type CardError, type ConsoleLine } from './bridge';
import { subscribeChanges } from './changes';
import type { CardSelf } from './protocol';

/**
 * A custom widget with data.js: sandboxed iframe (allow-scripts only) running
 * the SDK bootstrap + agent code, wired to the board through the bridge.
 * Reloads only when data.html or data.js changes.
 */
export function LiveCard({ widget, dark, editing }: { widget: Widget<'custom'>; dark: boolean; editing: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const bridge = useRef<Bridge | null>(null);
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [error, setError] = useState<CardError | null>(null);
  const [badgeOpen, setBadgeOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const undoDelete = useContext(UndoDeleteContext);
  const undoDeleteRef = useRef(undoDelete);
  undoDeleteRef.current = undoDelete;

  const theme = themeOf(dark);
  const self: CardSelf = { id: widget.id, title: widget.title, w: widget.w, h: widget.h, theme };
  const selfRef = useRef(self);
  selfRef.current = self;
  const state = widget.data.state;
  const stateRef = useRef(state);
  stateRef.current = state;
  const html = typeof widget.data.html === 'string' ? widget.data.html : '';
  const js = typeof widget.data.js === 'string' ? widget.data.js : '';

  useEffect(() => {
    // adash.remove goes through the board's undo-aware delete ("Geri al" toast, DELETE after the undo window).
    const bridgeApi: BridgeApi = {
      ...api,
      async remove(id, beforeSend) {
        const del = undoDeleteRef.current;
        if (!del) {
          beforeSend?.();
          return api.remove(id);
        }
        await api.get(id); // rejects (404) for an unknown id instead of a toast for nothing
        del([id], beforeSend);
        return { ok: true };
      },
    };
    const b = createBridge({
      widgetId: widget.id,
      target: () => frame.current?.contentWindow ?? null,
      api: bridgeApi,
      onLog: (l) => setLines((p) => pushLine(p, l)),
      onError: (e) => {
        setError(e);
        setLines((p) => pushLine(p, { level: 'error', text: e.line ? `${e.message} (satır ${e.line})` : e.message, at: e.at }));
      },
    });
    b.setServerState(stateRef.current);
    bridge.current = b;
    const onMessage = (e: MessageEvent) => {
      b.handle(e);
    };
    window.addEventListener('message', onMessage);
    // A message from the card the page could not read back (e.g. a value nested too deep).
    const onMessageError = (e: MessageEvent) => {
      if (e.source && e.source === frame.current?.contentWindow) {
        setLines((p) => pushLine(p, { level: 'error', text: 'adash: a message from the card could not be read (value not cloneable or nested too deep)', at: Date.now() }));
      }
    };
    window.addEventListener('messageerror', onMessageError);
    const unsubscribe = subscribeChanges((ev) => b.notifyChange(ev));
    // A closed or hidden tab still saves the card's debounced state.
    const onPageHide = () => void b.flush(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void b.flush(true);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('messageerror', onMessageError);
      unsubscribe();
      b.dispose();
      bridge.current = null;
    };
  }, [widget.id]);

  useEffect(() => {
    bridge.current?.setServerState(state);
  }, [state]);

  // Self snapshot for the card; the srcdoc is rebuilt (= reload) only for new code.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const srcdoc = useMemo(() => buildSrcdoc({ html, js, self: selfRef.current }), [html, js]);

  // Compare with the last seen values (not "first run" flags): StrictMode runs effects twice.
  const prev = useRef({ srcdoc, w: widget.w, h: widget.h, theme });
  useEffect(() => {
    if (prev.current.srcdoc === srcdoc) return;
    prev.current.srcdoc = srcdoc;
    bridge.current?.reset();
    setError(null);
    setBadgeOpen(false);
    setLines((p) => pushLine(p, { level: 'info', text: '— yeni kod yüklendi —', at: Date.now() }));
  }, [srcdoc]);

  useEffect(() => {
    bridge.current?.setSelf(selfRef.current);
  }, [widget.title, widget.w, widget.h, theme]);

  useEffect(() => {
    if (prev.current.w === widget.w && prev.current.h === widget.h) return;
    prev.current.w = widget.w;
    prev.current.h = widget.h;
    bridge.current?.emit('resize', { w: widget.w, h: widget.h });
  }, [widget.w, widget.h]);

  useEffect(() => {
    if (prev.current.theme === theme) return;
    prev.current.theme = theme;
    bridge.current?.emit('theme', theme);
  }, [theme]);

  return (
    <div className="sdk-card">
      <iframe
        ref={frame}
        className="custom-frame"
        title={widget.title}
        sandbox="allow-scripts"
        srcDoc={srcdoc}
        referrerPolicy="no-referrer"
      />
      {error && (
        <div className={`sdk-badge ${badgeOpen ? 'open' : ''}`} role="alert">
          {badgeOpen ? (
            <div className="sdk-badge-panel">
              <div className="sdk-badge-msg">{error.message}</div>
              {error.line !== undefined && <div className="sdk-badge-line">js satır {error.line}</div>}
              <div className="sdk-badge-actions">
                <button
                  type="button"
                  className="btn-text"
                  onClick={() => {
                    setDrawer(true);
                    setBadgeOpen(false);
                  }}
                >
                  Konsol
                </button>
                <button type="button" className="btn-text" onClick={() => setError(null)}>
                  Kapat
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="sdk-badge-pill" onClick={() => setBadgeOpen(true)} title={error.message}>
              <span className="sdk-badge-dot" aria-hidden="true">!</span>
              Hata
            </button>
          )}
        </div>
      )}
      {editing && !drawer && (
        <button type="button" className="sdk-console-btn" onClick={() => setDrawer(true)} aria-label="Konsolu aç">
          Konsol{lines.length ? ` · ${lines.length}` : ''}
        </button>
      )}
      {drawer && (
        <div className="sdk-drawer" role="log" aria-label={`${widget.title} konsolu`}>
          <div className="sdk-drawer-head">
            <span>Konsol</span>
            <span className="sdk-drawer-actions">
              <button type="button" className="btn-text" onClick={() => setLines([])}>
                Temizle
              </button>
              <button type="button" className="btn-text" onClick={() => setDrawer(false)}>
                Kapat
              </button>
            </span>
          </div>
          <div className="sdk-drawer-lines">
            {lines.length === 0 ? (
              <div className="sdk-line muted">Henüz satır yok. Kart içinde adash.log(...) ya da console.log(...)</div>
            ) : (
              lines.map((l, i) => (
                <div key={`${l.at}-${i}`} className={`sdk-line ${l.level}`}>
                  {l.text}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
