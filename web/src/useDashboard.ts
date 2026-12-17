import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHANGE_DOM_EVENT,
  SSE_EVENT_NAME,
  type ChangeEvent,
  type CreateWidgetBody,
  type ItemInput,
  type ItemPatch,
  type LayoutItemInput,
  type UpdateWidgetBody,
  type Widget,
} from '../../shared/types';
import { api, ApiError } from './api';
import { appendItemIn, applyWidgetPatch, patchItemIn, removeItemIn } from './optimistic';

export interface Actions {
  patchWidget(id: string, body: UpdateWidgetBody): void;
  addItem(id: string, input: ItemInput): Promise<boolean>;
  patchItem(id: string, itemId: string, patch: ItemPatch): void;
  deleteItem(id: string, itemId: string): void;
  deleteWidget(id: string): void;
  createWidget(body: CreateWidgetBody): Promise<Widget | null>;
  /**
   * Optimistic layout change: applied locally at once, sent as one debounced
   * PUT /api/layout (only fields present in an entry change).
   */
  saveLayout(entries: LayoutItemInput[]): void;
}

/** Debounce for PUT /api/layout (drags, nudges and z changes coalesce into one request). */
export const LAYOUT_SAVE_DEBOUNCE_MS = 300;

export type LoadState = 'loading' | 'ready' | 'error';

/**
 * Owns the widget list of the active board (api.list is scoped to it; `boardId`
 * must not change during the life of the hook: the app remounts per board),
 * talks to the API, and keeps it live through SSE.
 * Every fetch of a widget carries a sequence number so a slow, older response
 * can never overwrite a newer one.
 */
export function useDashboard(boardId: string, onError: (msg: string, status: number) => void) {
  const [widgets, setWidgets] = useState<Widget[]>([]);
  const [load, setLoad] = useState<LoadState>('loading');
  const [live, setLive] = useState(false);

  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;
  const seq = useRef(0);
  const latest = useRef(new Map<string, number>());
  const listSeq = useRef(0);
  /** While the user drags/resizes, layout refreshes wait so the grid does not jump under the pointer. */
  const interacting = useRef(false);
  const pendingReload = useRef(false);
  const loadedOnce = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  /**
   * Layout fields changed locally and not yet confirmed by the server (unsent or
   * in flight). Every fetched widget gets these laid over it, so a refresh that
   * races the debounced PUT never snaps a widget back to its old spot.
   */
  const pendingLayout = useRef(new Map<string, { entry: LayoutItemInput; ver: number }>());
  const unsentLayout = useRef(new Map<string, LayoutItemInput>());
  const layoutVer = useRef(0);
  const layoutTimer = useRef<number | undefined>(undefined);

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError) onErrorRef.current(e.message, e.status);
    else onErrorRef.current(String(e), 0);
  }, []);

  const withPending = useCallback((w: Widget): Widget => {
    const p = pendingLayout.current.get(w.id);
    return p ? overlayLayout(w, p.entry) : w;
  }, []);

  const upsert = useCallback((incoming: Widget) => {
    const w = withPending(incoming);
    setWidgets((prev) => {
      const i = prev.findIndex((p) => p.id === w.id);
      if (i === -1) return [...prev, w];
      const next = prev.slice();
      next[i] = w;
      return next;
    });
  }, [withPending]);

  const drop = useCallback((id: string) => {
    setWidgets((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const reloadAll = useCallback(async () => {
    if (interacting.current) {
      pendingReload.current = true;
      return;
    }
    const mine = ++listSeq.current;
    const mark = ++seq.current;
    try {
      const list = await api.list();
      if (mine !== listSeq.current) return;
      // Per-widget fetches that started after this list call are newer; keep theirs.
      setWidgets((prev) => {
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return list.map((w) => {
          const s = latest.current.get(w.id) ?? 0;
          const old = prevById.get(w.id);
          if (s > mark && old) return old;
          const next = withPending(w);
          // Keep the old object when nothing changed, so a full reload does not re-render every widget.
          return old && JSON.stringify(old) === JSON.stringify(next) ? old : next;
        });
      });
      for (const w of list) {
        if ((latest.current.get(w.id) ?? 0) < mark) latest.current.set(w.id, mark);
      }
      loadedOnce.current = true;
      setLoad('ready');
    } catch (e) {
      if (loadedOnce.current) fail(e);
      else setLoad('error');
    }
  }, [fail, withPending]);

  const refetch = useCallback(
    async (id: string) => {
      const mine = ++seq.current;
      latest.current.set(id, mine);
      try {
        const w = await api.get(id);
        if (latest.current.get(id) !== mine) return;
        if (w.board === boardId) upsert(w);
        else drop(id);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          if (latest.current.get(id) === mine) drop(id);
        }
      }
    },
    [upsert, drop, boardId],
  );

  // Initial load.
  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  // Live updates.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/events');
    let lostConnection = false;
    es.addEventListener('open', () => {
      setLive(true);
      if (lostConnection) {
        lostConnection = false;
        void reloadAll();
      }
    });
    es.addEventListener('error', () => {
      setLive(false);
      lostConnection = true;
    });
    es.addEventListener(SSE_EVENT_NAME, (ev) => {
      let data: ChangeEvent;
      try {
        data = JSON.parse((ev as MessageEvent<string>).data) as ChangeEvent;
      } catch {
        return;
      }
      // Other parts of the UI (the voice pill) watch who is writing.
      window.dispatchEvent(new CustomEvent(CHANGE_DOM_EVENT, { detail: data }));
      if (data.kind === 'board' || data.kind === 'agent') return; // board list: the app's; agent progress: the voice pill's
      if (data.kind === 'delete') {
        latest.current.set(data.id, ++seq.current);
        drop(data.id);
      } else if (data.kind === 'layout' || data.id === '*') {
        // A layout save on another board touches none of our widgets.
        const mine = new Set(widgetsRef.current.map((w) => w.id));
        if (!data.ids || data.ids.some((id) => mine.has(id))) void reloadAll();
      } else if (data.board !== undefined && data.board !== boardId) {
        // Created or changed on another board, or moved away from this one.
        latest.current.set(data.id, ++seq.current);
        drop(data.id);
      } else {
        void refetch(data.id);
      }
    });
    return () => es.close();
  }, [reloadAll, refetch, drop, boardId]);

  const findWidget = (id: string) => widgetsRef.current.find((w) => w.id === id);

  /** Send every unsent layout change now (one PUT). Ids deleted meanwhile are dropped: the server rejects unknown ids. */
  const flushLayout = useCallback(() => {
    window.clearTimeout(layoutTimer.current);
    if (unsentLayout.current.size === 0) return;
    const known = new Set(widgetsRef.current.map((w) => w.id));
    const entries = [...unsentLayout.current.values()].filter((e) => known.has(e.id));
    unsentLayout.current.clear();
    for (const id of [...pendingLayout.current.keys()]) if (!known.has(id)) pendingLayout.current.delete(id);
    if (entries.length === 0) return;
    const sent = new Map(entries.map((e) => [e.id, pendingLayout.current.get(e.id)?.ver ?? 0]));
    const settle = () => {
      for (const [id, ver] of sent) if (pendingLayout.current.get(id)?.ver === ver) pendingLayout.current.delete(id);
    };
    api.putLayout(entries).then(settle, (e) => {
      settle();
      fail(e);
      void reloadAll();
    });
  }, [fail, reloadAll]);

  // A tab that is closed or hidden right after a drag still saves it.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushLayout();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flushLayout);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flushLayout);
      // Unmount = switching boards: the last drag still has to reach the server.
      flushLayout();
    };
  }, [flushLayout]);

  const actions: Actions = useMemo(
    () => ({
      patchWidget(id, body) {
        const w = findWidget(id);
        if (w) {
          latest.current.set(id, ++seq.current);
          upsert(applyWidgetPatch(w, body));
        }
        api
          .patch(id, body)
          .then(() => refetch(id))
          .catch((e) => {
            fail(e);
            void refetch(id);
          });
      },
      async addItem(id, input) {
        try {
          const item = await api.addItem(id, input);
          const w = findWidget(id);
          if (w) {
            latest.current.set(id, ++seq.current);
            upsert(appendItemIn(w, item));
          }
          void refetch(id);
          return true;
        } catch (e) {
          fail(e);
          return false;
        }
      },
      patchItem(id, itemId, patch) {
        const w = findWidget(id);
        if (w) {
          latest.current.set(id, ++seq.current);
          upsert(patchItemIn(w, itemId, patch));
        }
        api
          .patchItem(id, itemId, patch)
          .then(() => refetch(id))
          .catch((e) => {
            fail(e);
            void refetch(id);
          });
      },
      deleteItem(id, itemId) {
        const w = findWidget(id);
        if (w) {
          latest.current.set(id, ++seq.current);
          upsert(removeItemIn(w, itemId));
        }
        api
          .deleteItem(id, itemId)
          .then(() => refetch(id))
          .catch((e) => {
            fail(e);
            void refetch(id);
          });
      },
      deleteWidget(id) {
        latest.current.set(id, ++seq.current);
        pendingLayout.current.delete(id);
        unsentLayout.current.delete(id);
        drop(id);
        api.remove(id).catch((e) => {
          fail(e);
          void reloadAll();
        });
      },
      async createWidget(body) {
        try {
          const w = await api.create(body);
          latest.current.set(w.id, ++seq.current);
          upsert(w);
          return w;
        } catch (e) {
          fail(e);
          return null;
        }
      },
      saveLayout(entries) {
        if (entries.length === 0) return;
        const byId = new Map<string, LayoutItemInput>();
        for (const e of entries) byId.set(e.id, { ...byId.get(e.id), ...e });
        setWidgets((prev) =>
          prev.map((w) => {
            const e = byId.get(w.id);
            return e ? overlayLayout(w, e) : w;
          }),
        );
        for (const e of byId.values()) {
          latest.current.set(e.id, ++seq.current);
          const merged = { ...pendingLayout.current.get(e.id)?.entry, ...e };
          pendingLayout.current.set(e.id, { entry: merged, ver: ++layoutVer.current });
          unsentLayout.current.set(e.id, { ...unsentLayout.current.get(e.id), ...e });
        }
        window.clearTimeout(layoutTimer.current);
        layoutTimer.current = window.setTimeout(flushLayout, LAYOUT_SAVE_DEBOUNCE_MS);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [upsert, drop, refetch, reloadAll, fail, flushLayout],
  );

  const setInteracting = useCallback(
    (v: boolean) => {
      interacting.current = v;
      if (!v && pendingReload.current) {
        pendingReload.current = false;
        void reloadAll();
      }
    },
    [reloadAll],
  );

  return { widgets, load, live, actions, reloadAll, setInteracting, flushLayout };
}

/** Lay the given layout fields over a widget (fields absent in the entry stay). */
function overlayLayout(w: Widget, e: LayoutItemInput): Widget {
  let next: Widget | null = null;
  for (const k of ['x', 'y', 'w', 'h', 'z'] as const) {
    const v = e[k];
    if (v !== undefined && v !== w[k]) {
      next ??= { ...w };
      next[k] = v;
    }
  }
  return next ?? w;
}
