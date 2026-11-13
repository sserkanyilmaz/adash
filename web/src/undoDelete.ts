import { createContext } from 'react';

/**
 * The board's undo-aware delete (App requestDelete): hides the widgets at once,
 * shows the "Geri al" toast and sends the DELETE after the undo window.
 * `beforeSend` runs right before the DELETE requests go out (not on undo).
 * Widgets that delete on the user's behalf (live JS cards: adash.remove) use it
 * so they get the same undo as the toolbar trash.
 */
export type UndoableDelete = (ids: string[], beforeSend?: () => void) => void;

export const UndoDeleteContext = createContext<UndoableDelete | null>(null);
