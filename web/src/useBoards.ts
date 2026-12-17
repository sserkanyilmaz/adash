import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANGE_DOM_EVENT, type Board, type ChangeEvent } from '../../shared/types';
import { api, ApiError, setActiveBoard } from './api';

const LAST_BOARD_KEY = 'adash.board';

function boardFromHash(): string | null {
  try {
    return decodeURIComponent(window.location.hash.replace(/^#/, '')) || null;
  } catch {
    return null;
  }
}

function lastBoard(): string | null {
  try {
    return localStorage.getItem(LAST_BOARD_KEY);
  } catch {
    return null;
  }
}

/** Board to open: the one in the address (#school), else the last one used here, else the first. */
export function pickBoard(boards: Board[], wanted: (string | null)[]): string | null {
  for (const id of wanted) if (id && boards.some((b) => b.id === id)) return id;
  return boards[0]?.id ?? null;
}

export type BoardsLoad = 'loading' | 'ready' | 'error';

/**
 * The board list and which board is open. The open board lives in the address
 * hash, so each board has its own link and the back button switches boards.
 */
export function useBoards(onError: (msg: string, status: number) => void) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [load, setLoad] = useState<BoardsLoad>('loading');
  const [wanted, setWanted] = useState<string | null>(() => boardFromHash() ?? lastBoard());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const seq = useRef(0);

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError) onErrorRef.current(e.message, e.status);
    else onErrorRef.current(String(e), 0);
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const list = await api.boards();
      if (mine !== seq.current) return;
      setBoards(list);
      setLoad('ready');
    } catch {
      if (mine === seq.current) setLoad((l) => (l === 'ready' ? l : 'error'));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = (ev: Event) => {
      if ((ev as CustomEvent<ChangeEvent>).detail?.kind === 'board') void refresh();
    };
    const onHash = () => setWanted(boardFromHash());
    window.addEventListener(CHANGE_DOM_EVENT, onChange);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener(CHANGE_DOM_EVENT, onChange);
      window.removeEventListener('hashchange', onHash);
    };
  }, [refresh]);

  const current = load === 'ready' ? pickBoard(boards, [wanted, lastBoard()]) : null;
  // Scope api.list/api.create before the board view mounts and fetches.
  if (current) setActiveBoard(current);

  // Keep the address and the remembered board in step with what is shown.
  useEffect(() => {
    if (!current) return;
    try {
      localStorage.setItem(LAST_BOARD_KEY, current);
    } catch {
      /* storage blocked */
    }
    if (boardFromHash() !== current) {
      const url = new URL(window.location.href);
      url.hash = current;
      window.history.replaceState(null, '', url.toString());
    }
  }, [current]);

  const select = useCallback((id: string) => {
    if (boardFromHash() !== id) {
      const url = new URL(window.location.href);
      url.hash = id;
      window.history.pushState(null, '', url.toString());
    }
    setWanted(id);
  }, []);

  const create = useCallback(
    async (name: string): Promise<boolean> => {
      try {
        const b = await api.createBoard(name);
        await refresh();
        select(b.id);
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [refresh, select, fail],
  );

  const rename = useCallback(
    async (id: string, name: string): Promise<boolean> => {
      try {
        await api.renameBoard(id, name);
        await refresh();
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [refresh, fail],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await api.removeBoard(id);
        await refresh();
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [refresh, fail],
  );

  return { boards, load, current, select, create, rename, remove, refresh };
}
