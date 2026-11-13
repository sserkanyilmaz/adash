/**
 * Pure canvas math (docs/SPEC-v2.md "Canvas UI"). No DOM, no React: everything
 * here is unit-tested in geometry.test.ts.
 *
 * Coordinate model: a Viewport {x, y, zoom} maps world -> screen as
 *   screen = world * zoom + (x, y)
 * where screen is relative to the board element's top-left corner.
 */
import {
  DEFAULT_SIZES,
  MIN_SIZES,
  SNAP_PX,
  ZOOM_MAX,
  ZOOM_MIN,
  type LayoutItemInput,
  type PixelSize,
  type WidgetType,
} from '../../../shared/types';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** Geometry the canvas needs from a widget. */
export interface Placed extends Rect {
  id: string;
  type: WidgetType;
  z: number;
}

export const DEFAULT_VIEWPORT: Viewport = { x: 64, y: 96, zoom: 1 };

// ---------------------------------------------------------------------------
// Viewport transforms
// ---------------------------------------------------------------------------

/**
 * Lowest zoom "Tümünü sığdır" may use. Below ZOOM_MIN so a wide board still
 * fits on a phone; manual zooming never goes lower than ZOOM_MIN (or the
 * current zoom, when a fit already went below it).
 */
export const FIT_ZOOM_MIN = 0.05;

/** Clamp to [ZOOM_MIN, ZOOM_MAX]; `floor` (>= FIT_ZOOM_MIN) lowers the minimum when it is below ZOOM_MIN. */
export function clampZoom(z: number, floor: number = ZOOM_MIN): number {
  if (!Number.isFinite(z)) return 1;
  const min = Math.min(ZOOM_MIN, Math.max(FIT_ZOOM_MIN, Number.isFinite(floor) ? floor : ZOOM_MIN));
  return Math.min(ZOOM_MAX, Math.max(min, z));
}

export function screenToWorld(v: Viewport, p: Point): Point {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}

export function worldToScreen(v: Viewport, p: Point): Point {
  return { x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y };
}

/** Change zoom while keeping the world point under `screenPt` fixed on screen. */
export function zoomAt(v: Viewport, screenPt: Point, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom, v.zoom);
  const w = screenToWorld(v, screenPt);
  return { zoom, x: screenPt.x - w.x * zoom, y: screenPt.y - w.y * zoom };
}

export function panBy(v: Viewport, dx: number, dy: number): Viewport {
  return { ...v, x: v.x + dx, y: v.y + dy };
}

/** Wheel delta in pixels (deltaMode 1 = lines, 2 = pages). */
export function normalizeWheel(
  e: { deltaX: number; deltaY: number; deltaMode: number; shiftKey?: boolean },
  pageHeight = 800,
): Point {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight : 1;
  let dx = e.deltaX * k;
  let dy = e.deltaY * k;
  // A plain mouse wheel with Shift scrolls sideways on platforms that do not swap axes themselves.
  if (e.shiftKey && dx === 0) {
    dx = dy;
    dy = 0;
  }
  return { x: dx, y: dy };
}

/**
 * Zoom factor for one ctrl/⌘+wheel event. Trackpad pinch sends small deltas
 * many times per second; a mouse wheel sends ~100 per notch, so each event is
 * capped to keep one notch around 25%.
 */
export function wheelZoomFactor(deltaY: number): number {
  const d = Math.max(-30, Math.min(30, deltaY));
  return Math.exp(-d * 0.01);
}

/**
 * Two-finger pinch: zoom by the distance ratio around the start midpoint, and
 * pan by the midpoint's movement (the world point under the fingers stays put).
 */
export function pinchViewport(start: Viewport, c0: Point, d0: number, c1: Point, d1: number): Viewport {
  const ratio = d0 > 0 && d1 > 0 ? d1 / d0 : 1;
  const zoom = clampZoom(start.zoom * ratio, start.zoom);
  const w = screenToWorld(start, c0);
  return { zoom, x: c1.x - w.x * zoom, y: c1.y - w.y * zoom };
}

/** Viewport that shows `rects` inside `size` with `pad` screen pixels around them. Null for no rects. */
export function fitViewport(
  rects: readonly Rect[],
  size: PixelSize,
  pad: { top: number; right: number; bottom: number; left: number } = { top: 64, right: 64, bottom: 64, left: 64 },
  maxZoom = 1,
): Viewport | null {
  const b = boundsOf(rects);
  if (!b) return null;
  const availW = Math.max(40, size.w - pad.left - pad.right);
  const availH = Math.max(40, size.h - pad.top - pad.bottom);
  const zoom = clampZoom(Math.min(availW / Math.max(1, b.w), availH / Math.max(1, b.h), maxZoom), FIT_ZOOM_MIN);
  const cx = pad.left + availW / 2;
  const cy = pad.top + availH / 2;
  return { zoom, x: cx - (b.x + b.w / 2) * zoom, y: cy - (b.y + b.h / 2) * zoom };
}

/** Dot-grid spacing on screen: the world grid doubles until the dots are at least `minGap` apart. */
export function dotSpacing(zoom: number, base = 24, minGap = 14): number {
  let s = base * zoom;
  let guard = 0;
  while (s < minGap && guard++ < 20) s *= 2;
  return s;
}

/** Parse a persisted viewport; null when missing, malformed or non-finite. */
export function parseViewport(raw: string | null | undefined): Viewport | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Viewport> | null;
    if (!v || typeof v !== 'object') return null;
    const { x, y, zoom } = v;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof zoom !== 'number') return null;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) return null;
    return { x, y, zoom: clampZoom(zoom, FIT_ZOOM_MIN) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Rects
// ---------------------------------------------------------------------------

export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Rect spanned by two corner points (any order). */
export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** True when the rects overlap with positive area (touching edges do not count). */
export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** `inner` lies entirely inside `outer` (edges inclusive). */
export function containsRect(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

/**
 * Rubber band: ids of every widget the band overlaps. A frame is picked only
 * when fully enclosed (it is big and drags its contents, so merely touching
 * one must not select it).
 */
export function bandHits(band: Rect, items: readonly Placed[]): string[] {
  if (band.w <= 0 && band.h <= 0) return [];
  return items
    .filter((it) => (it.type === 'frame' ? containsRect(band, it) : intersects(band, it)))
    .map((it) => it.id);
}

export function centerOf(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** Center of `inner` lies inside `outer` (edges inclusive). */
export function centerInside(inner: Rect, outer: Rect): boolean {
  const c = centerOf(inner);
  return c.x >= outer.x && c.x <= outer.x + outer.w && c.y >= outer.y && c.y <= outer.y + outer.h;
}

/** Widgets a frame carries when dragged: every other widget whose center lies inside it. */
export function frameChildren(frame: Placed, items: readonly Placed[]): string[] {
  return items.filter((it) => it.id !== frame.id && centerInside(it, frame)).map((it) => it.id);
}

/** Everything a drag of `selected` moves: the selection plus the contents of selected frames. */
export function dragSet(selected: Iterable<string>, items: readonly Placed[]): string[] {
  const byId = new Map(items.map((it) => [it.id, it]));
  const out = new Set<string>();
  for (const id of selected) {
    const it = byId.get(id);
    if (!it) continue;
    out.add(id);
    if (it.type === 'frame') for (const c of frameChildren(it, items)) out.add(c);
  }
  return [...out];
}

// ---------------------------------------------------------------------------
// Snapping, moving, resizing
// ---------------------------------------------------------------------------

export function snap(v: number, grid = SNAP_PX, enabled = true): number {
  if (!enabled || grid <= 0) return Math.round(v);
  return Math.round(v / grid) * grid;
}

/**
 * Delta to apply to every dragged widget: the primary widget's top-left lands
 * on the snap grid, the rest keep their offsets to it.
 */
export function snappedDelta(primary: Point, dx: number, dy: number, snapOn: boolean): Point {
  return { x: snap(primary.x + dx, SNAP_PX, snapOn) - primary.x, y: snap(primary.y + dy, SNAP_PX, snapOn) - primary.y };
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

export function isCorner(v: unknown): v is Corner {
  return v === 'nw' || v === 'ne' || v === 'sw' || v === 'se';
}

/**
 * Resize from a corner by a world-space pointer delta. The opposite corner
 * stays fixed, the moving edges snap, and the size never drops below `min`.
 * keepAspect keeps start.w/start.h (driven by the larger relative change).
 */
export function resizeRect(
  start: Rect,
  corner: Corner,
  dx: number,
  dy: number,
  min: PixelSize,
  opts: { snap?: boolean; keepAspect?: boolean } = {},
): Rect {
  const snapOn = opts.snap ?? true;
  const west = corner === 'nw' || corner === 'sw';
  const north = corner === 'nw' || corner === 'ne';
  const right0 = start.x + start.w;
  const bottom0 = start.y + start.h;

  let w = west ? right0 - snap(start.x + dx, SNAP_PX, snapOn) : snap(right0 + dx, SNAP_PX, snapOn) - start.x;
  let h = north ? bottom0 - snap(start.y + dy, SNAP_PX, snapOn) : snap(bottom0 + dy, SNAP_PX, snapOn) - start.y;

  if (opts.keepAspect && start.w > 0 && start.h > 0) {
    const ratio = start.w / start.h;
    if (Math.abs(w / start.w) >= Math.abs(h / start.h)) h = w / ratio;
    else w = h * ratio;
    const minScale = Math.max(min.w / start.w, min.h / start.h);
    if (w < start.w * minScale) {
      w = start.w * minScale;
      h = start.h * minScale;
    }
    w = Math.round(w);
    h = Math.round(h);
  }
  w = Math.max(min.w, Math.round(w));
  h = Math.max(min.h, Math.round(h));

  return { x: west ? right0 - w : start.x, y: north ? bottom0 - h : start.y, w, h };
}

export function minSizeOf(type: WidgetType): PixelSize {
  return MIN_SIZES[type] ?? { w: 120, h: 80 };
}

// ---------------------------------------------------------------------------
// Z order
// ---------------------------------------------------------------------------

/** Paint order: frames always sit behind other widgets; within a band, higher z is in front. */
export function paintOrder(items: readonly Placed[]): Map<string, number> {
  const sorted = [...items].sort(
    (a, b) =>
      Number(a.type !== 'frame') - Number(b.type !== 'frame') || a.z - b.z || a.id.localeCompare(b.id),
  );
  return new Map(sorted.map((it, i) => [it.id, i + 1]));
}

/** Layout entries that put `ids` in front of everything (keeping their relative order). */
export function bringToFront(ids: Iterable<string>, items: readonly Placed[]): LayoutItemInput[] {
  const want = new Set(ids);
  const moving = items.filter((it) => want.has(it.id)).sort((a, b) => a.z - b.z);
  if (moving.length === 0) return [];
  const others = items.filter((it) => !want.has(it.id));
  const top = others.length ? Math.max(...others.map((o) => o.z)) : Math.min(...moving.map((m) => m.z)) - 1;
  return moving.map((m, i) => ({ id: m.id, z: top + 1 + i }));
}

/** Layout entries that put `ids` behind everything (keeping their relative order). */
export function sendToBack(ids: Iterable<string>, items: readonly Placed[]): LayoutItemInput[] {
  const want = new Set(ids);
  const moving = items.filter((it) => want.has(it.id)).sort((a, b) => a.z - b.z);
  if (moving.length === 0) return [];
  const others = items.filter((it) => !want.has(it.id));
  const bottom = others.length ? Math.min(...others.map((o) => o.z)) : Math.max(...moving.map((m) => m.z)) + 1;
  return moving.map((m, i) => ({ id: m.id, z: bottom - moving.length + i }));
}

// ---------------------------------------------------------------------------
// Placement of new widgets
// ---------------------------------------------------------------------------

/** Top-left (snapped) that centers a widget of `size` on `center`. */
export function placeCentered(center: Point, size: PixelSize): Point {
  return { x: snap(center.x - size.w / 2), y: snap(center.y - size.h / 2) };
}

/**
 * Top-left near `want` where a widget of `size` does not overlap any of
 * `items` (frames are ignored: things are meant to sit on them). Searches
 * outward in square rings of `step` px, nearest first; returns `want` when
 * nothing is free within `maxRings`.
 */
export function freeSpot(
  want: Point,
  size: PixelSize,
  items: readonly (Rect & { type?: WidgetType })[],
  opts: { step?: number; gap?: number; maxRings?: number } = {},
): Point {
  const step = opts.step ?? 24;
  const gap = opts.gap ?? 8;
  const maxRings = opts.maxRings ?? 40;
  const solid = items.filter((it) => it.type !== 'frame');
  const free = (p: Point) => {
    const r = { x: p.x - gap, y: p.y - gap, w: size.w + 2 * gap, h: size.h + 2 * gap };
    return !solid.some((it) => intersects(r, it));
  };
  if (free(want)) return want;
  for (let ring = 1; ring <= maxRings; ring++) {
    const cands: Point[] = [];
    for (let i = -ring; i <= ring; i++) {
      cands.push({ x: i, y: -ring }, { x: i, y: ring });
      if (i !== -ring && i !== ring) cands.push({ x: -ring, y: i }, { x: ring, y: i });
    }
    cands.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    for (const c of cands) {
      const p = { x: snap(want.x + c.x * step), y: snap(want.y + c.y * step) };
      if (free(p)) return p;
    }
  }
  return want;
}

/** Longest side of a photo widget created from a file (matches the image widget's own auto-size rule). */
export const IMAGE_MAX_SIDE = 400;

/** Widget size for a photo of the given natural size: landscape keeps the default width, portrait caps the height. */
export function imageFitSize(width: number, height: number): PixelSize {
  const def = DEFAULT_SIZES.image;
  if (!(width > 0) || !(height > 0)) return { ...def };
  const aspect = width / height;
  const min = MIN_SIZES.image;
  let w: number;
  let h: number;
  if (aspect >= 1) {
    w = def.w;
    h = def.w / aspect;
  } else {
    h = Math.min(IMAGE_MAX_SIDE, def.w / aspect);
    w = h * aspect;
  }
  return { w: Math.max(min.w, Math.round(w)), h: Math.max(min.h, Math.round(h)) };
}

/**
 * Lay several new widgets out in a row centered on `center` (gap between them),
 * vertically centered on it. Returns snapped top-left corners in input order.
 */
export function fanOut(center: Point, sizes: readonly PixelSize[], gap = 24): Point[] {
  if (sizes.length === 0) return [];
  const total = sizes.reduce((s, z) => s + z.w, 0) + gap * (sizes.length - 1);
  let x = center.x - total / 2;
  return sizes.map((s) => {
    const p = { x: snap(x), y: snap(center.y - s.h / 2) };
    x += s.w + gap;
    return p;
  });
}

// ---------------------------------------------------------------------------
// Edge-to-edge players (embed widgets showing YouTube or Spotify)
// ---------------------------------------------------------------------------

/**
 * How a player card is sized. 'spotify' is a single track or episode, whose player
 * is exactly 152px (compact) or 352px (full) tall; 'spotify-list' is a playlist,
 * album, artist or show, whose full layout lists tracks and can grow past 352px.
 */
export type PlayerProvider = 'youtube' | 'spotify' | 'spotify-list';

/**
 * Spotify's embed has two layouts: compact at 152px tall and full at 352px.
 * Any height in between leaves an empty band under the compact player, so a
 * Spotify card is either exactly compact or full. A track/episode player draws
 * only 352px, so it never grows past that; a list player fills any taller card.
 */
export const SPOTIFY_COMPACT_H = 152;
export const SPOTIFY_FULL_H = 352;
export const SPOTIFY_MIN_W = 240;
/** YouTube player aspect; the card keeps it on resize unless Shift is held. */
export const YOUTUBE_ASPECT = 16 / 9;
export const YOUTUBE_MIN_W = 192;

/** Nearest valid Spotify card height (never in the dead zone; above 352 only for a list). */
export function spotifyHeight(h: number, list = false): number {
  if (h >= SPOTIFY_FULL_H) return list ? Math.round(h) : SPOTIFY_FULL_H;
  return h < (SPOTIFY_COMPACT_H + SPOTIFY_FULL_H) / 2 ? SPOTIFY_COMPACT_H : SPOTIFY_FULL_H;
}

/**
 * Constrain a resized player card. `r` is the free resize result from `start`
 * (resizeRect), `corner` the dragged corner; the opposite corner stays put.
 * Spotify: height snaps to a layout. YouTube: 16:9 driven by the larger relative
 * change, unless `free` (Shift), where any size is allowed and the player letterboxes.
 */
export function fitPlayerRect(start: Rect, r: Rect, corner: Corner, provider: PlayerProvider, free = false): Rect {
  let { w, h } = r;
  if (provider !== 'youtube') {
    w = Math.max(SPOTIFY_MIN_W, w);
    h = spotifyHeight(h, provider === 'spotify-list');
  } else if (!free) {
    const byWidth = Math.abs(w / start.w - 1) >= Math.abs(h / start.h - 1);
    if (byWidth) h = w / YOUTUBE_ASPECT;
    else w = h * YOUTUBE_ASPECT;
    if (w < YOUTUBE_MIN_W) {
      w = YOUTUBE_MIN_W;
      h = w / YOUTUBE_ASPECT;
    }
    w = Math.round(w);
    h = Math.round(h);
  }
  if (w === r.w && h === r.h) return r;
  const west = corner === 'nw' || corner === 'sw';
  const north = corner === 'nw' || corner === 'ne';
  return { x: west ? start.x + start.w - w : start.x, y: north ? start.y + start.h - h : start.y, w, h };
}

/** Height a stored player card should have (Spotify cards outside both layouts are corrected), or null when it is fine. */
export function playerHeightFix(provider: PlayerProvider, h: number): number | null {
  if (provider === 'youtube') return null;
  const want = spotifyHeight(h, provider === 'spotify-list');
  return want === h ? null : want;
}
