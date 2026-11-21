import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { TR_MONTHS } from '../../shared/types';
import { adoptTokenFromUrl, getToken, setToken } from './api';
import { useDashboard, type LoadState } from './useDashboard';
import { useBoards } from './useBoards';
import { BoardSwitcher } from './components/BoardSwitcher';
import { Board, type BoardHandle } from './canvas/Board';
import { PageZoomPill, lockViewportMeta } from './components/PageZoomPill';
import { usePresence } from './components/usePresence';
import { VoiceButton, type ToastOptions } from './components/VoiceButton';
import { UndoDeleteContext } from './undoDelete';

const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
/** How long a delete can be undone before the DELETE request is sent. */
const UNDO_MS = 5000;
/** Toasts longer than this wrap, so they get a rounded box instead of a pill. */
const TOAST_LONG_CHARS = 60;

adoptTokenFromUrl();
lockViewportMeta();

function useToday() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  ms: number;
}

interface PendingDelete {
  ids: string[];
  timer: number;
  /** Runs right before the DELETE requests (a live card marks its own-write echo). */
  beforeSend?: () => void;
}

export function App() {
  const [toast, setToast] = useState<Toast | null>(null);
  const [askToken, setAskToken] = useState(false);
  const showToast = useCallback(
    (text: string, opts: ToastOptions = {}) => setToast({ id: Date.now(), text, ms: opts.ms ?? 4200, action: opts.action }),
    [],
  );
  const clearToast = useCallback(() => setToast(null), []);
  const notify = useCallback((text: string) => showToast(text), [showToast]);
  const onError = useCallback((msg: string, status: number) => {
    if (status === 401) {
      setAskToken(true);
      setToast({ id: Date.now(), text: getToken() ? 'Anahtar geçersiz' : 'Bu işlem için anahtar gerekli', ms: 4200 });
      return;
    }
    setToast({ id: Date.now(), text: msg, ms: 4200 });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.ms);
    return () => window.clearTimeout(t);
  }, [toast]);

  const boards = useBoards(onError);
  // What the open board view reports up, for the top bar.
  const [status, setStatus] = useState<{ load: LoadState; live: boolean }>({ load: 'loading', live: false });
  const view = useRef<BoardViewHandle>(null);
  const { load, live } = boards.load === 'error' ? { load: 'error' as const, live: false } : status;

  const tokenSheet = usePresence(askToken);
  const today = useToday();

  return (
    <div className="app">
      <div className="wallpaper" aria-hidden="true" />
      {boards.load === 'error' ? (
        <ServerDown onRetry={() => void boards.refresh()} />
      ) : (
        boards.current && (
          // One view per board: switching remounts it, so viewport, selection,
          // pending saves and the live connection never leak between boards.
          <BoardView
            key={boards.current}
            ref={view}
            boardId={boards.current}
            onStatus={setStatus}
            showToast={showToast}
            clearToast={clearToast}
            notify={notify}
            onError={onError}
          />
        )
      )}
      {boards.load === 'loading' && <div className="loading" aria-label="Yükleniyor" />}

      <header className="topbar cv-ui">
        <div className="topbar-date">
          <div className="weekday">{DAYS[today.getDay()]}</div>
          <h1>
            {today.getDate()} {TR_MONTHS[today.getMonth()]}
          </h1>
        </div>
        {boards.current && (
          <BoardSwitcher
            boards={boards.boards}
            current={boards.current}
            onSelect={boards.select}
            onCreate={boards.create}
            onRename={boards.rename}
            onRemove={boards.remove}
            onRefresh={() => void boards.refresh()}
          />
        )}
        <div className="topbar-actions">
          {!live && load !== 'loading' && (
            <span className="offline" title="Canlı bağlantı yok; yeniden bağlanılıyor">
              Çevrimdışı
            </span>
          )}
          <VoiceButton onToast={showToast} onError={onError} titleOf={(id) => view.current?.titleOf(id)} />
          <button
            type="button"
            className="btn-material round"
            aria-label="Widget ekle"
            title="Widget ekle"
            disabled={load !== 'ready'}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              view.current?.openAdd({ x: r.right - 300, y: r.bottom + 8 });
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </header>

      {tokenSheet.value && (
        <TokenSheet
          closing={tokenSheet.closing}
          onClose={() => setAskToken(false)}
          onSave={(t) => {
            setToken(t);
            setAskToken(false);
            notify('Anahtar kaydedildi; işlemi tekrar dene');
          }}
        />
      )}
      <PageZoomPill />
      <div className="toast-host" aria-live="polite">
        {toast && (
          <div key={toast.id} className={`toast ${toast.action ? 'has-action' : ''} ${toast.text.length > TOAST_LONG_CHARS ? 'is-long' : ''}`}>
            <span>{toast.text}</span>
            {toast.action && (
              <button type="button" className="toast-action" onClick={toast.action.run}>
                {toast.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ServerDown({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="empty">
      <div className="empty-card">
        <h2>Sunucuya ulaşılamadı</h2>
        <p>adash sunucusu çalışıyor mu? Başlatmak için:</p>
        <pre className="cli-block">pnpm dev:server</pre>
        <button type="button" className="btn-pill" onClick={onRetry}>
          Tekrar dene
        </button>
      </div>
    </div>
  );
}

interface BoardViewHandle {
  openAdd(anchor: { x: number; y: number }): void;
  titleOf(id: string): string | undefined;
}

interface BoardViewProps {
  boardId: string;
  onStatus: (s: { load: LoadState; live: boolean }) => void;
  showToast: (text: string, opts?: ToastOptions) => void;
  clearToast: () => void;
  notify: (text: string) => void;
  onError: (msg: string, status: number) => void;
}

/** One board: its widgets, live updates and delete-with-undo. Mounted once per board id. */
const BoardView = forwardRef<BoardViewHandle, BoardViewProps>(function BoardView(
  { boardId, onStatus, showToast, clearToast, notify, onError },
  handleRef,
) {
  const { widgets, load, live, actions, reloadAll, setInteracting } = useDashboard(boardId, onError);

  useEffect(() => {
    onStatus({ load, live });
  }, [load, live, onStatus]);

  // Deletes are hidden at once and sent after UNDO_MS unless "Geri al" is pressed.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef<PendingDelete | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;

  const commitPending = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    window.clearTimeout(p.timer);
    const known = new Set(widgetsRef.current.map((w) => w.id));
    p.beforeSend?.();
    for (const id of p.ids) if (known.has(id)) actionsRef.current.deleteWidget(id);
    setHidden((prev) => {
      const next = new Set(prev);
      for (const id of p.ids) next.delete(id);
      return next;
    });
  }, []);

  const requestDelete = useCallback(
    (ids: string[], beforeSend?: () => void) => {
      if (ids.length === 0) return;
      commitPending();
      const timer = window.setTimeout(commitPending, UNDO_MS);
      pending.current = { ids, timer, beforeSend };
      setHidden((prev) => new Set([...prev, ...ids]));
      const undo = () => {
        if (pending.current?.timer !== timer) return;
        window.clearTimeout(timer);
        pending.current = null;
        setHidden((prev) => {
          const next = new Set(prev);
          for (const id of ids) next.delete(id);
          return next;
        });
        clearToast();
      };
      showToast(ids.length === 1 ? 'Widget silindi' : `${ids.length} widget silindi`, {
        action: { label: 'Geri al', run: undo },
        ms: UNDO_MS,
      });
    },
    [commitPending, showToast, clearToast],
  );

  // Leaving the page or the board within the undo window still deletes.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') commitPending();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', commitPending);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', commitPending);
      if (pending.current) {
        commitPending();
        clearToast(); // its "Geri al" has nothing left to undo
      }
    };
  }, [commitPending, clearToast]);

  const visible = useMemo(
    () => (hidden.size ? widgets.filter((w) => !hidden.has(w.id)) : widgets),
    [widgets, hidden],
  );

  const board = useRef<BoardHandle>(null);
  useImperativeHandle(
    handleRef,
    () => ({
      openAdd: (anchor) => board.current?.openAdd(anchor),
      titleOf: (id) => widgetsRef.current.find((w) => w.id === id)?.title,
    }),
    [],
  );

  return (
    <>
      {load === 'error' ? (
        <ServerDown onRetry={() => void reloadAll()} />
      ) : (
        <UndoDeleteContext.Provider value={requestDelete}>
          <Board
            ref={board}
            boardId={boardId}
            widgets={visible}
            ready={load === 'ready'}
            actions={actions}
            setInteracting={setInteracting}
            onDelete={requestDelete}
            notify={notify}
            onError={onError}
          />
        </UndoDeleteContext.Provider>
      )}
      {load === 'loading' && <div className="loading" aria-label="Yükleniyor" />}
    </>
  );
});

function TokenSheet({
  onClose,
  onSave,
  closing,
}: {
  onClose: () => void;
  onSave: (t: string) => void;
  /** Playing its exit (usePresence). */
  closing: boolean;
}) {
  const [value, setValue] = useState('');
  return (
    <div className={`scrim ${closing ? 'is-closing' : ''}`} onClick={closing ? undefined : onClose}>
      <form
        className="sheet small"
        role="dialog"
        aria-modal="true"
        aria-label="Erişim anahtarı"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSave(value.trim());
        }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="sheet-head">
          <h2>Erişim anahtarı</h2>
          <button type="button" className="btn-text" onClick={onClose}>
            Kapat
          </button>
        </div>
        <p className="sheet-note">
          Sunucu <code>ADASH_TOKEN</code> ile korunuyor. Değişiklik yapmak için anahtarı gir; bu tarayıcıda saklanır.
        </p>
        <input
          autoFocus
          className="field"
          type="password"
          value={value}
          placeholder="Anahtar"
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
        />
        <button type="submit" className="btn-pill wide" disabled={!value.trim()}>
          Kaydet
        </button>
      </form>
    </div>
  );
}
