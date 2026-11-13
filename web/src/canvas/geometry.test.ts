import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZES, MIN_SIZES, ZOOM_MAX, ZOOM_MIN } from '../../../shared/types';
import {
  bandHits,
  FIT_ZOOM_MIN,
  freeSpot,
  boundsOf,
  bringToFront,
  centerInside,
  clampZoom,
  dotSpacing,
  dragSet,
  fanOut,
  fitPlayerRect,
  fitViewport,
  playerHeightFix,
  spotifyHeight,
  SPOTIFY_COMPACT_H,
  SPOTIFY_FULL_H,
  SPOTIFY_MIN_W,
  YOUTUBE_ASPECT,
  YOUTUBE_MIN_W,
  frameChildren,
  imageFitSize,
  intersects,
  normalizeWheel,
  paintOrder,
  panBy,
  parseViewport,
  pinchViewport,
  placeCentered,
  rectFromPoints,
  resizeRect,
  screenToWorld,
  sendToBack,
  snap,
  snappedDelta,
  wheelZoomFactor,
  worldToScreen,
  zoomAt,
  type Placed,
  type Viewport,
} from './geometry';

const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

const P = (id: string, x: number, y: number, w: number, h: number, extra: Partial<Placed> = {}): Placed => ({
  id,
  type: 'note',
  z: 0,
  x,
  y,
  w,
  h,
  ...extra,
});

describe('screen <-> world', () => {
  const v: Viewport = { x: 120, y: -40, zoom: 2 };

  it('round-trips, including negative world coordinates', () => {
    for (const p of [
      { x: 0, y: 0 },
      { x: -5000, y: 12000 },
      { x: 33.5, y: -0.25 },
    ]) {
      const s = worldToScreen(v, p);
      const back = screenToWorld(v, s);
      close(back.x, p.x);
      close(back.y, p.y);
    }
    expect(worldToScreen(v, { x: 10, y: 10 })).toEqual({ x: 140, y: -20 });
    expect(screenToWorld(v, { x: 120, y: -40 })).toEqual({ x: 0, y: 0 });
  });

  it('pans by screen pixels', () => {
    expect(panBy(v, 10, -5)).toEqual({ x: 130, y: -45, zoom: 2 });
  });
});

describe('zoom', () => {
  it('clamps to 0.2–3 and survives garbage', () => {
    expect(clampZoom(0.01)).toBe(ZOOM_MIN);
    expect(clampZoom(10)).toBe(ZOOM_MAX);
    expect(clampZoom(1.5)).toBe(1.5);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it('keeps the world point under the pointer fixed', () => {
    const v: Viewport = { x: 37, y: 91, zoom: 0.8 };
    const pt = { x: 400, y: 300 };
    const before = screenToWorld(v, pt);
    for (const z of [0.2, 0.5, 1, 2.5, 3]) {
      const n = zoomAt(v, pt, z);
      expect(n.zoom).toBe(z);
      const after = screenToWorld(n, pt);
      close(after.x, before.x);
      close(after.y, before.y);
    }
  });

  it('keeps the anchor fixed even when the requested zoom is clamped', () => {
    const v: Viewport = { x: 0, y: 0, zoom: 2.9 };
    const pt = { x: 100, y: 100 };
    const n = zoomAt(v, pt, 99);
    expect(n.zoom).toBe(ZOOM_MAX);
    const a = screenToWorld(v, pt);
    const b = screenToWorld(n, pt);
    close(a.x, b.x);
    close(a.y, b.y);
  });

  it('wheel zoom factor: negative delta zooms in, a mouse notch is capped', () => {
    expect(wheelZoomFactor(-10)).toBeGreaterThan(1);
    expect(wheelZoomFactor(10)).toBeLessThan(1);
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(1000)).toBe(wheelZoomFactor(30));
    close(wheelZoomFactor(10) * wheelZoomFactor(-10), 1);
  });

  it('pinch zooms by the finger distance ratio and follows the midpoint', () => {
    const start: Viewport = { x: 0, y: 0, zoom: 1 };
    const c0 = { x: 200, y: 200 };
    const w0 = screenToWorld(start, c0);
    const n = pinchViewport(start, c0, 100, { x: 250, y: 210 }, 200);
    expect(n.zoom).toBe(2);
    const w1 = screenToWorld(n, { x: 250, y: 210 });
    close(w1.x, w0.x);
    close(w1.y, w0.y);
    expect(pinchViewport(start, c0, 100, c0, 100000).zoom).toBe(ZOOM_MAX);
    expect(pinchViewport(start, c0, 0, c0, 50).zoom).toBe(1);
  });
});

describe('wheel normalization', () => {
  it('converts lines and pages to pixels', () => {
    expect(normalizeWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 })).toEqual({ x: 0, y: 48 });
    expect(normalizeWheel({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 700)).toEqual({ x: 0, y: 700 });
    expect(normalizeWheel({ deltaX: 4, deltaY: -9, deltaMode: 0 })).toEqual({ x: 4, y: -9 });
  });
  it('Shift + vertical wheel scrolls sideways', () => {
    expect(normalizeWheel({ deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: true })).toEqual({ x: 100, y: 0 });
    expect(normalizeWheel({ deltaX: 30, deltaY: 5, deltaMode: 0, shiftKey: true })).toEqual({ x: 30, y: 5 });
  });
});

describe('fit-all', () => {
  it('returns null for an empty board', () => {
    expect(fitViewport([], { w: 1000, h: 800 })).toBeNull();
    expect(boundsOf([])).toBeNull();
  });

  it('centers the bounding box and never zooms past maxZoom', () => {
    const rects = [P('a', -500, -200, 300, 200), P('b', 100, 400, 200, 100)];
    expect(boundsOf(rects)).toEqual({ x: -500, y: -200, w: 800, h: 700 });
    const pad = { top: 50, right: 50, bottom: 50, left: 50 };
    const v = fitViewport(rects, { w: 1000, h: 800 }, pad)!;
    // available 900x700 for 800x700 -> limited by height: zoom 1
    expect(v.zoom).toBe(1);
    const center = worldToScreen(v, { x: -100, y: 150 });
    close(center.x, 500);
    close(center.y, 400);

    const small = fitViewport([P('s', 0, 0, 100, 100)], { w: 1000, h: 800 }, pad)!;
    expect(small.zoom).toBe(1);
  });

  it('zooms out (below ZOOM_MIN, down to FIT_ZOOM_MIN) for a huge spread', () => {
    const v = fitViewport([P('a', 0, 0, 100, 100), P('b', 3000, 0, 100, 100)], { w: 1000, h: 800 })!;
    expect(v.zoom).toBeCloseTo(872 / 3100, 6);
    const far = fitViewport([P('a', 0, 0, 100, 100), P('b', 900000, 0, 100, 100)], { w: 1000, h: 800 })!;
    expect(far.zoom).toBe(FIT_ZOOM_MIN);
    // A phone-width board fits a 4000px spread below the manual 0.2 floor.
    const phone = fitViewport([P('a', -2000, 0, 300, 300), P('b', 1700, 0, 300, 300)], { w: 390, h: 844 })!;
    expect(phone.zoom).toBeLessThan(ZOOM_MIN);
    expect(phone.zoom).toBeGreaterThan(FIT_ZOOM_MIN);
  });

  it('manual zoom keeps a below-minimum fit zoom instead of jumping, and only zooms in from it', () => {
    const v = { x: 0, y: 0, zoom: 0.08 };
    expect(zoomAt(v, { x: 0, y: 0 }, 0.05).zoom).toBe(0.08);
    expect(zoomAt(v, { x: 0, y: 0 }, 0.1).zoom).toBeCloseTo(0.1, 9);
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 0.01).zoom).toBe(ZOOM_MIN);
    expect(parseViewport(JSON.stringify(v))!.zoom).toBe(0.08);
  });

  it('dot grid doubles its world spacing until dots are far enough apart', () => {
    expect(dotSpacing(1)).toBe(24);
    expect(dotSpacing(2)).toBe(48);
    expect(dotSpacing(0.5)).toBe(24);
    expect(dotSpacing(0.2)).toBeGreaterThanOrEqual(14);
  });
});

describe('snapping, moving, resizing', () => {
  it('snaps to 8px, Alt (enabled=false) only rounds', () => {
    expect(snap(13)).toBe(16);
    expect(snap(11.9)).toBe(8);
    expect(snap(-13)).toBe(-16);
    expect(snap(13.4, 8, false)).toBe(13);
  });

  it('moves a group by the primary widget snapped delta', () => {
    expect(snappedDelta({ x: 5, y: 3 }, 10, 10, true)).toEqual({ x: 11, y: 13 }); // 15->16, 13->16
    expect(snappedDelta({ x: 5, y: 3 }, 10.4, 10.4, false)).toEqual({ x: 10, y: 10 });
  });

  it('resizes from each corner keeping the opposite corner fixed', () => {
    const r = { x: 0, y: 0, w: 200, h: 160 };
    const min = MIN_SIZES.note;
    expect(resizeRect(r, 'se', 37, 21, min)).toEqual({ x: 0, y: 0, w: 240, h: 184 });
    expect(resizeRect(r, 'nw', 37, 21, min)).toEqual({ x: 40, y: 24, w: 160, h: 136 });
    expect(resizeRect(r, 'ne', 10, -10, min)).toEqual({ x: 0, y: -8, w: 208, h: 168 });
    expect(resizeRect(r, 'sw', -10, 10, min)).toEqual({ x: -8, y: 0, w: 208, h: 168 });
  });

  it('never goes below the minimum size (and the fixed corner still holds)', () => {
    const r = { x: 100, y: 100, w: 200, h: 160 };
    const min = MIN_SIZES.note; // 120x80
    expect(resizeRect(r, 'se', -1000, -1000, min)).toEqual({ x: 100, y: 100, w: 120, h: 80 });
    const nw = resizeRect(r, 'nw', 1000, 1000, min);
    expect(nw).toEqual({ x: 180, y: 180, w: 120, h: 80 });
    expect(nw.x + nw.w).toBe(300);
    expect(resizeRect(r, 'se', -1000, -1000, MIN_SIZES.sticky)).toMatchObject({ w: 60, h: 60 });
  });

  it('keeps the aspect ratio when asked', () => {
    const r = { x: 0, y: 0, w: 320, h: 240 };
    const out = resizeRect(r, 'se', 80, 0, MIN_SIZES.image, { keepAspect: true });
    expect(out.w / out.h).toBeCloseTo(320 / 240, 2);
    expect(out.w).toBe(400);
    const tiny = resizeRect(r, 'se', -10000, -10000, MIN_SIZES.image, { keepAspect: true });
    expect(tiny.h).toBeGreaterThanOrEqual(60);
    expect(tiny.w).toBeGreaterThanOrEqual(60);
  });
});

describe('rubber band', () => {
  const items = [P('a', 0, 0, 100, 100), P('b', 200, 0, 100, 100), P('c', -300, -300, 50, 50)];

  it('builds a rect from any two corners', () => {
    expect(rectFromPoints({ x: 10, y: 50 }, { x: -10, y: 0 })).toEqual({ x: -10, y: 0, w: 20, h: 50 });
  });

  it('selects every widget the band overlaps', () => {
    expect(bandHits({ x: 50, y: 50, w: 200, h: 10 }, items)).toEqual(['a', 'b']);
    expect(bandHits({ x: -400, y: -400, w: 120, h: 120 }, items)).toEqual(['c']);
    expect(bandHits({ x: 100, y: 0, w: 100, h: 100 }, items)).toEqual([]); // touching edges only
    expect(bandHits({ x: 10, y: 10, w: 0, h: 0 }, items)).toEqual([]);
  });

  it('selects a frame only when the band fully encloses it', () => {
    const withFrame = [{ ...P('f', 0, 0, 900, 600), type: 'frame' as const }, P('s', 20, 20, 100, 100)];
    expect(bandHits({ x: 10, y: 10, w: 150, h: 150 }, withFrame)).toEqual(['s']);
    expect(bandHits({ x: -10, y: -10, w: 920, h: 620 }, withFrame)).toEqual(['f', 's']);
  });
});

describe('freeSpot', () => {
  const size = { w: 200, h: 100 };
  it('keeps the wanted spot when it is free and ignores frames', () => {
    expect(freeSpot({ x: 0, y: 0 }, size, [])).toEqual({ x: 0, y: 0 });
    expect(freeSpot({ x: 0, y: 0 }, size, [{ x: -50, y: -50, w: 900, h: 600, type: 'frame' }])).toEqual({ x: 0, y: 0 });
  });
  it('moves off occupied space, nearest first, and repeated pastes never stack', () => {
    const items: Array<{ x: number; y: number; w: number; h: number }> = [{ x: 0, y: 0, w: 200, h: 100 }];
    for (let i = 0; i < 6; i++) {
      const p = freeSpot({ x: 0, y: 0 }, size, items);
      const r = { ...p, ...size };
      expect(items.some((it) => intersects(r, it))).toBe(false);
      expect(Math.abs(p.x % 8) + Math.abs(p.y % 8)).toBe(0);
      items.push(r);
    }
  });

  it('intersects needs positive overlap', () => {
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 })).toBe(true);
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
  });
});

describe('frames', () => {
  const frame = P('f', 0, 0, 900, 600, { type: 'frame', z: -1 });
  const inside = P('in', 100, 100, 200, 200);
  const straddle = P('half', 800, 500, 300, 300); // center (950,650): outside
  const mostly = P('mostly', 750, 450, 200, 200); // center (850,550): inside
  const items = [frame, inside, straddle, mostly];

  it('contains widgets by their center', () => {
    expect(centerInside(inside, frame)).toBe(true);
    expect(centerInside(straddle, frame)).toBe(false);
    expect(frameChildren(frame, items)).toEqual(['in', 'mostly']);
  });

  it('a frame drag carries its contents; non-frames carry nothing', () => {
    expect(dragSet(['f'], items).sort()).toEqual(['f', 'in', 'mostly']);
    expect(dragSet(['in'], items)).toEqual(['in']);
    expect(dragSet(['f', 'in'], items).sort()).toEqual(['f', 'in', 'mostly']);
    expect(dragSet(['gone'], items)).toEqual([]);
  });
});

describe('z order', () => {
  const items = [P('a', 0, 0, 1, 1, { z: 1 }), P('b', 0, 0, 1, 1, { z: 5 }), P('c', 0, 0, 1, 1, { z: 3 }), P('f', 0, 0, 1, 1, { type: 'frame', z: 99 })];

  it('paints frames behind everything, then by z', () => {
    const o = paintOrder(items);
    expect([...o.entries()].sort((x, y) => x[1] - y[1]).map(([id]) => id)).toEqual(['f', 'a', 'c', 'b']);
  });

  it('brings the selection to the front keeping its order', () => {
    expect(bringToFront(['a', 'c'], items)).toEqual([
      { id: 'a', z: 100 },
      { id: 'c', z: 101 },
    ]);
    expect(bringToFront([], items)).toEqual([]);
  });

  it('sends the selection to the back keeping its order', () => {
    expect(sendToBack(['b', 'c'], items)).toEqual([
      { id: 'c', z: -1 },
      { id: 'b', z: 0 },
    ]);
  });
});

describe('placement', () => {
  it('centers a new widget on the point, snapped', () => {
    expect(placeCentered({ x: 0, y: 0 }, { w: 300, h: 200 })).toEqual({ x: -152, y: -96 });
    expect(placeCentered({ x: 1003, y: 501 }, DEFAULT_SIZES.sticky)).toEqual({ x: 896, y: 392 });
  });

  it('sizes photos to their aspect ratio', () => {
    expect(imageFitSize(1600, 900)).toEqual({ w: 320, h: 180 });
    expect(imageFitSize(900, 1600)).toEqual({ w: 225, h: 400 });
    expect(imageFitSize(1000, 1000)).toEqual({ w: 320, h: 320 });
    expect(imageFitSize(10000, 10)).toEqual({ w: 320, h: 60 });
    expect(imageFitSize(0, 0)).toEqual(DEFAULT_SIZES.image);
  });

  it('fans several drops out in a row around the drop point', () => {
    const spots = fanOut({ x: 0, y: 0 }, [
      { w: 100, h: 100 },
      { w: 200, h: 50 },
    ]);
    expect(spots).toEqual([
      { x: -160, y: -48 },
      { x: -40, y: -24 },
    ]);
    expect(fanOut({ x: 0, y: 0 }, [])).toEqual([]);
  });
});

describe('viewport persistence', () => {
  it('accepts a sane saved viewport and clamps zoom', () => {
    expect(parseViewport('{"x":-10,"y":20.5,"zoom":1.5}')).toEqual({ x: -10, y: 20.5, zoom: 1.5 });
    expect(parseViewport('{"x":0,"y":0,"zoom":40}')).toEqual({ x: 0, y: 0, zoom: ZOOM_MAX });
  });
  it('rejects garbage', () => {
    for (const raw of [null, '', 'nope', '[]', 'null', '{"x":"1","y":0,"zoom":1}', '{"x":0,"y":0,"zoom":0}', '{"x":1e999,"y":0,"zoom":1}']) {
      expect(parseViewport(raw)).toBeNull();
    }
  });
});

describe('player cards (YouTube / Spotify)', () => {
  const start = { x: 100, y: 100, w: 420, h: 152 };

  it('spotifyHeight never lands between the compact and full layouts', () => {
    expect(spotifyHeight(80)).toBe(SPOTIFY_COMPACT_H);
    expect(spotifyHeight(152)).toBe(152);
    expect(spotifyHeight(232)).toBe(152);
    expect(spotifyHeight(251)).toBe(152);
    expect(spotifyHeight(252)).toBe(SPOTIFY_FULL_H);
    expect(spotifyHeight(300)).toBe(352);
    expect(spotifyHeight(352)).toBe(352);
    // A track/episode player draws only 352px: taller cards would show an empty band.
    expect(spotifyHeight(600)).toBe(352);
    // Lists (playlist, album, artist, show) fill any taller card.
    expect(spotifyHeight(500.4, true)).toBe(500);
    expect(spotifyHeight(232, true)).toBe(152);
    for (let h = 60; h < 700; h += 7) {
      const s = spotifyHeight(h);
      expect(s === SPOTIFY_COMPACT_H || s === SPOTIFY_FULL_H).toBe(true);
      const l = spotifyHeight(h, true);
      expect(l === SPOTIFY_COMPACT_H || l >= SPOTIFY_FULL_H).toBe(true);
    }
  });

  it('Spotify resize snaps height and keeps the opposite corner fixed', () => {
    const se = resizeRect(start, 'se', 0, 90, MIN_SIZES.embed);
    expect(fitPlayerRect(start, se, 'se', 'spotify')).toEqual({ x: 100, y: 100, w: 420, h: 152 });
    const se2 = resizeRect(start, 'se', 0, 140, MIN_SIZES.embed);
    expect(fitPlayerRect(start, se2, 'se', 'spotify')).toEqual({ x: 100, y: 100, w: 420, h: 352 });
    const nw = resizeRect(start, 'nw', 0, -160, MIN_SIZES.embed);
    const r = fitPlayerRect(start, nw, 'nw', 'spotify');
    expect(r.h).toBe(352);
    expect(r.y + r.h).toBe(start.y + start.h);
    const narrow = resizeRect(start, 'sw', 300, 0, MIN_SIZES.embed);
    const n = fitPlayerRect(start, narrow, 'sw', 'spotify');
    expect(n.w).toBe(SPOTIFY_MIN_W);
    expect(n.x + n.w).toBe(start.x + start.w);
    const big = resizeRect(start, 'se', 0, 500, MIN_SIZES.embed);
    expect(fitPlayerRect(start, big, 'se', 'spotify').h).toBe(352);
    expect(fitPlayerRect(start, big, 'se', 'spotify-list').h).toBe(big.h);
  });

  it('YouTube resize keeps 16:9 unless free (Shift)', () => {
    const yt = { x: 0, y: 0, w: 480, h: 270 };
    const r = fitPlayerRect(yt, resizeRect(yt, 'se', 160, 10, MIN_SIZES.embed), 'se', 'youtube');
    expect(r.w).toBe(640);
    expect(r.h).toBe(360);
    const tall = fitPlayerRect(yt, resizeRect(yt, 'ne', 0, -90, MIN_SIZES.embed, { snap: false }), 'ne', 'youtube');
    expect(tall.h).toBe(360);
    expect(tall.w).toBe(640);
    expect(tall.y + tall.h).toBe(270);
    const tiny = fitPlayerRect(yt, resizeRect(yt, 'se', -400, 0, MIN_SIZES.embed), 'se', 'youtube');
    expect(tiny.w).toBe(YOUTUBE_MIN_W);
    expect(tiny.h).toBe(Math.round(YOUTUBE_MIN_W / YOUTUBE_ASPECT));
    const free = resizeRect(yt, 'se', 160, 10, MIN_SIZES.embed);
    expect(fitPlayerRect(yt, free, 'se', 'youtube', true)).toBe(free);
  });

  it('playerHeightFix corrects only Spotify cards in the dead zone', () => {
    expect(playerHeightFix('spotify', 232)).toBe(152);
    expect(playerHeightFix('spotify', 300)).toBe(352);
    expect(playerHeightFix('spotify', 152)).toBeNull();
    expect(playerHeightFix('spotify', 352)).toBeNull();
    expect(playerHeightFix('spotify', 600)).toBe(352);
    expect(playerHeightFix('spotify-list', 600)).toBeNull();
    expect(playerHeightFix('spotify-list', 232)).toBe(152);
    expect(playerHeightFix('youtube', 232)).toBeNull();
  });
});
