import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { UPLOAD_MAX_BYTES, UPLOAD_NAME_PATTERN } from '../shared/types';
import { createApp, type AdashApp } from './index';
import { sniffImageType } from './uploads';

let tmp: string | undefined;
let current: AdashApp | undefined;

afterEach(() => {
  current?.close();
  current = undefined;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

function make(token?: string) {
  tmp = mkdtempSync(join(tmpdir(), 'adash-up-'));
  current = createApp({ dbPath: join(tmp, 'adash.db'), token, webDist: '/nonexistent-adash-dist' });
  return current;
}

/** A real, decodable 1x1 RGBA PNG. */
function tinyPng(rgba: [number, number, number, number] = [255, 0, 0, 255]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from([0, ...rgba]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function upload(a: AdashApp, body: BodyInit | Uint8Array, contentType?: string, headers: Record<string, string> = {}) {
  const res = await a.app.request('/api/uploads', {
    method: 'POST',
    headers: contentType ? { 'Content-Type': contentType, ...headers } : headers,
    body: body as BodyInit,
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

describe('sniffImageType', () => {
  it('recognizes the five allowed formats by magic bytes only', () => {
    expect(sniffImageType(tinyPng())).toBe('image/png');
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBe('image/jpeg');
    expect(sniffImageType(Buffer.from('GIF89a\x01\x00', 'latin1'))).toBe('image/gif');
    expect(sniffImageType(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(sniffImageType(Buffer.from('\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avifmif1miaf', 'latin1'))).toBe('image/avif');
    expect(sniffImageType(Buffer.from('\x00\x00\x00\x1cftypmif1\x00\x00\x00\x00mif1avifmiaf', 'latin1'))).toBe('image/avif');
    expect(sniffImageType(Buffer.from('\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isommp41', 'latin1'))).toBeNull(); // mp4
    expect(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffImageType(Buffer.from('<!doctype html><script>alert(1)</script>'))).toBeNull();
    expect(sniffImageType(Buffer.from([0x89, 0x50]))).toBeNull();
  });
});

describe('POST /api/uploads + GET /uploads/<name>', () => {
  it('stores a raw PNG under a sha256 name next to the DB and serves it back byte-identical', async () => {
    const a = make();
    const png = tinyPng();
    const r = await upload(a, png, 'image/png');
    expect(r.status).toBe(201);
    const hash = createHash('sha256').update(png).digest('hex').slice(0, 32);
    expect(r.json).toEqual({ url: `/uploads/${hash}.png`, bytes: png.length, type: 'image/png' });
    expect(existsSync(join(tmp!, 'uploads', `${hash}.png`))).toBe(true);

    const g = await a.app.request(r.json.url);
    expect(g.status).toBe(200);
    expect(g.headers.get('content-type')).toBe('image/png');
    expect(g.headers.get('x-content-type-options')).toBe('nosniff');
    expect(g.headers.get('cache-control')).toMatch(/max-age=31536000/);
    expect(Buffer.from(await g.arrayBuffer()).equals(png)).toBe(true);

    // same bytes -> same name, one file
    const again = await upload(a, png, 'image/png');
    expect(again.json.url).toBe(r.json.url);
    expect(readdirSync(join(tmp!, 'uploads')).filter((f) => UPLOAD_NAME_PATTERN.test(f))).toHaveLength(1);

    // usable as an image widget src
    const w = await a.app.request('/api/widgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'image', title: 'photo', data: { src: r.json.url } }),
    });
    expect((await w.json()).data.src).toBe(r.json.url);
  });

  it('accepts multipart field "file" and takes the type from the bytes', async () => {
    const a = make();
    const png = tinyPng([0, 255, 0, 255]);
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(png)], { type: 'application/octet-stream' }), 'x.png');
    const r = await upload(a, fd);
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ type: 'image/png', bytes: png.length });
    expect(r.json.url).toMatch(/^\/uploads\/[a-f0-9]{32}\.png$/);

    const noFile = new FormData();
    noFile.append('other', 'x');
    expect((await upload(a, noFile)).status).toBe(400);

    const svg = new FormData();
    svg.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }), 'x.svg');
    expect((await upload(a, svg)).status).toBe(415);

    // a cross-site multipart post (no preflight possible) is refused
    const fd2 = new FormData();
    fd2.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'x.png');
    expect((await upload(a, fd2, undefined, { Origin: 'https://evil.example' })).status).toBe(403);
    const fd3 = new FormData();
    fd3.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'x.png');
    expect((await upload(a, fd3, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
  });

  it('rejects svg, html, text, mismatched magic and empty bodies', async () => {
    const a = make();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    expect((await upload(a, svg, 'image/svg+xml')).status).toBe(415);
    expect((await upload(a, '<html><script>alert(1)</script></html>', 'text/html')).status).toBe(415);
    expect((await upload(a, 'hello', 'text/plain')).status).toBe(415);
    expect((await upload(a, tinyPng(), 'application/json')).status).toBe(415);
    expect((await upload(a, tinyPng())).status).toBe(415); // no content type
    // declared png, body is svg / html
    expect((await upload(a, svg, 'image/png')).status).toBe(415);
    expect((await upload(a, '<!doctype html><p>x', 'image/jpeg')).status).toBe(415);
    // declared jpeg, body is a real png
    expect((await upload(a, tinyPng(), 'image/jpeg')).status).toBe(415);
    expect((await upload(a, new Uint8Array(0), 'image/png')).status).toBe(400);
    expect(existsSync(join(tmp!, 'uploads')) ? readdirSync(join(tmp!, 'uploads')) : []).toEqual([]);
  });

  it('rejects bodies over 15MB with 413', async () => {
    const a = make();
    const big = Buffer.alloc(UPLOAD_MAX_BYTES + 1);
    tinyPng().copy(big);
    expect((await upload(a, big, 'image/png')).status).toBe(413);
    expect((await upload(a, big, 'image/png', { 'Content-Length': String(big.length) })).status).toBe(413);
    // exactly the max is fine
    const max = big.subarray(0, UPLOAD_MAX_BYTES);
    expect((await upload(a, max, 'image/png')).status).toBe(201);
  });

  it('needs the token when ADASH_TOKEN is set; GET stays public', async () => {
    const a = make('s3cret');
    expect((await upload(a, tinyPng(), 'image/png')).status).toBe(401);
    const ok = await upload(a, tinyPng(), 'image/png', { Authorization: 'Bearer s3cret' });
    expect(ok.status).toBe(201);
    expect((await a.app.request(ok.json.url)).status).toBe(200);
  });

  it('GET /uploads only serves strictly valid names (no traversal)', async () => {
    const a = make();
    const ok = await upload(a, tinyPng(), 'image/png');
    const name = ok.json.url.slice('/uploads/'.length);
    for (const p of [
      '/uploads/..%2fadash.db',
      '/uploads/..%2F..%2Fetc%2Fpasswd',
      '/uploads/%2e%2e%2fadash.db',
      '/uploads/adash.db',
      `/uploads/${name.toUpperCase()}`,
      `/uploads/${name}.svg`,
      `/uploads/${name.replace('.png', '.svg')}`,
      `/uploads/${'b'.repeat(32)}.png`, // valid shape, missing file
      '/uploads/',
    ]) {
      const r = await a.app.request(p);
      expect([400, 404], p).toContain(r.status);
      expect(r.headers.get('content-type') ?? '', p).not.toMatch(/^image\//);
    }
  });
});
