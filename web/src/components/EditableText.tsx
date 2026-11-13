import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

interface Props {
  value: string;
  onCommit: (next: string) => void;
  /** What to show when not editing; defaults to the value (or placeholder). */
  display?: ReactNode;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  multiline?: boolean;
  inputMode?: 'text' | 'decimal';
  ariaLabel: string;
  disabled?: boolean;
  /** Commit even when the text did not change (rarely needed). */
  commitUnchanged?: boolean;
}

/**
 * Click-to-edit text. While editing, the draft lives here and ignores prop
 * changes, so a live update from the server never clobbers what the user is typing.
 * Enter commits (Cmd/Ctrl+Enter when multiline), Escape cancels, blur commits.
 */
export function EditableText({
  value,
  onCommit,
  display,
  placeholder,
  className,
  inputClassName,
  multiline,
  inputMode = 'text',
  ariaLabel,
  disabled,
  commitUnchanged,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const done = useRef(false);
  // The value when editing began. Commit compares against this, not the live
  // prop: if an agent changes the value while the field is open and the user
  // commits without typing, the agent's write must not be overwritten.
  const initial = useRef(value);

  useEffect(() => {
    if (editing && ref.current) {
      ref.current.focus();
      ref.current.select();
    }
  }, [editing]);

  const start = () => {
    if (disabled) return;
    done.current = false;
    initial.current = value;
    setDraft(value);
    setEditing(true);
  };

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    if (commit && (commitUnchanged || draft !== initial.current)) onCommit(draft);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    } else if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      finish(true);
    }
  };

  if (editing) {
    const common = {
      ref,
      value: draft,
      'aria-label': ariaLabel,
      placeholder,
      className: `inline-input no-drag ${inputClassName ?? ''}`,
      onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
      onBlur: () => finish(true),
      onKeyDown,
    };
    const field = multiline ? (
      <textarea {...common} rows={Math.min(12, Math.max(3, draft.split('\n').length + 1))} />
    ) : (
      <input {...common} inputMode={inputMode} enterKeyHint="done" autoComplete="off" spellCheck={false} />
    );
    // Always a fragment with the field first, so the badge appearing never remounts the input (focus stays).
    return (
      <>
        {field}
        {value !== initial.current && (
          <span className="changed-badge no-drag" title={`Bu sırada değişti: ${value}`}>
            değişti
          </span>
        )}
      </>
    );
  }

  const empty = value === '' && display === undefined;
  return (
    <span
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      className={`editable ${empty ? 'is-empty' : ''} ${className ?? ''}`}
      onClick={(e) => {
        e.stopPropagation();
        start();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          start();
        }
      }}
    >
      {empty ? placeholder : (display ?? value)}
    </span>
  );
}
