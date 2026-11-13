/**
 * Paste / drop classification (docs/SPEC-v2.md "Canvas UI" > Creating). Pure.
 * - a URL: YouTube/Spotify -> embed, image extension -> image, else -> link
 * - other text -> sticky
 * Image files are handled by the board (upload first), not here.
 */
import { classifyUrl, safeHttpUrl, toEmbed } from '../../../shared/embed';
import { DEFAULT_SIZES, EMBED_DEFAULT_SIZES, type PixelSize, type WidgetType } from '../../../shared/types';

export interface NewWidgetSpec {
  type: WidgetType;
  title: string;
  data: Record<string, unknown>;
  size: PixelSize;
}

/** Longest sticky text a paste creates (the rest is cut). */
export const STICKY_PASTE_MAX = 10_000;
const TITLE_MAX = 200;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** File-ish name from a URL path ("/a/b/kedi.jpg" -> "kedi"), or null. */
function nameFromPath(url: string): string | null {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    const base = last.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
    return base ? base.slice(0, TITLE_MAX) : null;
  } catch {
    return null;
  }
}

/** Widget to create for pasted or dropped text; null when there is nothing usable. */
export function classifyText(raw: string): NewWidgetSpec | null {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) return null;
  const single = !/\s/.test(text);
  const kind = single ? classifyUrl(text) : null;
  if (kind) {
    const url = safeHttpUrl(text) as string;
    if (kind === 'embed') {
      const provider = toEmbed(url)?.provider ?? 'youtube';
      return {
        type: 'embed',
        title: provider === 'spotify' ? 'Spotify' : 'YouTube',
        data: { url },
        size: { ...EMBED_DEFAULT_SIZES[provider] },
      };
    }
    if (kind === 'image') {
      return { type: 'image', title: nameFromPath(url) ?? 'Fotoğraf', data: { src: url }, size: { ...DEFAULT_SIZES.image } };
    }
    return { type: 'link', title: hostOf(url).slice(0, TITLE_MAX), data: { url }, size: { ...DEFAULT_SIZES.link } };
  }
  return {
    type: 'sticky',
    title: 'Not',
    data: { text: text.slice(0, STICKY_PASTE_MAX) },
    size: { ...DEFAULT_SIZES.sticky },
  };
}

/**
 * URL dragged in from another tab: the first non-comment line of text/uri-list,
 * else text/plain when it is a single http(s) URL. Null when neither holds a URL.
 */
export function droppedUrl(uriList: string, plain: string): string | null {
  for (const line of uriList.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const u = safeHttpUrl(s);
    if (u) return u;
  }
  const p = plain.trim();
  return !/\s/.test(p) && safeHttpUrl(p) ? (safeHttpUrl(p) as string) : null;
}

/** Title for an uploaded photo: the file name without extension, or "Fotoğraf". */
export function titleFromFileName(name: string | undefined): string {
  const base = (name ?? '').replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  // Clipboard screenshots arrive as "image.png": not a useful title.
  if (!base || base.toLowerCase() === 'image') return 'Fotoğraf';
  return base.slice(0, TITLE_MAX);
}

/** Image MIME types the board uploads (svg is never accepted). */
export function isUploadableImage(type: string, name = ''): boolean {
  // Some OSes leave the type empty; the server's magic-byte check has the final say.
  if (!type) return /\.(png|jpe?g|webp|gif|avif)$/i.test(name);
  return /^image\//.test(type) && type !== 'image/svg+xml';
}
