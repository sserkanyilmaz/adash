import type { ComponentType } from 'react';
import { EditableText } from '../components/EditableText';
import type { SettingsProps, WidgetProps } from './props';
import { frameColor } from './v2/colors';
import { ColorSwatches } from './v2/parts';

/**
 * "frame": a soft tinted region with a large label (= the widget title), drawn
 * behind other widgets (server gives it the lowest z). Purely visual: the canvas
 * moves the widgets whose centers lie inside when the frame is dragged.
 * The label and color are editable while the frame is selected.
 */
export function FrameWidget({ widget, editing, actions }: WidgetProps<'frame'>) {
  const color = frameColor(widget.data.color);
  return (
    <section className={`v2-frame paper-${color} ${editing ? 'selected' : ''}`} aria-label={widget.title || 'Çerçeve'}>
      <header className="v2-frame-head">
        {editing ? (
          <EditableText
            className="v2-frame-label"
            inputClassName="v2-frame-label-input"
            value={widget.title}
            placeholder="Çerçeve adı"
            ariaLabel="Çerçeve adı"
            onCommit={(v) => v.trim() && actions.patchWidget(widget.id, { title: v.trim() })}
          />
        ) : (
          <h2 className="v2-frame-label">{widget.title}</h2>
        )}
        {editing && (
          <ColorSwatches
            className="v2-frame-colors"
            value={color}
            onChange={(c) => actions.patchWidget(widget.id, { data: { color: c } })}
          />
        )}
      </header>
    </section>
  );
}

/** Title and color are edited on the frame itself. */
export const FrameSettings: ComponentType<SettingsProps<'frame'>> | null = null;
