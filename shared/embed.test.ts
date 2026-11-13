import { describe, expect, it } from 'vitest';
import {
  classifyUrl,
  isHttpUrl,
  isImageUrl,
  isSafeImageSrc,
  isUploadPath,
  safeHttpUrl,
  safeImageSrc,
  toEmbed,
} from './embed';

const YT = 'https://www.youtube-nocookie.com/embed/';

describe('safe URL helpers', () => {
  it('accepts only absolute http(s)', () => {
    expect(isHttpUrl('https://example.com/a?b=1')).toBe(true);
    expect(isHttpUrl('  http://example.com  ')).toBe(true);
    for (const bad of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<b>x</b>',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
      'ftp://example.com',
      '/relative/path',
      'example.com',
      '',
      '   ',
      'http://',
      null,
      undefined,
      42,
      {},
    ]) {
      expect(isHttpUrl(bad), String(bad)).toBe(false);
      expect(safeHttpUrl(bad), String(bad)).toBeNull();
    }
  });

  it('normalizes hrefs', () => {
    expect(safeHttpUrl(' HTTPS://Example.COM/x ')).toBe('https://example.com/x');
  });

  it('upload paths are strict', () => {
    const ok = `/uploads/${'a'.repeat(32)}.png`;
    expect(isUploadPath(ok)).toBe(true);
    expect(isUploadPath(`/uploads/${'a'.repeat(32)}.svg`)).toBe(false);
    expect(isUploadPath(`/uploads/${'A'.repeat(32)}.png`)).toBe(false);
    expect(isUploadPath(`/uploads/../${'a'.repeat(32)}.png`)).toBe(false);
    expect(isUploadPath(`/uploads/${'a'.repeat(32)}.png?x=1`)).toBe(false);
    expect(isUploadPath('/uploads/x.png')).toBe(false);
    expect(isSafeImageSrc(ok)).toBe(true);
    expect(isSafeImageSrc('https://i.example.com/p.jpg')).toBe(true);
    expect(isSafeImageSrc('data:image/png;base64,AAAA')).toBe(false);
    expect(isSafeImageSrc('javascript:alert(1)')).toBe(false);
    expect(safeImageSrc(ok)).toBe(ok);
    expect(safeImageSrc('file:///x.png')).toBeNull();
  });
});

describe('toEmbed: YouTube', () => {
  it('maps the common URL shapes to youtube-nocookie', () => {
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      embedUrl: `${YT}dQw4w9WgXcQ`,
    });
    expect(toEmbed('https://youtu.be/dQw4w9WgXcQ')?.embedUrl).toBe(`${YT}dQw4w9WgXcQ`);
    expect(toEmbed('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share')?.embedUrl).toBe(`${YT}dQw4w9WgXcQ`);
    expect(toEmbed('https://www.youtube.com/shorts/abcdefghijk')?.embedUrl).toBe(`${YT}abcdefghijk`);
    expect(toEmbed('https://www.youtube.com/embed/dQw4w9WgXcQ')?.embedUrl).toBe(`${YT}dQw4w9WgXcQ`);
    expect(toEmbed('https://www.youtube.com/live/dQw4w9WgXcQ')?.embedUrl).toBe(`${YT}dQw4w9WgXcQ`);
  });

  it('keeps playlist and start time', () => {
    expect(toEmbed('https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG')?.embedUrl).toBe(
      `${YT}videoseries?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG`,
    );
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123')?.embedUrl).toBe(
      `${YT}dQw4w9WgXcQ?list=PLabc123`,
    );
    expect(toEmbed('https://youtu.be/dQw4w9WgXcQ?t=90')?.embedUrl).toBe(`${YT}dQw4w9WgXcQ?start=90`);
    expect(toEmbed('https://youtu.be/dQw4w9WgXcQ?t=1m30s')?.embedUrl).toBe(`${YT}dQw4w9WgXcQ?start=90`);
  });

  it('rejects malformed ids and look-alike hosts', () => {
    expect(toEmbed('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ"><script>')).toBeNull();
    expect(toEmbed('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(toEmbed('https://www.youtube.com/@channel')).toBeNull();
    expect(toEmbed('javascript://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });
});

describe('toEmbed: Spotify', () => {
  it('maps every supported kind', () => {
    for (const kind of ['track', 'album', 'playlist', 'episode', 'show', 'artist']) {
      expect(toEmbed(`https://open.spotify.com/${kind}/4uLU6hMCjMI75M1A2tKUQC?si=abc`)).toEqual({
        provider: 'spotify',
        embedUrl: `https://open.spotify.com/embed/${kind}/4uLU6hMCjMI75M1A2tKUQC`,
      });
    }
    expect(toEmbed('https://open.spotify.com/intl-tr/track/4uLU6hMCjMI75M1A2tKUQC')?.embedUrl).toBe(
      'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC',
    );
  });

  it('rejects unknown kinds, bad ids and spotify: URIs', () => {
    expect(toEmbed('https://open.spotify.com/user/someone')).toBeNull();
    expect(toEmbed('https://open.spotify.com/track/../../x')).toBeNull();
    expect(toEmbed('spotify:track:4uLU6hMCjMI75M1A2tKUQC')).toBeNull();
    expect(toEmbed('https://spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')).toBeNull();
  });

  it('returns null for ordinary pages', () => {
    expect(toEmbed('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });
});

describe('classifyUrl', () => {
  it('picks embed, image, link or null', () => {
    expect(classifyUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('embed');
    expect(classifyUrl('https://open.spotify.com/album/4uLU6hMCjMI75M1A2tKUQC')).toBe('embed');
    expect(classifyUrl('https://i.example.com/cat.JPG?w=200')).toBe('image');
    expect(isImageUrl('https://i.example.com/logo.svg')).toBe(false);
    expect(classifyUrl('https://example.com/article')).toBe('link');
    expect(classifyUrl('just some text')).toBeNull();
    expect(classifyUrl('javascript:alert(1)')).toBeNull();
  });
});
