import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZES } from '../../../../shared/types';
import {
  EMBED_SANDBOX,
  WEB_SANDBOX,
  embedMode,
  hostLabel,
  isSameOrigin,
  linkFillFromPreview,
  linkNeedsPreview,
  normalizeUrlInput,
  webMode,
} from './url';
import { IMAGE_AUTO_MAX_SIDE, fitFontSize, imageAutoSize, todoProgress } from './geometry';
import { createPreviewCache } from './previewCache';
import { stickyColor, frameColor } from './colors';

describe('normalizeUrlInput', () => {
  it('accepts http(s) and adds https:// to bare hosts', () => {
    expect(normalizeUrlInput('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(normalizeUrlInput('http://example.com')).toBe('http://example.com/');
    expect(normalizeUrlInput('  example.com/x ')).toBe('https://example.com/x');
    expect(normalizeUrlInput('youtu.be/dQw4w9WgXcQ')).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(normalizeUrlInput('localhost:5173/x')).toBe('https://localhost:5173/x');
    expect(normalizeUrlInput('example.com:8080')).toBe('https://example.com:8080/');
    expect(normalizeUrlInput('//cdn.example.com/a')).toBe('https://cdn.example.com/a');
  });

  it('rejects dangerous schemes and non-URLs', () => {
    for (const bad of [
      '',
      '   ',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'javascript:1',
      'data:text/html,<b>x</b>',
      'file:///etc/passwd',
      'ftp://example.com',
      'hello',
      'two words.com',
      'spotify:track:abc',
    ]) {
      expect(normalizeUrlInput(bad), bad).toBeNull();
    }
  });
});

describe('hostLabel / isSameOrigin', () => {
  it('strips www and handles garbage', () => {
    expect(hostLabel('https://www.example.com/a')).toBe('example.com');
    expect(hostLabel('nope')).toBe('nope');
  });
  it('compares origins exactly', () => {
    expect(isSameOrigin('http://localhost:4321/api/x', 'http://localhost:4321')).toBe(true);
    expect(isSameOrigin('http://localhost:4322/', 'http://localhost:4321')).toBe(false);
    expect(isSameOrigin('https://localhost:4321/', 'http://localhost:4321')).toBe(false);
    expect(isSameOrigin('bad', 'http://localhost:4321')).toBe(false);
  });
});

describe('webMode', () => {
  const origin = 'http://adash.example';
  it('never frames same-origin or non-http URLs', () => {
    expect(webMode('', origin, undefined)).toBe('empty');
    expect(webMode('javascript:alert(1)', origin, null)).toBe('empty');
    expect(webMode('data:text/html,x', origin, { url: 'x', frameable: true })).toBe('empty');
    expect(webMode('http://adash.example/api/widgets', origin, { url: 'x', frameable: true })).toBe('same-origin');
    expect(webMode('http://adash.example/', origin, null)).toBe('same-origin');
  });
  it('follows the preview frameable flag for cross-origin URLs', () => {
    const u = 'https://example.com/';
    expect(webMode(u, origin, undefined)).toBe('checking');
    expect(webMode(u, origin, { url: u, frameable: true })).toBe('frame');
    expect(webMode(u, origin, { url: u, frameable: false })).toBe('card');
    expect(webMode(u, origin, { url: u, frameable: false, error: 'timeout' })).toBe('card');
    // Preview endpoint itself unavailable: try the iframe.
    expect(webMode(u, origin, null)).toBe('frame');
  });
  it('uses exactly the SPEC sandbox', () => {
    expect(WEB_SANDBOX).toBe('allow-scripts allow-same-origin allow-forms allow-popups');
    expect(EMBED_SANDBOX).not.toMatch(/allow-top-navigation/);
  });
});

describe('embedMode', () => {
  it('maps YouTube to nocookie and Spotify to its embed', () => {
    const yt = embedMode('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(yt).toEqual({ kind: 'player', provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' });
    const sp = embedMode('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
    expect(sp).toEqual({ kind: 'player', provider: 'spotify', src: 'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC' });
  });
  it('falls back to web for other http(s) and to empty for invalid', () => {
    expect(embedMode('https://vimeo.com/1')).toEqual({ kind: 'web', url: 'https://vimeo.com/1' });
    expect(embedMode('')).toEqual({ kind: 'empty' });
    expect(embedMode('javascript:alert(1)')).toEqual({ kind: 'empty' });
  });
});

describe('link preview fill', () => {
  it('fills only missing fields with safe values', () => {
    const p = { url: 'https://e.com', title: ' T ', description: 'D', image: 'https://e.com/i.png', frameable: true };
    expect(linkFillFromPreview({}, p)).toEqual({ title: 'T', description: 'D', image: 'https://e.com/i.png' });
    expect(linkFillFromPreview({ title: 'Mine' }, p)).toEqual({ description: 'D', image: 'https://e.com/i.png' });
    expect(linkFillFromPreview({ title: 'a', description: 'b', image: 'c' }, p)).toBeNull();
  });
  it('drops unsafe images and ignores failed previews', () => {
    expect(linkFillFromPreview({}, { url: 'x', image: 'javascript:alert(1)', frameable: false })).toBeNull();
    expect(linkFillFromPreview({}, { url: 'x', title: 'T', frameable: false, error: 'boom' })).toBeNull();
    expect(linkFillFromPreview({}, null)).toBeNull();
    expect(linkFillFromPreview({}, undefined)).toBeNull();
  });
  it('needs a preview only for a valid URL with no fetched fields', () => {
    expect(linkNeedsPreview({ url: 'https://e.com' })).toBe(true);
    expect(linkNeedsPreview({ url: 'https://e.com', title: 'x' })).toBe(false);
    expect(linkNeedsPreview({ url: '' })).toBe(false);
    expect(linkNeedsPreview({ url: 'javascript:1' })).toBe(false);
  });
});

describe('imageAutoSize', () => {
  const def = DEFAULT_SIZES.image;
  it('resizes only a defaulted widget', () => {
    expect(imageAutoSize({ w: 500, h: 240 }, { width: 1600, height: 900 })).toBeNull();
    expect(imageAutoSize(def, { width: 1600, height: 900 })).toEqual({ w: 320, h: 180 });
  });
  it('keeps portrait within the max side and never below the minimum', () => {
    const r = imageAutoSize(def, { width: 1000, height: 2000 })!;
    expect(r.h).toBe(IMAGE_AUTO_MAX_SIDE);
    expect(r.w).toBe(200);
    const panorama = imageAutoSize(def, { width: 10000, height: 100 })!;
    expect(panorama).toEqual({ w: 320, h: 60 });
  });
  it('is a no-op for the default ratio or a broken size', () => {
    expect(imageAutoSize(def, { width: 1200, height: 900 })).toBeNull();
    expect(imageAutoSize(def, { width: 0, height: 0 })).toBeNull();
  });
});

describe('fitFontSize', () => {
  it('finds the largest fitting size', () => {
    expect(fitFontSize((s) => s <= 23, 12, 64)).toBe(23);
    expect(fitFontSize(() => true, 12, 64)).toBe(64);
    expect(fitFontSize(() => false, 12, 64)).toBe(12);
    expect(fitFontSize(() => true, 20, 10)).toBe(20);
  });
});

describe('todoProgress', () => {
  it('counts done items', () => {
    expect(todoProgress([{ done: true }, { done: false }, { done: true }])).toEqual({ done: 2, total: 3 });
    expect(todoProgress(undefined)).toEqual({ done: 0, total: 0 });
  });
});

describe('colors', () => {
  it('falls back to the defaults for unknown colors', () => {
    expect(stickyColor(undefined)).toBe('yellow');
    expect(stickyColor('pink')).toBe('pink');
    expect(stickyColor('red')).toBe('yellow');
    expect(frameColor(undefined)).toBe('gray');
    expect(frameColor('blue')).toBe('blue');
  });
});

describe('createPreviewCache', () => {
  it('dedupes requests and expires entries', async () => {
    let t = 0;
    let calls = 0;
    const cache = createPreviewCache(
      async (url) => {
        calls++;
        return { url, frameable: true, title: `T${calls}` };
      },
      { ttlMs: 100, now: () => t },
    );
    const [a, b] = await Promise.all([cache.get('https://e.com'), cache.get('https://e.com')]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
    expect(cache.peek('https://e.com')?.title).toBe('T1');
    t = 50;
    await cache.get('https://e.com');
    expect(calls).toBe(1);
    t = 200;
    expect(cache.peek('https://e.com')).toBeUndefined();
    expect((await cache.get('https://e.com'))?.title).toBe('T2');
  });

  it('caches failures as null with a short ttl', async () => {
    let t = 0;
    let calls = 0;
    const cache = createPreviewCache(
      async () => {
        calls++;
        throw new Error('404');
      },
      { failTtlMs: 10, now: () => t },
    );
    expect(await cache.get('https://e.com')).toBeNull();
    expect(cache.peek('https://e.com')).toBeNull();
    t = 20;
    await cache.get('https://e.com');
    expect(calls).toBe(2);
  });
});
