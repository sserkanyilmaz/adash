import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZES, EMBED_DEFAULT_SIZES } from '../../../shared/types';
import { STICKY_PASTE_MAX, classifyText, droppedUrl, isUploadableImage, titleFromFileName } from './paste';

describe('classifyText (paste / drop rules)', () => {
  it('YouTube and Spotify URLs become embeds with the right default size', () => {
    expect(classifyText('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toMatchObject({
      type: 'embed',
      title: 'YouTube',
      data: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      size: EMBED_DEFAULT_SIZES.youtube,
    });
    expect(classifyText('  https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC \n')).toMatchObject({
      type: 'embed',
      title: 'Spotify',
      size: EMBED_DEFAULT_SIZES.spotify,
    });
  });

  it('image URLs become image widgets titled after the file', () => {
    expect(classifyText('https://example.com/photos/kedi.JPG?x=1')).toEqual({
      type: 'image',
      title: 'kedi',
      data: { src: 'https://example.com/photos/kedi.JPG?x=1' },
      size: DEFAULT_SIZES.image,
    });
  });

  it('other http(s) URLs become links titled with the host', () => {
    expect(classifyText('https://www.github.com/anthropics')).toEqual({
      type: 'link',
      title: 'github.com',
      data: { url: 'https://www.github.com/anthropics' },
      size: DEFAULT_SIZES.link,
    });
  });

  it('non-http schemes and other text become stickies (never a link)', () => {
    for (const t of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'merhaba dünya']) {
      const s = classifyText(t);
      expect(s?.type).toBe('sticky');
      expect(s?.data).toEqual({ text: t });
    }
  });

  it('text that merely contains a URL is a sticky', () => {
    expect(classifyText('bak: https://example.com')?.type).toBe('sticky');
  });

  it('empty text gives nothing, long text is cut', () => {
    expect(classifyText('  \n ')).toBeNull();
    const long = 'a'.repeat(STICKY_PASTE_MAX + 50);
    expect((classifyText(long)?.data as { text: string }).text).toHaveLength(STICKY_PASTE_MAX);
  });

  it('normalizes CRLF in stickies', () => {
    expect(classifyText('a\r\nb')?.data).toEqual({ text: 'a\nb' });
  });
});

describe('droppedUrl', () => {
  it('takes the first real line of text/uri-list', () => {
    expect(droppedUrl('# comment\nhttps://a.com/x\nhttps://b.com', '')).toBe('https://a.com/x');
  });
  it('falls back to a single URL in text/plain', () => {
    expect(droppedUrl('', ' https://a.com ')).toBe('https://a.com/');
    expect(droppedUrl('', 'hello https://a.com')).toBeNull();
    expect(droppedUrl('javascript:alert(1)', 'javascript:alert(1)')).toBeNull();
  });
});

describe('file helpers', () => {
  it('titles uploads from the file name', () => {
    expect(titleFromFileName('Tatil 2026.jpeg')).toBe('Tatil 2026');
    expect(titleFromFileName('image.png')).toBe('Fotoğraf');
    expect(titleFromFileName(undefined)).toBe('Fotoğraf');
  });
  it('uploads raster images only, never svg', () => {
    expect(isUploadableImage('image/png')).toBe(true);
    expect(isUploadableImage('image/svg+xml')).toBe(false);
    expect(isUploadableImage('text/html')).toBe(false);
    expect(isUploadableImage('', 'foto.HEIC')).toBe(false);
    expect(isUploadableImage('', 'foto.webp')).toBe(true);
  });
});
