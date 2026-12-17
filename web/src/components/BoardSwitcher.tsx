import { useEffect, useRef, useState } from 'react';
import { BOARD_NAME_MAX, type Board } from '../../../shared/types';
import { usePresence } from './usePresence';

interface Props {
  boards: Board[];
  current: string;
  onSelect: (id: string) => void;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  /** Deletes the board and its widgets. */
  onRemove: (id: string) => Promise<boolean>;
  /** Re-read the list (widget counts) before the delete confirmation shows a number. */
  onRefresh: () => void;
}

/** What the popover under the tabs is doing: naming a new board, or editing the open one. */
type Pop = { mode: 'new' } | { mode: 'edit'; id: string };

/**
 * Board tabs in the top bar. Tap a tab to switch; tap the open tab to rename
 * or delete it; "+" adds a board.
 */
export function BoardSwitcher({ boards, current, onSelect, onCreate, onRename, onRemove, onRefresh }: Props) {
  const [pop, setPop] = useState<Pop | null>(null);
  const presence = usePresence(pop);
  const rootRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  // Outside press or Escape closes the popover.
  useEffect(() => {
    if (!pop) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setPop(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPop(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pop]);

  // The open tab stays in view when there are more tabs than fit.
  useEffect(() => {
    tabsRef.current?.querySelector('.board-tab.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, boards.length]);

  const editing = presence.value?.mode === 'edit' ? boards.find((b) => b.id === (presence.value as { id: string }).id) : undefined;

  return (
    <div className="board-switch" ref={rootRef}>
      <div className="board-tabs" ref={tabsRef} role="tablist" aria-label="Boards">
        {boards.map((b) => {
          const active = b.id === current;
          return (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`board-tab ${active ? 'is-active' : ''}`}
              title={active ? 'Rename / delete' : b.name}
              onClick={() => {
                if (!active) {
                  setPop(null);
                  onSelect(b.id);
                } else if (pop?.mode === 'edit') {
                  setPop(null);
                } else {
                  onRefresh();
                  setPop({ mode: 'edit', id: b.id });
                }
              }}
            >
              {b.name}
            </button>
          );
        })}
        <button
          type="button"
          className="board-tab board-add"
          aria-label="New board"
          title="New board"
          onClick={() => setPop(pop?.mode === 'new' ? null : { mode: 'new' })}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {presence.value && (
        <BoardPop
          // A fresh form per target, so the field starts from that board's name.
          key={presence.value.mode === 'edit' ? presence.value.id : 'new'}
          closing={presence.closing}
          board={editing}
          canDelete={boards.length > 1}
          onSubmit={async (name) => {
            const ok = editing ? name === editing.name || (await onRename(editing.id, name)) : await onCreate(name);
            if (ok) setPop(null);
          }}
          onDelete={async () => {
            if (editing && (await onRemove(editing.id))) setPop(null);
          }}
        />
      )}
    </div>
  );
}

function BoardPop({
  board,
  canDelete,
  closing,
  onSubmit,
  onDelete,
}: {
  /** The board being edited; undefined = naming a new one. */
  board: Board | undefined;
  canDelete: boolean;
  closing: boolean;
  onSubmit: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(board?.name ?? '');
  const [busy, setBusy] = useState(false);
  /** Delete is two presses: the second one names what goes with the board. */
  const [confirm, setConfirm] = useState(false);
  const trimmed = name.trim();

  const run = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await job();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={`board-pop ${closing ? 'is-closing' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed) void run(() => onSubmit(trimmed));
      }}
    >
      <div className="board-pop-row">
        <input
          autoFocus
          className="field"
          value={name}
          maxLength={BOARD_NAME_MAX}
          placeholder={board ? 'Board name' : 'New board name (School, Family...)'}
          aria-label="Board name"
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          autoComplete="off"
        />
        <button type="submit" className="btn-pill" disabled={!trimmed || busy}>
          {board ? 'Save' : 'Add'}
        </button>
      </div>
      {board && canDelete && (
        <button
          type="button"
          className={`board-del ${confirm ? 'is-armed' : ''}`}
          disabled={busy}
          onClick={() => (confirm ? void run(onDelete) : setConfirm(true))}
        >
          {!confirm
            ? 'Delete board'
            : board.widgets > 0
              ? `Delete with ${board.widgets} widget${board.widgets === 1 ? '' : 's'} (can't be undone)`
              : 'Yes, delete'}
        </button>
      )}
    </form>
  );
}
