import type { ComponentType } from 'react';
import type { SettingsProps, WidgetProps } from './props';
import { WebView } from './v2/WebView';

/**
 * "web": a mini browser card (docs/ARCHITECTURE.md). Cross-origin pages load in an
 * iframe sandboxed with exactly "allow-scripts allow-same-origin allow-forms allow-popups";
 * same-origin, non-http(s) or unframeable pages show the link card instead.
 */
export function WebWidget({ widget, actions }: WidgetProps<'web'>) {
  const url = typeof widget.data.url === 'string' ? widget.data.url : '';
  return (
    <WebView
      url={url}
      title={widget.title}
      onNavigate={(next) => actions.patchWidget(widget.id, { data: { url: next } })}
    />
  );
}

/** The URL is edited in the widget's own address bar; no separate settings panel. */
export const WebSettings: ComponentType<SettingsProps<'web'>> | null = null;
