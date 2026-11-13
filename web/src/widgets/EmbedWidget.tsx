import { useState, type ComponentType } from 'react';
import type { SettingsProps, WidgetProps } from './props';
import { PlayIcon, UrlPrompt } from './v2/parts';
import { WebView } from './v2/WebView';
import { EMBED_ALLOW, EMBED_SANDBOX, embedMode } from './v2/url';

/**
 * "embed": YouTube (youtube-nocookie) or Spotify player derived with
 * shared/embed.ts toEmbed(). Any other http(s) URL behaves like "web";
 * an empty or unusable URL shows the URL input.
 */
export function EmbedWidget({ widget, actions }: WidgetProps<'embed'>) {
  const raw = typeof widget.data.url === 'string' ? widget.data.url : '';
  const mode = embedMode(raw);
  const setUrl = (url: string) => actions.patchWidget(widget.id, { data: { url } });

  if (mode.kind === 'empty') {
    return (
      <div className="v2-embed">
        <UrlPrompt
          icon={<PlayIcon />}
          title="Video ya da müzik ekle"
          hint="YouTube videosu, listesi ya da Spotify şarkı, albüm, çalma listesi bağlantısı yapıştır."
          initial={raw}
          invalid={raw.trim() !== ''}
          onSubmit={setUrl}
        />
      </div>
    );
  }

  if (mode.kind === 'web') {
    return (
      <WebView
        url={mode.url}
        title={widget.title}
        onNavigate={setUrl}
        promptTitle="Video ya da müzik ekle"
      />
    );
  }

  return <Player key={mode.src} provider={mode.provider} src={mode.src} title={widget.title} />;
}

function Player({ provider, src, title }: { provider: 'youtube' | 'spotify'; src: string; title: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className={`v2-embed v2-player is-${provider} ${loaded ? 'loaded' : ''}`}>
      {!loaded && <div className="v2-web-loading" aria-hidden="true" />}
      <iframe
        className="v2-player-frame"
        src={src}
        title={title || (provider === 'youtube' ? 'YouTube oynatıcı' : 'Spotify oynatıcı')}
        allow={EMBED_ALLOW[provider]}
        allowFullScreen
        sandbox={EMBED_SANDBOX}
        // YouTube refuses to play (error 153) without a referrer; send only our origin.
        referrerPolicy="strict-origin-when-cross-origin"
        loading="lazy"
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}

/** Change the URL from the settings sheet (the player itself has no URL bar). */
function EmbedSettingsPanel({ widget, actions, onClose }: SettingsProps<'embed'>) {
  const raw = typeof widget.data.url === 'string' ? widget.data.url : '';
  return (
    <div className="settings no-drag" role="dialog" aria-label={`${widget.title} ayarları`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="settings-title">Bağlantı</div>
      <UrlPrompt
        icon={<PlayIcon />}
        title="Başka bir video ya da şarkı"
        initial={raw}
        onSubmit={(url) => {
          if (url !== raw) actions.patchWidget(widget.id, { data: { url } });
          onClose();
        }}
      >
        <button type="button" className="btn-text" onClick={onClose}>
          Vazgeç
        </button>
      </UrlPrompt>
    </div>
  );
}

export const EmbedSettings: ComponentType<SettingsProps<'embed'>> | null = EmbedSettingsPanel;
