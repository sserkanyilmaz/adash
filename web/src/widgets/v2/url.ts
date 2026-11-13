/**
 * Pure URL helpers for the v2 media widgets (embed, web, link, image).
 * Everything rendered into href/src goes through shared/embed.ts safe-URL helpers.
 */
import { safeHttpUrl, toEmbed } from '../../../../shared/embed';
import type { PreviewResponse } from '../../../../shared/types';

/**
 * Turns what a person typed into a URL field into a safe http(s) href, or null.
 * "example.com/x" -> "https://example.com/x". Any other scheme (javascript:, data:, file:) -> null.
 */
export function normalizeUrlInput(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  // Has an explicit scheme: only http(s) is acceptable.
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(s)) return safeHttpUrl(s);
  if (s.startsWith('//')) return safeHttpUrl(`https:${s}`);
  // Bare host: needs a dot (or localhost) so "hello" is not treated as a URL.
  const host = s.split(/[/?#]/)[0].replace(/:\d+$/, '');
  if (host !== 'localhost' && !/^[^.]+\.[^.]+/.test(host)) return null;
  return safeHttpUrl(`https://${s}`);
}

/** "https://www.example.com/a" -> "example.com". Falls back to the input. */
export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** True when `url` has exactly the given origin (e.g. window.location.origin). */
export function isSameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

export type WebMode =
  /** No URL yet, or not http(s): show the URL input. */
  | 'empty'
  /** Same origin as the dashboard: never frame it (it would get our cookies/API), show the link card. */
  | 'same-origin'
  /** Waiting for /api/preview to say whether the page may be framed. */
  | 'checking'
  /** Cross-origin and frameable (or the preview endpoint itself failed): render the sandboxed iframe. */
  | 'frame'
  /** Preview said frameable=false: show the link card instead of a dead iframe. */
  | 'card';

/**
 * Decides what the web widget shows (docs/SPEC-v2.md "web").
 * `preview` undefined = still loading; null = the preview request itself failed
 * (endpoint missing/unreachable), in which case we try the iframe.
 */
export function webMode(rawUrl: string, origin: string, preview: PreviewResponse | null | undefined): WebMode {
  const url = safeHttpUrl(rawUrl);
  if (!url) return 'empty';
  if (isSameOrigin(url, origin)) return 'same-origin';
  if (preview === undefined) return 'checking';
  if (preview === null) return 'frame';
  return preview.frameable ? 'frame' : 'card';
}

/** Sandbox for the web iframe. Only ever used for cross-origin URLs (see webMode). */
export const WEB_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups';

export type EmbedMode = { kind: 'empty' } | { kind: 'player'; provider: 'youtube' | 'spotify'; src: string } | { kind: 'web'; url: string };

/** Embed widget: YouTube/Spotify player, otherwise behave like "web", or the URL input when unset/invalid. */
export function embedMode(rawUrl: string): EmbedMode {
  const url = safeHttpUrl(rawUrl);
  if (!url) return { kind: 'empty' };
  const e = toEmbed(url);
  if (e) return { kind: 'player', provider: e.provider, src: e.embedUrl };
  return { kind: 'web', url };
}

/** iframe `allow` per provider (what each player documents for its embed code). */
export const EMBED_ALLOW: Readonly<Record<'youtube' | 'spotify', string>> = {
  youtube: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen',
  spotify: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture',
};

/**
 * Sandbox for third-party players: they need scripts + their own origin storage
 * and open "watch on YouTube"/"open in Spotify" in a new tab. The players are
 * cross-origin to us, so allow-same-origin only grants them their own origin.
 */
export const EMBED_SANDBOX =
  'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation';

/** Fields of a link widget that /api/preview can fill, in the shape of a data patch. */
export interface LinkFill {
  title?: string;
  description?: string;
  image?: string;
}

/**
 * Which preview fields to persist on a link widget: only fields that are missing
 * on the widget and present (and safe) in the preview. null = nothing to write.
 */
export function linkFillFromPreview(
  data: { title?: string; description?: string; image?: string },
  preview: PreviewResponse | null | undefined,
): LinkFill | null {
  if (!preview || preview.error) return null;
  const out: LinkFill = {};
  const t = preview.title?.trim();
  const d = preview.description?.trim();
  const img = preview.image ? safeHttpUrl(preview.image) : null;
  if (!data.title && t) out.title = t.slice(0, 300);
  if (!data.description && d) out.description = d.slice(0, 600);
  if (!data.image && img) out.image = img;
  return Object.keys(out).length ? out : null;
}

/** A link widget needs a preview fetch when it has a URL and no fetched fields at all. */
export function linkNeedsPreview(data: { url?: string; title?: string; description?: string; image?: string }): boolean {
  return !!safeHttpUrl(data.url ?? '') && !data.title && !data.description && !data.image;
}
