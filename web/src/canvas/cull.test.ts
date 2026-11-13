import { describe, expect, it } from 'vitest';
import { cullDiff, cullRect, offscreenIds } from './cull';

describe('cullRect', () => {
  it('is the viewport in world space, grown by one viewport per side', () => {
    // viewport at pan (100, 50), zoom 2, 800x600 on screen -> world 400x300 at (-50, -25)
    expect(cullRect({ x: 100, y: 50, zoom: 2 }, { w: 800, h: 600 })).toEqual({ x: -450, y: -325, w: 1200, h: 900 });
    expect(cullRect({ x: 0, y: 0, zoom: 1 }, { w: 800, h: 600 }, 0)).toEqual({ x: -0, y: -0, w: 800, h: 600 });
  });
});

describe('offscreenIds', () => {
  const items = [
    { id: 'in', x: 10, y: 10, w: 100, h: 100 },
    { id: 'edge', x: 790, y: 590, w: 100, h: 100 },
    { id: 'far', x: 5000, y: 0, w: 100, h: 100 },
    { id: 'farSelected', x: -5000, y: 0, w: 100, h: 100 },
  ];
  const view = { x: 0, y: 0, w: 800, h: 600 };

  it('hides only items fully outside the view', () => {
    expect([...offscreenIds(items, view)].sort()).toEqual(['far', 'farSelected']);
  });

  it('never hides kept items', () => {
    expect([...offscreenIds(items, view, (id) => id === 'farSelected')]).toEqual(['far']);
  });
});

describe('cullDiff', () => {
  it('lists what to hide and what to show again', () => {
    expect(cullDiff(new Set(['a', 'b']), new Set(['b', 'c']))).toEqual({ hide: ['c'], show: ['a'] });
    expect(cullDiff(new Set(), new Set())).toEqual({ hide: [], show: [] });
  });
});
