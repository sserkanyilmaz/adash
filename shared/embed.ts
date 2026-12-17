/**
 * Pure URL helpers shared by server and web (docs/ARCHITECTURE.md):
 * - safe-URL checks for anything rendered into href/src,
 * - URL -> embeddable player mapping for YouTube and Spotify,
 * - classification of a pasted/dropped URL (embed / image / link).
 * No runtime dependencies; uses only the WHATWG URL global.
 */
import { UPLOAD_NAME_PATTERN, UPLOADS_URL_PREFIX } from './types';

export type EmbedProvider = 'youtube' | 'spotify';

export interface EmbedInfo {
  provider: EmbedProvider;
  /** Player URL for an <iframe src>. Always https. */
  embedUrl: string;
}

function parse(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 4096) return null;
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/** True for an absolute http: or https: URL with a host. Rejects javascript:, data:, file:, relative paths. */
export function isHttpUrl(raw: unknown): boolean {
  const u = parse(raw);
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '';
}

/** Normalized href of an http(s) URL, or null. Use for every user-supplied href/src. */
export function safeHttpUrl(raw: unknown): string | null {
  const u = parse(raw);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:') || u.hostname === '') return null;
  return u.href;
}

/** "/uploads/<name>" with a strictly valid stored name (no traversal, no query). */
export function isUploadPath(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.startsWith(UPLOADS_URL_PREFIX)) return false;
  return UPLOAD_NAME_PATTERN.test(raw.slice(UPLOADS_URL_PREFIX.length));
}

/** Valid image `src`: http(s) URL or a local upload path. */
export function isSafeImageSrc(raw: unknown): boolean {
  return isHttpUrl(raw) || isUploadPath(raw);
}

/** Normalized image src (http(s) href or the upload path verbatim), or null. */
export function safeImageSrc(raw: unknown): string | null {
  if (isUploadPath(raw)) return raw as string;
  return safeHttpUrl(raw);
}

// ---------------------------------------------------------------------------
// YouTube / Spotify
// ---------------------------------------------------------------------------

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_LIST = /^[A-Za-z0-9_-]{2,64}$/;
const YT_EMBED_BASE = 'https://www.youtube-nocookie.com/embed/';

/** "90", "90s", "1m30s", "1h2m3s" -> seconds; anything else -> null. */
function parseStart(raw: string | null): number | null {
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function ytEmbed(id: string, u: URL): string {
  const q = new URLSearchParams();
  const list = u.searchParams.get('list');
  if (list && YT_LIST.test(list)) q.set('list', list);
  const start = parseStart(u.searchParams.get('t') ?? u.searchParams.get('start'));
  if (start !== null && start > 0) q.set('start', String(start));
  const qs = q.toString();
  return YT_EMBED_BASE + id + (qs ? `?${qs}` : '');
}

function youtube(u: URL): string | null {
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') {
    const id = parts[0];
    return id && YT_ID.test(id) ? ytEmbed(id, u) : null;
  }
  if (!YT_HOSTS.has(host)) return null;
  if (parts[0] === 'watch') {
    const id = u.searchParams.get('v');
    return id && YT_ID.test(id) ? ytEmbed(id, u) : null;
  }
  if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') && parts[1]) {
    if (parts[0] === 'embed' && parts[1] === 'videoseries') {
      const list = u.searchParams.get('list');
      return list && YT_LIST.test(list) ? `${YT_EMBED_BASE}videoseries?list=${list}` : null;
    }
    return YT_ID.test(parts[1]) ? ytEmbed(parts[1], u) : null;
  }
  if (parts[0] === 'playlist') {
    const list = u.searchParams.get('list');
    return list && YT_LIST.test(list) ? `${YT_EMBED_BASE}videoseries?list=${list}` : null;
  }
  return null;
}

const SPOTIFY_KINDS = new Set(['track', 'album', 'playlist', 'episode', 'show', 'artist']);
const SPOTIFY_ID = /^[A-Za-z0-9]{10,40}$/;

function spotify(u: URL): string | null {
  if (u.hostname.toLowerCase() !== 'open.spotify.com') return null;
  let parts = u.pathname.split('/').filter(Boolean);
  // Localized links: /intl-tr/track/ID
  if (parts[0]?.startsWith('intl-')) parts = parts.slice(1);
  if (parts[0] === 'embed') parts = parts.slice(1);
  const [kind, id] = parts;
  if (!kind || !id || !SPOTIFY_KINDS.has(kind) || !SPOTIFY_ID.test(id)) return null;
  return `https://open.spotify.com/embed/${kind}/${id}`;
}

/**
 * Map a user URL to an embeddable player, or null (caller then treats it as a
 * plain "web" URL). Non-http(s) schemes always return null.
 */
export function toEmbed(raw: unknown): EmbedInfo | null {
  const u = parse(raw);
  if (!u || !isHttpUrl(raw)) return null;
  const yt = youtube(u);
  if (yt) return { provider: 'youtube', embedUrl: yt };
  const sp = spotify(u);
  if (sp) return { provider: 'spotify', embedUrl: sp };
  return null;
}

// ---------------------------------------------------------------------------
// Paste / drop classification
// ---------------------------------------------------------------------------

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;

/** http(s) URL whose path ends in a common raster image extension (svg deliberately excluded). */
export function isImageUrl(raw: unknown): boolean {
  const u = parse(raw);
  return !!u && isHttpUrl(raw) && IMAGE_EXT.test(u.pathname);
}

export type PastedUrlKind = 'embed' | 'image' | 'link';

/**
 * What widget a pasted/dropped URL becomes: YouTube/Spotify -> embed,
 * image extension -> image, other http(s) -> link. Non-URLs -> null
 * (the canvas turns other text into a sticky).
 */
export function classifyUrl(raw: unknown): PastedUrlKind | null {
  if (!isHttpUrl(raw)) return null;
  if (toEmbed(raw)) return 'embed';
  if (isImageUrl(raw)) return 'image';
  return 'link';
}
