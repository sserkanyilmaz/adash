import { useEffect, useRef, useState, type ComponentType, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import type { TodoItem } from '../../../shared/types';
import type { SettingsProps, WidgetProps } from './props';
import { RowDelete } from './bits';
import { todoProgress } from './v2/geometry';

/**
 * "todo": checkbox rows (row-based: POST/PATCH/DELETE items).
 * Click a row's text to edit it inline; Enter saves and moves to the next row
 * (from the last row: into the "new task" field). In the new-task field Enter
 * adds the row and keeps the field focused for the next one. Clearing a row's
 * text and saving deletes it. Done rows are struck through and dimmed.
 */
export function TodoWidget({ widget, editing, actions }: WidgetProps<'todo'>) {
  const items = Array.isArray(widget.data.items) ? widget.data.items : [];
  const { done, total } = todoProgress(items);
  const [editingId, setEditingId] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const prevCount = useRef(items.length);

  useEffect(() => {
    if (items.length > prevCount.current && listRef.current) {
      listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }
    prevCount.current = items.length;
  }, [items.length]);

  // The row being edited was deleted by someone else: stop editing it.
  useEffect(() => {
    if (editingId && !items.some((i) => i.id === editingId)) setEditingId(null);
  }, [items, editingId]);

  const next = (id: string) => {
    const idx = items.findIndex((i) => i.id === id);
    const after = items[idx + 1];
    if (after) setEditingId(after.id);
    else {
      setEditingId(null);
      addRef.current?.focus();
    }
  };

  const pct = total ? Math.round((done / total) * 100) : 0;
  const allDone = total > 0 && done === total;

  return (
    <div className={`v2-todo ${allDone ? 'all-done' : ''}`}>
      <div className="v2-todo-head">
        <span className="v2-todo-count num" aria-label={`${total} görevden ${done} tanesi tamam`}>
          {`${done}/${total}`}
        </span>
        <span className="v2-todo-bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </span>
        {allDone && <span className="v2-todo-cheer">Hepsi tamam</span>}
      </div>

      <ul className="v2-todo-list" ref={listRef}>
        {items.map((it) => (
          <TodoRow
            key={it.id}
            item={it}
            editing={editingId === it.id}
            showDelete={editing}
            onStartEdit={() => setEditingId(it.id)}
            onToggle={() => actions.patchItem(widget.id, it.id, { done: !it.done })}
            onCommit={(text, advance) => {
              const t = text.trim();
              if (t === '') actions.deleteItem(widget.id, it.id);
              else if (t !== it.text) actions.patchItem(widget.id, it.id, { text: t });
              if (advance && t !== '') next(it.id);
              else setEditingId((cur) => (cur === it.id ? null : cur));
            }}
            onCancel={() => setEditingId(null)}
            onDelete={() => actions.deleteItem(widget.id, it.id)}
          />
        ))}
      </ul>

      <TodoAdder inputRef={addRef} empty={total === 0} onAdd={(text) => actions.addItem(widget.id, { text, done: false })} />
    </div>
  );
}

function TodoRow({
  item,
  editing,
  showDelete,
  onStartEdit,
  onToggle,
  onCommit,
  onCancel,
  onDelete,
}: {
  item: TodoItem;
  editing: boolean;
  showDelete: boolean;
  onStartEdit: () => void;
  onToggle: () => void;
  onCommit: (text: string, advance: boolean) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  return (
    <li className={`row v2-todo-row ${item.done ? 'done' : ''}`}>
      <label className="v2-check no-drag" onPointerDown={(e) => e.stopPropagation()}>
        <input type="checkbox" checked={item.done} onChange={onToggle} aria-label={item.text || 'Görev'} />
        <span className="v2-check-box" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 12 12">
            <path d="M2.5 6.3 5 8.7l4.6-5.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </label>
      {editing ? (
        <RowInput initial={item.text} onCommit={onCommit} onCancel={onCancel} />
      ) : (
        <span
          role="button"
          tabIndex={0}
          className={`v2-todo-text ${item.text ? '' : 'is-empty'}`}
          onClick={(e) => {
            e.stopPropagation();
            onStartEdit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onStartEdit();
            }
          }}
        >
          {item.text || 'Boş görev'}
        </span>
      )}
      <RowDelete visible={showDelete} onClick={onDelete} />
    </li>
  );
}

/** Local draft while editing, so a live update never overwrites what is being typed. */
function RowInput({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (text: string, advance: boolean) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = (commit: boolean, advance: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(draft, advance);
    else onCancel();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      finish(true, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false, false);
    }
  };
  return (
    <input
      ref={ref}
      className="inline-input no-drag v2-todo-input"
      value={draft}
      aria-label="Görev metni"
      autoComplete="off"
      enterKeyHint="next"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true, false)}
      onKeyDown={onKeyDown}
      onPaste={(e) => e.stopPropagation()}
    />
  );
}

function TodoAdder({
  inputRef,
  empty,
  onAdd,
}: {
  inputRef: RefObject<HTMLInputElement>;
  empty: boolean;
  onAdd: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const ok = await onAdd(t);
    setBusy(false);
    // Keep anything typed while the request was in flight.
    if (ok) setText((cur) => (cur.trim() === t ? '' : cur));
    inputRef.current?.focus();
  };
  return (
    <form className={`v2-todo-add no-drag ${empty ? 'empty' : ''}`} onSubmit={submit}>
      <span className="v2-todo-plus" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 14 14">
          <path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
      <input
        ref={inputRef}
        className="v2-todo-add-input"
        value={text}
        placeholder={empty ? 'İlk görevi yaz, Enter’a bas' : 'Yeni görev'}
        aria-label="Yeni görev"
        autoComplete="off"
        enterKeyHint="enter"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setText('');
            e.currentTarget.blur();
          }
        }}
        onPaste={(e) => e.stopPropagation()}
      />
    </form>
  );
}

/** Everything is edited inline. */
export const TodoSettings: ComponentType<SettingsProps<'todo'>> | null = null;
