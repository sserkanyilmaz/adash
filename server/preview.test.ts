import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AdashApp } from './index';
import { extractMeta, isFrameable } from './preview';

let server: Server;
let base: string;
const hits: Record<string, number> = {};
const agents: string[] = [];

const page = (head: string, body = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const OG = page(
  `<meta charset="utf-8"><title>Fallback title</title>
   <meta property="og:title" content="Sea &amp; Sky">
   <meta name="description" content="Short description">
   <meta property="og:image" content="/img/og.jpg">`,
  '<p>SECRET-BODY-CONTENT</p>',
);

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    hits[path] = (hits[path] ?? 0) + 1;
    agents.push(String(req.headers['user-agent']));
    const html = (body: string, headers: Record<string, string> = {}) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
      res.end(body);
    };
    switch (path) {
      case '/ok':
      case '/count':
        return html(OG);
      case '/xfo-deny':
        return html(OG, { 'X-Frame-Options': 'DENY' });
      case '/xfo-same':
        return html(OG, { 'X-Frame-Options': 'sameorigin' });
      case '/csp-none':
        return html(OG, { 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" });
      case '/csp-self':
        return html(OG, { 'Content-Security-Policy': "frame-ancestors 'self' https://partner.example" });
      case '/csp-us':
        return html(OG, { 'Content-Security-Policy': "script-src 'self'; frame-ancestors 'self' http://localhost" });
      case '/csp-star':
        return html(OG, { 'Content-Security-Policy': 'frame-ancestors *' });
      case '/csp-nofa':
        return html(OG, { 'Content-Security-Policy': "default-src 'none'" });
      case '/redirect':
        res.writeHead(302, { Location: '/ok' });
        return res.end();
      case '/r1':
        res.writeHead(301, { Location: '/r2' });
        return res.end();
      case '/r2':
        res.writeHead(307, { Location: '/r3' });
        return res.end();
      case '/r3':
        res.writeHead(302, { Location: '/r4' });
        return res.end();
      case '/r4':
        res.writeHead(302, { Location: '/ok' });
        return res.end();
      case '/to-js':
        res.writeHead(302, { Location: 'javascript:alert(1)' });
        return res.end();
      case '/to-file':
        res.writeHead(302, { Location: 'file:///etc/passwd' });
        return res.end();
      case '/slow':
        return; // never answers
      case '/slow-body':
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.write('<title>partial</title>');
        return; // body never ends
      case '/big': {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.write('<html><head><title>Big</title>');
        res.write(' '.repeat(700 * 1024));
        res.end('<meta property="og:description" content="too far"></head></html>');
        return;
      }
      case '/missing':
        res.writeHead(404, { 'Content-Type': 'text/html' });
        return res.end('<title>404</title>');
      case '/pic.png':
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      default:
        res.writeHead(404);
        return res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

let current: AdashApp | undefined;
afterEach(() => {
  current?.close();
  current = undefined;
});

function make() {
  current = createApp({ dbPath: ':memory:', webDist: '/nonexistent-adash-dist', preview: { timeoutMs: 400 } });
  return current;
}

async function preview(a: AdashApp, url: string | null) {
  const res = await a.app.request(url === null ? '/api/preview' : `/api/preview?url=${encodeURIComponent(url)}`);
  return { status: res.status, json: (await res.json()) as any };
}

describe('GET /api/preview', () => {
  it('returns og metadata, resolves the image, never the body', async () => {
    const a = make();
    const r = await preview(a, `${base}/ok`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      url: `${base}/ok`,
      title: 'Sea & Sky',
      description: 'Short description',
      image: `${base}/img/og.jpg`,
      frameable: true,
    });
    expect(JSON.stringify(r.json)).not.toContain('SECRET-BODY-CONTENT');
    expect(agents.at(-1)).toBe('adash');
  });

  it('detects frameable=false via X-Frame-Options and CSP frame-ancestors', async () => {
    const a = make();
    const f = async (p: string) => (await preview(a, base + p)).json.frameable;
    expect(await f('/xfo-deny')).toBe(false);
    expect(await f('/xfo-same')).toBe(false);
    expect(await f('/csp-none')).toBe(false);
    expect(await f('/csp-self')).toBe(false);
    expect(await f('/csp-us')).toBe(true); // our origin (http://localhost) is listed
    expect(await f('/csp-star')).toBe(true);
    expect(await f('/csp-nofa')).toBe(true);
    // metadata still present when not frameable
    expect((await preview(a, `${base}/xfo-deny`)).json.title).toBe('Sea & Sky');
  });

  it('follows up to 3 redirects, re-validating each hop', async () => {
    const a = make();
    const r = await preview(a, `${base}/redirect`);
    expect(r.json).toMatchObject({ url: `${base}/ok`, title: 'Sea & Sky', frameable: true });
    const three = await preview(a, `${base}/r2`); // r2 -> r3 -> r4 -> ok
    expect(three.json).toMatchObject({ url: `${base}/ok`, frameable: true });
    const four = await preview(a, `${base}/r1`);
    expect(four.status).toBe(200);
    expect(four.json).toMatchObject({ frameable: false });
    expect(four.json.error).toMatch(/redirect/);
    for (const p of ['/to-js', '/to-file']) {
      const bad = await preview(a, base + p);
      expect(bad.status).toBe(200);
      expect(bad.json.frameable).toBe(false);
      expect(bad.json.error).toMatch(/non-http/);
    }
  });

  it('times out (headers or body) and reports fetch failures as 200 + error', async () => {
    const a = make();
    const t0 = Date.now();
    const slow = await preview(a, `${base}/slow`);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(slow.json).toMatchObject({ url: `${base}/slow`, frameable: false });
    expect(slow.json.error).toMatch(/timed out/);
    const slowBody = await preview(a, `${base}/slow-body`);
    expect(slowBody.json.error).toMatch(/timed out/);

    const missing = await preview(a, `${base}/missing`);
    expect(missing).toMatchObject({ status: 200, json: { frameable: false, error: 'HTTP 404' } });
    // nothing listens on port 9 on loopback
    const refused = await preview(a, 'http://127.0.0.1:9/');
    expect(refused.status).toBe(200);
    expect(refused.json.frameable).toBe(false);
    expect(typeof refused.json.error).toBe('string');
  });

  it('reads at most 512KB of the body', async () => {
    const a = make();
    const r = await preview(a, `${base}/big`);
    expect(r.json.title).toBe('Big');
    expect(r.json.description).toBeUndefined();
  });

  it('non-html responses: no metadata, still frameable', async () => {
    const a = make();
    expect((await preview(a, `${base}/pic.png`)).json).toEqual({ url: `${base}/pic.png`, frameable: true });
  });

  it('rejects missing and non-http(s) urls with 400', async () => {
    const a = make();
    for (const u of [null, '', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'ftp://x.example/', '/relative']) {
      const r = await preview(a, u);
      expect(r.status, String(u)).toBe(400);
      expect(typeof r.json.error).toBe('string');
    }
  });

  it('caches results for repeated urls', async () => {
    const a = make();
    await preview(a, `${base}/count`);
    await preview(a, `${base}/count`);
    await Promise.all([preview(a, `${base}/count`), preview(a, `${base}/count`)]);
    expect(hits['/count']).toBe(1);
  });
});

describe('GET /api/preview with ADASH_TOKEN', () => {
  it('needs the token (the server would otherwise fetch any URL for anyone)', async () => {
    current = createApp({ dbPath: ':memory:', webDist: '/nonexistent-adash-dist', token: 'sekret', preview: { timeoutMs: 400 } });
    const url = `/api/preview?url=${encodeURIComponent(`${base}/ok`)}`;
    expect((await current.app.request(url)).status).toBe(401);
    const ok = await current.app.request(url, { headers: { Authorization: 'Bearer sekret' } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { title: string }).title).toBe('Sea & Sky');
    // Other GETs stay open.
    expect((await current.app.request('/api/widgets')).status).toBe(200);
  });
});

describe('isFrameable', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it('handles CSP source expressions against our origin', () => {
    const us = 'https://dash.example.com';
    expect(isFrameable(h({}), us)).toBe(true);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors https://*.example.com' }), us)).toBe(true);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors https:' }), us)).toBe(true);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors http:' }), 'http://192.0.2.5:4321')).toBe(true);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors dash.example.com' }), us)).toBe(true);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors https://other.example.com' }), us)).toBe(false);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors https://dash.example.com:8443' }), us)).toBe(false);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors http://localhost:4321' }), 'http://localhost:4321')).toBe(true);
    expect(isFrameable(h({ 'content-security-policy': 'frame-ancestors http://localhost' }), 'http://localhost:4321')).toBe(false);
    // two policies (joined with ","): both must allow
    expect(isFrameable(h({ 'content-security-policy': "frame-ancestors *, frame-ancestors 'none'" }), us)).toBe(false);
    expect(isFrameable(h({ 'x-frame-options': 'ALLOWALL' }), us)).toBe(true);
  });
});

describe('extractMeta', () => {
  it('falls back to <title> and twitter tags, drops unsafe image schemes', () => {
    expect(
      extractMeta(
        page(`<title> Hello
          world </title><meta name="twitter:image" content="https://cdn.example/x.png"><meta content='Description' name='description'>`),
        'https://site.example/a',
      ),
    ).toEqual({ title: 'Hello world', description: 'Description', image: 'https://cdn.example/x.png' });
    expect(extractMeta(page('<meta property="og:image" content="javascript:alert(1)">'), 'https://s.example/')).toEqual({});
  });

  it('ignores metadata after </head> and handles odd attribute syntax', () => {
    expect(
      extractMeta(
        `<html><head><META NAME=description CONTENT=short/description data-x><meta property = "og:title" content = 'A "b"' /></head>` +
          `<body><meta name="twitter:image" content="https://cdn.example/late.png"><title>Body</title></body>`,
        'https://s.example/',
      ),
    ).toEqual({ title: 'A "b"', description: 'short/description' });
  });

  // Regression: regex scans were quadratic on unclosed tags (9-17 s per call on 512KB).
  it.each([
    ['unclosed <meta', '<meta '.repeat(87381)],
    ['unclosed <title>', '<title>'.repeat(74898)],
    ['long attribute runs', `<meta ${'a'.repeat(4000)}>`.repeat(128)],
    ['unclosed quotes', `<meta${' a="'.repeat(1000)}>`.repeat(128)],
    ['meta inside an unclosed title', '<title>' + '<meta x=1>'.repeat(50000)],
  ])('stays linear on hostile input: %s', (_name, html) => {
    const t0 = performance.now();
    extractMeta(html, 'https://s.example/');
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
