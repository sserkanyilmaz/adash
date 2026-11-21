/**
 * Tiny external store for the board viewport. Pan/zoom write here many times a
 * second; the board applies it to the DOM in one rAF, and only the zoom
 * readout subscribes through React, so panning never re-renders the widgets.
 */
import { DEFAULT_BOARD_ID } from '../../../shared/types';
import { DEFAULT_VIEWPORT, parseViewport, type Viewport } from './geometry';

export const VIEWPORT_STORAGE_KEY = 'adash.viewport.v2';

export interface ViewportStore {
  get(): Viewport;
  set(v: Viewport): void;
  subscribe(fn: (v: Viewport) => void): () => void;
}

export function createViewportStore(initial: Viewport = DEFAULT_VIEWPORT): ViewportStore {
  let current = initial;
  const listeners = new Set<(v: Viewport) => void>();
  return {
    get: () => current,
    set(v) {
      if (v.x === current.x && v.y === current.y && v.zoom === current.zoom) return;
      current = v;
      for (const fn of listeners) fn(v);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Each board remembers its own viewport; the default board keeps the pre-boards key. */
function storageKey(board: string): string {
  return board === DEFAULT_BOARD_ID ? VIEWPORT_STORAGE_KEY : `${VIEWPORT_STORAGE_KEY}.${board}`;
}

/** Saved viewport of a board in this browser, or null (storage blocked, empty or malformed). */
export function loadViewport(board: string = DEFAULT_BOARD_ID): Viewport | null {
  try {
    return parseViewport(localStorage.getItem(storageKey(board)));
  } catch {
    return null;
  }
}

export function saveViewport(v: Viewport, board: string = DEFAULT_BOARD_ID): void {
  try {
    localStorage.setItem(
      storageKey(board),
      JSON.stringify({ x: Math.round(v.x * 10) / 10, y: Math.round(v.y * 10) / 10, zoom: Math.round(v.zoom * 1000) / 1000 }),
    );
  } catch {
    /* storage blocked: the viewport just is not remembered */
  }
}
