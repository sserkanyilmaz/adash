import { useLayoutEffect, useState } from 'react';
import { EditableText } from '../components/EditableText';
import { Markdown } from '../components/Markdown';
import { useSize } from '../useSize';
import type { WidgetProps } from './props';

export function NoteWidget({ widget, actions }: WidgetProps<'note'>) {
  const text = typeof widget.data.text === 'string' ? widget.data.text : '';
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const [overflows, setOverflows] = useState(false);
  // Fade the bottom edge only when the note is taller than the card.
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('.note-text');
    setOverflows(Boolean(el && el.scrollHeight > el.clientHeight + 1));
  }, [ref, text, width, height]);
  return (
    <div className="note" ref={ref}>
      <EditableText
        className={`note-text ${overflows ? 'overflows' : ''}`}
        inputClassName="note-input"
        multiline
        value={text}
        display={text.trim() ? <Markdown text={text} /> : undefined}
        placeholder="Not yazmak için dokun"
        ariaLabel="Not metni"
        onCommit={(v) => actions.patchWidget(widget.id, { data: { text: v } })}
      />
    </div>
  );
}
