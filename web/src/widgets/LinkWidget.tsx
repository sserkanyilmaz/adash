import { useEffect, useRef, type ComponentType } from 'react';
import { safeHttpUrl } from '../../../shared/embed';
import type { SettingsProps, WidgetProps } from './props';
import { LinkCard, LinkIcon, UrlPrompt, usePreview } from './v2/parts';
import { linkFillFromPreview, linkNeedsPreview } from './v2/url';

/** A new URL clears the fetched fields so the preview is fetched again for it. */
const urlPatch = (url: string) => ({ data: { url, title: null, description: null, image: null } });

/**
 * "link": compact preview card. When the widget has a URL but no title,
 * description or image yet, GET /api/preview fills the missing fields and they
 * are saved on the widget (PATCH), so every viewer and agent sees them.
 */
export function LinkWidget({ widget, actions }: WidgetProps<'link'>) {
  const data = widget.data;
  const raw = typeof data.url === 'string' ? data.url : '';
  const url = safeHttpUrl(raw);
  const needs = linkNeedsPreview(data);
  const preview = usePreview(needs ? url : null);
  const saved = useRef<string | null>(null);

  useEffect(() => {
    if (!needs) {
      saved.current = null;
      return;
    }
    if (!url || preview === undefined || saved.current === url) return;
    saved.current = url;
    const fill = linkFillFromPreview(data, preview);
    if (fill) actions.patchWidget(widget.id, { data: fill });
  }, [needs, url, preview, data, actions, widget.id]);

  if (!url) {
    return (
      <div className="v2-linkwrap">
        <UrlPrompt
          icon={<LinkIcon />}
          title="Add a link"
          initial={raw}
          invalid={raw.trim() !== ''}
          onSubmit={(next) => actions.patchWidget(widget.id, urlPatch(next))}
        />
      </div>
    );
  }

  // While fetching, show what the preview has (it is not saved until it arrives).
  const live = needs && preview ? preview : undefined;
  return (
    <div className="v2-linkwrap">
      <LinkCard
        url={url}
        title={data.title || live?.title}
        description={data.description || live?.description}
        image={data.image || live?.image}
        loading={needs && preview === undefined}
      />
    </div>
  );
}

function LinkSettingsPanel({ widget, actions, onClose }: SettingsProps<'link'>) {
  const raw = typeof widget.data.url === 'string' ? widget.data.url : '';
  return (
    <div className="settings no-drag" role="dialog" aria-label={`${widget.title} settings`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="settings-title">Link</div>
      <UrlPrompt
        icon={<LinkIcon />}
        title="Change address"
        hint="Title, description and image are fetched again from the new address."
        initial={raw}
        onSubmit={(url) => {
          actions.patchWidget(widget.id, urlPatch(url));
          onClose();
        }}
      >
        <div className="v2-prompt-row">
          <button type="button" className="btn-text" onClick={onClose}>
            Cancel
          </button>
          {raw && (
            <button
              type="button"
              className="btn-text"
              onClick={() => {
                actions.patchWidget(widget.id, urlPatch(raw));
                onClose();
              }}
            >
              Refresh preview
            </button>
          )}
        </div>
      </UrlPrompt>
    </div>
  );
}

export const LinkSettings: ComponentType<SettingsProps<'link'>> | null = LinkSettingsPanel;
