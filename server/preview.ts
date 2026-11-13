import { safeHttpUrl } from '../shared/embed';
import {
  PREVIEW_CACHE_MS,
  PREVIEW_MAX_BYTES,
  PREVIEW_MAX_REDIRECTS,
  PREVIEW_TIMEOUT_MS,
  PREVIEW_USER_AGENT,
  type PreviewResponse,
} from '../shared/types';

export interface PreviewOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  cacheMs?: number;
  /** Max cached entries (oldest evicted first). */
  cacheSize?: number;
}

// ---------------------------------------------------------------------------
// Frameability
// ---------------------------------------------------------------------------

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };

/** Does one CSP source expression (e.g. "https://*.example.com:443", "https:", "*") allow `self`? */
function sourceMatches(src: string, self: URL): boolean {
  const s = src.toLowerCase();
  if (s === '*') return true;
  if (s === "'none'" || s === "'self'") return false; // 'self' = the framed site's origin, never ours
  if (/^[a-z][a-z0-9+.-]*:$/.test(s)) {
    return s === self.protocol || (s === 'http:' && self.protocol === 'https:');
  }
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*|(?:\*\.)?[a-z0-9.-]+)(?::(\d+|\*))?(?:\/.*)?$/.exec(s);
  if (!m) return false;
  const [, scheme, host, port] = m;
  if (scheme) {
    const proto = `${scheme}:`;
    if (!(proto === self.protocol || (proto === 'http:' && self.protocol === 'https:'))) return false;
  } else if (self.protocol !== 'http:' && self.protocol !== 'https:') {
    return false;
  }
  const h = self.hostname.toLowerCase();
  if (host !== '*') {
    if (host.startsWith('*.')) {
      if (!h.endsWith(host.slice(1))) return false;
    } else if (host !== h) {
      return false;
    }
  }
  if (port === '*') return true;
  const selfPort = self.port || DEFAULT_PORTS[self.protocol] || '';
  // Port-less source: matches the default port of our own scheme.
  return selfPort === (port ?? DEFAULT_PORTS[self.protocol]);
}

/**
 * false when X-Frame-Options is DENY/SAMEORIGIN, or any CSP policy's
 * frame-ancestors does not include `selfOrigin`.
 */
export function isFrameable(headers: Headers, selfOrigin: string): boolean {
  const xfo = (headers.get('x-frame-options') ?? '').toLowerCase();
  if (xfo.split(',').some((v) => v.trim() === 'deny' || v.trim() === 'sameorigin')) return false;
  const csp = headers.get('content-security-policy');
  if (!csp) return true;
  let self: URL;
  try {
    self = new URL(selfOrigin);
  } catch {
    return false;
  }
  // Multiple CSP headers are joined with ","; every policy must allow framing.
  for (const policy of csp.split(',')) {
    for (const directive of policy.split(';')) {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (name?.toLowerCase() !== 'frame-ancestors') continue;
      if (!sources.some((src) => sourceMatches(src, self))) return false;
      break; // only the first frame-ancestors directive of a policy counts
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// HTML metadata
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

function clean(s: string | undefined, max: number): string | undefined {
  if (s === undefined) return undefined;
  const t = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : undefined;
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';

/** Attributes of one tag, read by a single forward scan (a regex here was quadratic on hostile tags). */
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const n = tag.length;
  let i = 1; // skip "<name"
  while (i < n && !isSpace(tag[i]) && tag[i] !== '>') i++;
  while (i < n) {
    while (i < n && (isSpace(tag[i]) || tag[i] === '/')) i++;
    if (i >= n || tag[i] === '>') break;
    const ns = i;
    while (i < n && !isSpace(tag[i]) && tag[i] !== '=' && tag[i] !== '>' && tag[i] !== '/') i++;
    const name = tag.slice(ns, i).toLowerCase();
    while (i < n && isSpace(tag[i])) i++;
    if (tag[i] !== '=') {
      if (name && !(name in out)) out[name] = '';
      continue;
    }
    i++;
    while (i < n && isSpace(tag[i])) i++;
    let value: string;
    const q = tag[i];
    if (q === '"' || q === "'") {
      const end = tag.indexOf(q, i + 1);
      if (end === -1) {
        value = tag.slice(i + 1);
        i = n;
      } else {
        value = tag.slice(i + 1, end);
        i = end + 1;
      }
    } else {
      const vs = i;
      while (i < n && !isSpace(tag[i]) && tag[i] !== '>') i++;
      value = tag.slice(vs, i);
    }
    if (name && /^[a-z_:][-a-z0-9_:.]*$/.test(name)) out[name] = value;
  }
  return out;
}

/** Longest tag we parse; anything longer is treated as junk (keeps the scan linear). */
const MAX_TAG = 4096;
const MAX_TITLE = 4096;

/**
 * All `<meta ...>` tags, found in ONE linear pass. A plain `/<meta\b[^>]*>/g`
 * is quadratic on input full of unclosed `<meta ` (every match attempt scans to
 * the end), which let a hostile page block the event loop for seconds.
 */
function metaTags(html: string): string[] {
  const out: string[] = [];
  const start = /<meta\b/gi;
  let gt = -2; // cached position of the next '>' (monotone, so each byte is scanned once)
  let m: RegExpExecArray | null;
  while ((m = start.exec(html))) {
    if (gt < m.index) gt = html.indexOf('>', m.index);
    if (gt === -1) break; // no '>' anywhere after this: nothing else can close
    if (gt - m.index > MAX_TAG) {
      start.lastIndex = gt; // junk run; resume at the next '>'
      continue;
    }
    out.push(html.slice(m.index, gt + 1));
    start.lastIndex = gt + 1;
  }
  return out;
}

/** Text of the first `<title>`, found with single-pass searches (no backtracking). */
function titleText(html: string): string | undefined {
  const open = /<title\b/i.exec(html);
  if (!open) return undefined;
  const gt = html.indexOf('>', open.index);
  if (gt === -1 || gt - open.index > MAX_TAG) return undefined;
  const close = /<\/title\s*>/gi;
  close.lastIndex = gt + 1;
  const end = close.exec(html);
  if (!end) return undefined;
  return html.slice(gt + 1, Math.min(end.index, gt + 1 + MAX_TITLE));
}

export function extractMeta(rawHtml: string, baseUrl: string): Pick<PreviewResponse, 'title' | 'description' | 'image'> {
  // Metadata lives in <head>; never look past it.
  const headEnd = /<\/head\s*>/i.exec(rawHtml);
  const html = headEnd ? rawHtml.slice(0, headEnd.index) : rawHtml;
  const meta: Record<string, string> = {};
  for (const tag of metaTags(html)) {
    const a = attrs(tag);
    const key = (a.property ?? a.name ?? '').toLowerCase();
    if (key && a.content !== undefined && !(key in meta)) meta[key] = a.content;
  }
  const titleTag = titleText(html);
  const title = clean(meta['og:title'] ?? meta['twitter:title'] ?? titleTag, 300);
  const description = clean(meta['og:description'] ?? meta['twitter:description'] ?? meta.description, 1000);
  let image: string | undefined;
  const rawImg = clean(meta['og:image'] ?? meta['og:image:url'] ?? meta['og:image:secure_url'] ?? meta['twitter:image'], 4096);
  if (rawImg) {
    try {
      image = safeHttpUrl(new URL(rawImg, baseUrl).href) ?? undefined;
    } catch {
      image = undefined;
    }
  }
  const out: Pick<PreviewResponse, 'title' | 'description' | 'image'> = {};
  if (title) out.title = title;
  if (description) out.description = description;
  if (image) out.image = image;
  return out;
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, maxBytes - size);
      chunks.push(take);
      size += take.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function decode(bytes: Uint8Array, contentType: string): string {
  const label = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(label || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export class PreviewError extends Error {}

export async function fetchPreview(rawUrl: string, selfOrigin: string, opts: PreviewOptions = {}): Promise<PreviewResponse> {
  const timeoutMs = opts.timeoutMs ?? PREVIEW_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? PREVIEW_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? PREVIEW_MAX_REDIRECTS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new PreviewError(`timed out after ${timeoutMs} ms`)), timeoutMs);
  let url = rawUrl;
  try {
    for (let hop = 0; ; hop++) {
      const safe = safeHttpUrl(url);
      if (!safe) throw new PreviewError(`refusing non-http(s) URL: ${url.slice(0, 200)}`);
      url = safe;
      const res = await fetch(url, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'User-Agent': PREVIEW_USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
        res.body?.cancel().catch(() => {});
        if (hop >= maxRedirects) throw new PreviewError(`too many redirects (max ${maxRedirects})`);
        url = new URL(res.headers.get('location') as string, url).href;
        continue;
      }
      if (!res.ok) {
        res.body?.cancel().catch(() => {});
        throw new PreviewError(`HTTP ${res.status}`);
      }
      const frameable = isFrameable(res.headers, selfOrigin);
      const ct = res.headers.get('content-type') ?? '';
      let meta: Pick<PreviewResponse, 'title' | 'description' | 'image'> = {};
      if (/^\s*(text\/html|application\/xhtml\+xml)/i.test(ct) || ct === '') {
        meta = extractMeta(decode(await readCapped(res, maxBytes), ct), url);
      } else {
        res.body?.cancel().catch(() => {});
      }
      return { url, ...meta, frameable };
    }
  } catch (err) {
    const reason = ctrl.signal.aborted ? ctrl.signal.reason : err;
    const msg =
      reason instanceof PreviewError
        ? reason.message
        : reason instanceof Error
          ? `fetch failed: ${(reason.cause as Error | undefined)?.message ?? reason.message}`
          : 'fetch failed';
    return { url, frameable: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

/** fetchPreview with a small in-memory TTL cache (keyed by our origin + URL). */
export function createPreviewer(opts: PreviewOptions = {}) {
  const cacheMs = opts.cacheMs ?? PREVIEW_CACHE_MS;
  const cacheSize = opts.cacheSize ?? 500;
  const cache = new Map<string, { at: number; value: PreviewResponse }>();
  const inflight = new Map<string, Promise<PreviewResponse>>();

  return async function preview(url: string, selfOrigin: string): Promise<PreviewResponse> {
    const key = `${selfOrigin}\n${url}`;
    const hit = cache.get(key);
    // Failures are cached for a shorter time so a flaky site recovers quickly.
    const ttl = hit?.value.error ? Math.min(cacheMs, 60_000) : cacheMs;
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const pending = inflight.get(key);
    if (pending) return pending;
    const p = fetchPreview(url, selfOrigin, opts).then((value) => {
      cache.delete(key);
      cache.set(key, { at: Date.now(), value });
      while (cache.size > cacheSize) cache.delete(cache.keys().next().value as string);
      return value;
    });
    inflight.set(key, p);
    try {
      return await p;
    } finally {
      inflight.delete(key);
    }
  };
}
