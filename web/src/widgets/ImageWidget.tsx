import { useEffect, useRef, useState, type ComponentType, type DragEvent } from 'react';
import { safeImageSrc } from '../../../shared/embed';
import type { ImageFit } from '../../../shared/types';
import { uploadImage } from '../api';
import { EditableText } from '../components/EditableText';
import type { SettingsProps, WidgetProps } from './props';
import { PhotoIcon, UrlPrompt } from './v2/parts';
import { imageAutoSize } from './v2/geometry';
import { hostLabel } from './v2/url';

/**
 * "image": the photo fills the widget edge to edge (no card chrome).
 * - cover/contain toggle and caption editing while selected,
 * - caption overlay at the bottom,
 * - broken-image state,
 * - a widget still at the default size is resized once to the photo's aspect
 *   ratio after load (through actions.saveLayout, the canvas' own layout call).
 * Empty src: pick/drop a file (uploaded to /api/uploads) or paste a URL.
 */
export function ImageWidget({ widget, editing, actions }: WidgetProps<'image'>) {
  const src = safeImageSrc(widget.data.src);
  const fit: ImageFit = widget.data.fit === 'contain' ? 'contain' : 'cover';
  const caption = typeof widget.data.caption === 'string' ? widget.data.caption : '';
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const resized = useRef<string | null>(null);

  const setData = (data: { src?: string; caption?: string | null; fit?: ImageFit | null }) =>
    actions.patchWidget(widget.id, { data });

  if (!src) {
    return <ImageEmpty widgetId={widget.id} raw={widget.data.src ?? ''} onSrc={(s) => setData({ src: s })} />;
  }

  const onLoad = (img: HTMLImageElement) => {
    setLoaded(src);
    if (resized.current === src) return;
    resized.current = src;
    const next = imageAutoSize({ w: widget.w, h: widget.h }, { width: img.naturalWidth, height: img.naturalHeight });
    if (next) actions.saveLayout([{ id: widget.id, w: next.w, h: next.h }]);
  };

  const broken = failed === src;
  return (
    <figure
      className={`v2-image fit-${fit} ${editing ? 'selected' : ''} ${loaded === src ? 'loaded' : ''} ${broken ? 'broken' : ''}`}
      data-widget-id={widget.id}
    >
      {broken ? (
        <div className="v2-image-broken" role="img" aria-label="Fotoğraf yüklenemedi">
          <PhotoIcon />
          <span>Fotoğraf yüklenemedi</span>
          <span className="v2-image-broken-src">{src.startsWith('/') ? 'yüklenen dosya' : hostLabel(src)}</span>
        </div>
      ) : (
        <>
          {fit === 'contain' && (
            <img className="v2-image-backdrop" src={src} alt="" aria-hidden="true" draggable={false} decoding="async" referrerPolicy="no-referrer" />
          )}
          <img
            key={src}
            className="v2-image-img"
            src={src}
            alt={caption || widget.title || 'Fotoğraf'}
            draggable={false}
            decoding="async"
            loading="lazy"
            referrerPolicy="no-referrer"
            onLoad={(e) => onLoad(e.currentTarget)}
            onError={() => setFailed(src)}
          />
        </>
      )}

      {(caption || editing) && !broken && (
        <figcaption className={`v2-image-caption ${caption ? '' : 'empty'}`}>
          {editing ? (
            <EditableText
              className="v2-image-caption-text"
              value={caption}
              placeholder="Açıklama ekle"
              ariaLabel="Fotoğraf açıklaması"
              onCommit={(v) => setData({ caption: v.trim() === '' ? null : v.trim() })}
            />
          ) : (
            <span className="v2-image-caption-text">{caption}</span>
          )}
        </figcaption>
      )}

      {editing && !broken && (
        <div className="v2-image-tools no-drag" onPointerDown={(e) => e.stopPropagation()}>
          <div className="segmented v2-glass" role="radiogroup" aria-label="Sığdırma">
            <button type="button" role="radio" aria-checked={fit === 'cover'} className={fit === 'cover' ? 'on' : ''} onClick={() => fit !== 'cover' && setData({ fit: 'cover' })}>
              Doldur
            </button>
            <button type="button" role="radio" aria-checked={fit === 'contain'} className={fit === 'contain' ? 'on' : ''} onClick={() => fit !== 'contain' && setData({ fit: 'contain' })}>
              Sığdır
            </button>
          </div>
        </div>
      )}
    </figure>
  );
}

function isFileDrag(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

/** No photo yet: drop a file here, pick one, or give a URL. */
function ImageEmpty({ widgetId, raw, onSrc }: { widgetId: string; raw: string; onSrc: (src: string) => void }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/') && file.type !== '') {
      setError('Yalnızca fotoğraf dosyaları (PNG, JPEG, WebP, GIF, AVIF).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await uploadImage(file);
      const src = safeImageSrc(res.url);
      if (!src) throw new Error('Sunucu geçersiz bir adres döndürdü');
      onSrc(src);
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : 'Yüklenemedi');
    } finally {
      if (live.current) setBusy(false);
    }
  };

  return (
    <div
      className={`v2-image-empty ${over ? 'over' : ''}`}
      data-widget-id={widgetId}
      onDragOver={(e) => {
        if (!isFileDrag(e)) return;
        // This widget takes the file instead of the board creating a new one.
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        void upload(Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/')) ?? e.dataTransfer.files[0]);
      }}
    >
      <UrlPrompt
        icon={busy ? <span className="v2-spinner" /> : <PhotoIcon />}
        title={busy ? 'Yükleniyor…' : 'Fotoğrafı buraya bırak'}
        hint="ya da bir dosya seç, ya da fotoğraf adresini yapıştır"
        initial={raw}
        invalid={raw.trim() !== ''}
        placeholder="https://…/foto.jpg"
        onSubmit={onSrc}
      >
        <button type="button" className="btn-text v2-image-pick" disabled={busy} onClick={() => fileRef.current?.click()}>
          Dosya seç…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          hidden
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {error && (
          <div className="v2-prompt-hint warn" role="alert">
            {error}
          </div>
        )}
      </UrlPrompt>
    </div>
  );
}

/** Replace the photo by URL or with a new upload. */
function ImageSettingsPanel({ widget, actions, onClose }: SettingsProps<'image'>) {
  return (
    <div className="settings no-drag v2-image-settings" role="dialog" aria-label={`${widget.title} ayarları`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="settings-title">Fotoğrafı değiştir</div>
      <ImageEmpty
        widgetId={widget.id}
        raw=""
        onSrc={(src) => {
          actions.patchWidget(widget.id, { data: { src } });
          onClose();
        }}
      />
      <div className="confirm-actions">
        <button type="button" className="btn-text" onClick={onClose}>
          Vazgeç
        </button>
      </div>
    </div>
  );
}

export const ImageSettings: ComponentType<SettingsProps<'image'>> | null = ImageSettingsPanel;
