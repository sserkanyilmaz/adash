import type { Widget } from '../../../shared/types';
import type { Actions } from '../useDashboard';
import { EditableText } from './EditableText';
import { ChartKindToggle } from '../widgets/ChartWidget';
import { findWidgetMeta, playerProvider, widgetComponent, widgetSettings } from '../widgets/registry';
import { usePresence } from './usePresence';

function Body({ widget, editing, actions }: { widget: Widget; editing: boolean; actions: Actions }) {
  const Component = widgetComponent(widget);
  if (!Component) return <div className="hint">Bilinmeyen tür</div>;
  return <Component widget={widget} editing={editing} actions={actions} />;
}

/**
 * One widget's surface on the board. Chrome cards get the Apple material card
 * with a caption header (the drag strip); `noChrome` types (sticky, image,
 * frame) draw their own surface. An embed showing a YouTube/Spotify player
 * has no header: the player fills the card edge to edge (the canvas adds a
 * grab strip). `selected` is passed to the widget as `editing`: v2 has no
 * board-wide edit mode. The settings panel plays a short exit before unmounting.
 */
export function WidgetCard({
  widget,
  selected,
  actions,
  settingsOpen,
  onCloseSettings,
}: {
  widget: Widget;
  selected: boolean;
  actions: Actions;
  settingsOpen: boolean;
  onCloseSettings: () => void;
}) {
  const meta = findWidgetMeta(widget.type);
  const Settings = widgetSettings(widget);
  const presence = usePresence(settingsOpen && selected && !!Settings);
  const settings =
    presence.value && Settings ? <Settings widget={widget} actions={actions} onClose={onCloseSettings} /> : null;
  const closing = presence.closing ? 'settings-closing' : '';

  if (meta?.noChrome) {
    return (
      <div className={`bare-surface type-${widget.type} ${closing}`} aria-label={widget.title}>
        <Body widget={widget} editing={selected} actions={actions} />
        {settings}
      </div>
    );
  }

  const provider = playerProvider(widget);
  if (provider) {
    return (
      <article className={`card type-${widget.type} is-player is-${provider} ${closing}`} aria-label={widget.title}>
        <div className="card-body">
          <Body widget={widget} editing={selected} actions={actions} />
        </div>
        {settings}
      </article>
    );
  }

  const bare = widget.type === 'custom';
  return (
    <article className={`card type-${widget.type} ${bare ? 'bare' : ''} ${closing}`} aria-label={widget.title}>
      <header className="card-head">
        {selected ? (
          <EditableText
            className="card-title"
            inputClassName="title-input"
            value={widget.title}
            ariaLabel="Başlık"
            onCommit={(v) => v.trim() && v.trim() !== widget.title && actions.patchWidget(widget.id, { title: v.trim() })}
          />
        ) : (
          <h2 className="card-title">{widget.title}</h2>
        )}
        {selected && widget.type === 'chart' && <ChartKindToggle widget={widget} editing={selected} actions={actions} />}
      </header>
      <div className="card-body">
        <Body widget={widget} editing={selected} actions={actions} />
      </div>
      {settings}
    </article>
  );
}
