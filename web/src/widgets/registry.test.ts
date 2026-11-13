import { describe, expect, it } from 'vitest';
import { WIDGET_TYPES } from '../../../shared/types';
import { WIDGET_REGISTRY, WIDGETS_BY_GROUP, findWidgetMeta, playerFit, playerProvider } from './registry';

describe('widget registry', () => {
  it('covers every widget type with a component', () => {
    for (const t of WIDGET_TYPES) {
      const m = WIDGET_REGISTRY[t];
      expect(m.type).toBe(t);
      expect(typeof m.component).toBe('function');
      expect(m.nameTr).toBeTruthy();
      expect(m.description).toBeTruthy();
    }
    expect(findWidgetMeta('nope')).toBeUndefined();
  });

  it('flags match SPEC-v2', () => {
    const where = (k: 'dragByBody' | 'hasIframe' | 'noChrome') =>
      WIDGET_TYPES.filter((t) => WIDGET_REGISTRY[t][k]).sort();
    expect(where('dragByBody')).toEqual(['frame', 'image', 'sticky']);
    expect(where('noChrome')).toEqual(['frame', 'image', 'sticky']);
    expect(where('hasIframe')).toEqual(['custom', 'embed', 'web']);
    expect(WIDGET_TYPES.filter((t) => WIDGET_REGISTRY[t].rowBased).sort()).toEqual(['chart', 'log', 'table', 'todo']);
  });

  it('groups list all 13 types once', () => {
    const all = Object.values(WIDGETS_BY_GROUP).flat();
    expect(all.sort()).toEqual([...WIDGET_TYPES].sort());
  });

  it('playerProvider: only embeds that render a YouTube/Spotify player run edge to edge', () => {
    expect(playerProvider({ type: 'embed', data: { url: 'https://youtu.be/dQw4w9WgXcQ' } })).toBe('youtube');
    expect(playerProvider({ type: 'embed', data: { url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' } })).toBe('spotify');
    expect(playerProvider({ type: 'embed', data: { url: '' } })).toBeNull();
    expect(playerProvider({ type: 'embed', data: { url: 'https://example.com/' } })).toBeNull();
    expect(playerProvider({ type: 'web', data: { url: 'https://youtu.be/dQw4w9WgXcQ' } })).toBeNull();
  });

  it('playerFit: Spotify tracks/episodes are fixed-height, lists may grow', () => {
    const sp = (path: string) => playerFit({ type: 'embed', data: { url: `https://open.spotify.com/${path}/4cOdK2wGLETKBW3PvgPWqT` } });
    expect(sp('track')).toBe('spotify');
    expect(sp('episode')).toBe('spotify');
    for (const k of ['playlist', 'album', 'artist', 'show']) expect(sp(k)).toBe('spotify-list');
    expect(playerFit({ type: 'embed', data: { url: 'https://youtu.be/dQw4w9WgXcQ' } })).toBe('youtube');
    expect(playerFit({ type: 'embed', data: { url: 'https://example.com/' } })).toBeNull();
    expect(playerFit({ type: 'web', data: { url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT' } })).toBeNull();
  });
});
