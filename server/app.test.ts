import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatShortDate, type ChangeEvent, type LogItem, type Widget } from '../shared/types';
import { createApp, defaultSize, type AdashApp } from './index';
import { slugify, uniqueSlug } from './validate';

let current: AdashApp | undefined;
let tmp: string | undefined;

function make(opts: { token?: string; webDist?: string } = {}) {
  current = createApp({ dbPath: ':memory:', webDist: opts.webDist ?? '/nonexistent-adash-dist', ...opts });
  return current;
}

afterEach(() => {
  current?.close();
  current = undefined;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

async function call(a: AdashApp, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await a.app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, res };
}

describe('widgets CRUD', () => {
  it('creates, lists, gets, patches, deletes', async () => {
    const a = make();
    expect((await call(a, 'GET', '/api/health')).json).toEqual({ ok: true });

    const c = await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'Balance', data: { value: '1200' } });
    expect(c.status).toBe(201);
    const w = c.json as Widget;
    expect(w).toMatchObject({ id: 'balance', type: 'stat', title: 'Balance', x: 0, y: 0, w: 300, h: 200, z: 0 });
    expect(w.data).toEqual({ value: 1200 });
    expect(w.createdAt).toMatch(/^\d{4}-\d\d-\d\dT/);

    expect((await call(a, 'GET', '/api/widgets')).json).toHaveLength(1);
    expect((await call(a, 'GET', '/api/widgets/balance')).json.title).toBe('Balance');

    const p = await call(a, 'PATCH', '/api/widgets/balance', { title: 'New', w: 400, x: -50, z: 7 });
    expect(p.status).toBe(200);
    expect(p.json).toMatchObject({ title: 'New', w: 400, h: 200, x: -50, y: 0, z: 7, type: 'stat' });

    expect((await call(a, 'DELETE', '/api/widgets/balance')).json).toEqual({ ok: true });
    expect((await call(a, 'GET', '/api/widgets/balance')).status).toBe(404);
    expect((await call(a, 'DELETE', '/api/widgets/balance')).status).toBe(404);
  });

  it('applies type defaults, merging request config/data over them', async () => {
    const a = make();
    const log = (await call(a, 'POST', '/api/widgets', { type: 'log', title: 'L', config: { unit: '₺' } })).json;
    expect(log.config).toEqual({ unit: '₺', showTotal: true, showChart: true });
    expect(log.data).toEqual({ items: [] });
    const chart = (await call(a, 'POST', '/api/widgets', { type: 'chart', title: 'C' })).json;
    expect(chart.config).toEqual({ kind: 'line' });
    expect(chart).toMatchObject({ w: 640, h: 320 });
    const table = (await call(a, 'POST', '/api/widgets', { type: 'table', title: 'T', config: { columns: ['a', 'b'] } })).json;
    expect(table.config.columns).toEqual(['a', 'b']);
    const note = (await call(a, 'POST', '/api/widgets', { type: 'note', title: 'N' })).json;
    expect(note.data).toEqual({ text: '' });
    const custom = (await call(a, 'POST', '/api/widgets', { type: 'custom', title: 'X', data: { html: '<b>hi</b>' } })).json;
    expect(custom.data.html).toBe('<b>hi</b>');
  });

  it('PATCH shallow-merges config and data; null deletes a key; type/id immutable', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', {
      id: 's',
      type: 'stat',
      title: 'S',
      data: { value: 1, label: 'old', unit: '$', delta: 2 },
    });
    const p = await call(a, 'PATCH', '/api/widgets/s', { data: { value: '5', delta: null } });
    expect(p.json.data).toEqual({ value: 5, label: 'old', unit: '$' });

    await call(a, 'POST', '/api/widgets', { id: 'l', type: 'log', title: 'L' });
    const pc = await call(a, 'PATCH', '/api/widgets/l', { config: { showChart: false } });
    expect(pc.json.config).toEqual({ unit: '$', showTotal: true, showChart: false });

    expect((await call(a, 'PATCH', '/api/widgets/s', { type: 'note' })).status).toBe(400);
    expect((await call(a, 'PATCH', '/api/widgets/s', { id: 'other' })).status).toBe(400);
    expect((await call(a, 'PATCH', '/api/widgets/s', { data: 'x' })).status).toBe(400);
  });

  it('validates type, body, ids, and numbers', async () => {
    const a = make();
    expect((await call(a, 'POST', '/api/widgets', { type: 'bogus', title: 'x' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', { title: 'x' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', [1, 2])).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', 'not json')).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', '')).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', { type: 'stat' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'x', id: 'Bad ID' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'x', w: 'abc' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets', { type: 'chart', title: 'x', config: { kind: 'pie' } })).status).toBe(400);
    expect((await call(a, 'GET', '/api/widgets/BAD_ID')).status).toBe(400);
    const r = await call(a, 'POST', '/api/widgets', { type: 'bogus', title: 'x' });
    expect(typeof r.json.error).toBe('string');
    // numeric coercion + clamping
    const w = (await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'n', w: '20', h: '2', x: '11.4', y: '-200' })).json;
    expect(w).toMatchObject({ w: 120, h: 80, x: 11, y: -200 });
    const st = (await call(a, 'POST', '/api/widgets', { type: 'sticky', title: 'st', w: 10, h: 10, x: 1e12 })).json;
    expect(st).toMatchObject({ w: 60, h: 60, x: 10_000_000 });
  });

  it('auto-placement never saturates: z renumbers at the bound, x wraps to a new row', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'a' });
    await call(a, 'POST', '/api/widgets', { type: 'frame', title: 'f' });
    const top = await call(a, 'PATCH', '/api/widgets/a', { z: 99_999_999 });
    expect(top.json.z).toBe(1_000_000);
    const events: ChangeEvent[] = [];
    const off = a.bus.subscribe((e) => events.push(e));
    const n1 = (await call(a, 'POST', '/api/widgets', { type: 'note', title: 'n1', x: 0, y: 500 })).json as Widget;
    const n2 = (await call(a, 'POST', '/api/widgets', { type: 'note', title: 'n2', x: 0, y: 900 })).json as Widget;
    const f2 = (await call(a, 'POST', '/api/widgets', { type: 'frame', title: 'f2', x: 0, y: 1500 })).json as Widget;
    off();
    expect(events.some((e) => e.kind === 'layout')).toBe(true);
    const z = Object.fromEntries(((await call(a, 'GET', '/api/widgets')).json as Widget[]).map((w) => [w.id, w.z]));
    // order kept and every new widget strictly in front (frames strictly behind)
    expect(z.f).toBeLessThan(z.a);
    expect(n1.z).toBeGreaterThan(z.a);
    expect(n2.z).toBeGreaterThan(n1.z);
    expect(f2.z).toBeLessThan(z.f);
    expect(Math.max(...Object.values(z))).toBeLessThan(1_000_000);

    // A widget at the x bound: the next auto-placed one starts a new row instead of stacking at the clamp.
    await call(a, 'PATCH', '/api/widgets/n2', { x: 99_999_999 });
    const r1 = (await call(a, 'POST', '/api/widgets', { type: 'note', title: 'r1' })).json as Widget;
    const r2 = (await call(a, 'POST', '/api/widgets', { type: 'note', title: 'r2' })).json as Widget;
    expect(r1.x).toBeLessThan(10_000_000 - r1.w);
    expect(r2.y).toBeGreaterThan(r1.y);
  });

  it('rejects bodies over 1MB with 413', async () => {
    const a = make();
    const big = JSON.stringify({ type: 'note', title: 'big', data: { text: 'x'.repeat(1024 * 1024 + 10) } });
    expect((await call(a, 'POST', '/api/widgets', big)).status).toBe(413);
  });
});

describe('slugs', () => {
  it('transliterates Turkish and strips punctuation', () => {
    expect(slugify('Günlük Kârlar')).toBe('gunluk-karlar');
    expect(slugify('İşçi Ödemeleri — ĞÜŞ')).toBe('isci-odemeleri-gus');
    expect(slugify('!!!')).toBe('widget');
    expect(slugify('a'.repeat(100))).toHaveLength(64);
  });

  it('suffixes -2, -3 on collision and stays within 64 chars', async () => {
    const a = make();
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await call(a, 'POST', '/api/widgets', { type: 'note', title: 'Daily Profits' })).json.id);
    expect(ids).toEqual(['daily-profits', 'daily-profits-2', 'daily-profits-3']);
    const long = uniqueSlug('b'.repeat(80), (s) => s === 'b'.repeat(64));
    expect(long).toBe('b'.repeat(62) + '-2');
  });

  it('returns 409 when an explicit id is taken', async () => {
    const a = make();
    expect((await call(a, 'POST', '/api/widgets', { id: 'profits', type: 'log', title: 'A' })).status).toBe(201);
    const dup = await call(a, 'POST', '/api/widgets', { id: 'profits', type: 'log', title: 'B' });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toMatch(/profits/);
  });
});

describe('items', () => {
  it('adds, edits, deletes log items with coercion and defaults', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'profits', type: 'log', title: 'Daily Profits' });
    const i1 = await call(a, 'POST', '/api/widgets/profits/items', { label: 'LP', amount: '-150', date: 'Nov 12' });
    expect(i1.status).toBe(201);
    expect(i1.json).toMatchObject({ label: 'LP', amount: -150, date: 'Nov 12' });
    expect(i1.json.id).toMatch(/^[A-Za-z0-9_-]{8}$/);
    const i2 = await call(a, 'POST', '/api/widgets/profits/items', { label: 'BTC 50x', amount: 3500 });
    expect(i2.json.date).toBe(formatShortDate(new Date()));

    const w = (await call(a, 'GET', '/api/widgets/profits')).json;
    expect(w.data.items.map((i: LogItem) => i.label)).toEqual(['LP', 'BTC 50x']);
    expect(w.data.items.reduce((s: number, i: LogItem) => s + (i.amount ?? 0), 0)).toBe(3350);

    const e = await call(a, 'PATCH', `/api/widgets/profits/items/${i1.json.id}`, { label: 'LP fee', note: 'x' });
    expect(e.json).toMatchObject({ id: i1.json.id, label: 'LP fee', amount: -150, note: 'x' });
    const e2 = await call(a, 'PATCH', `/api/widgets/profits/items/${i1.json.id}`, { amount: null, note: null });
    expect(e2.json).toEqual({ id: i1.json.id, label: 'LP fee', date: 'Nov 12' });
    expect((await call(a, 'PATCH', `/api/widgets/profits/items/${i1.json.id}`, { amount: 'abc' })).status).toBe(400);

    expect((await call(a, 'DELETE', `/api/widgets/profits/items/${i1.json.id}`)).json).toEqual({ ok: true });
    expect((await call(a, 'GET', '/api/widgets/profits')).json.data.items).toHaveLength(1);
    expect((await call(a, 'DELETE', `/api/widgets/profits/items/${i1.json.id}`)).status).toBe(404);
    expect((await call(a, 'PATCH', '/api/widgets/profits/items/bad!id', {})).status).toBe(400);
  });

  it('handles chart and table items; table cells merge', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'c', type: 'chart', title: 'C' });
    const pt = await call(a, 'POST', '/api/widgets/c/items', { x: 'Pzt', y: '3.5' });
    expect(pt.json).toMatchObject({ x: 'Pzt', y: 3.5 });
    expect((await call(a, 'POST', '/api/widgets/c/items', { x: 'Sal' })).status).toBe(400);

    await call(a, 'POST', '/api/widgets', { id: 't', type: 'table', title: 'T', config: { columns: ['name', 'qty'] } });
    const row = await call(a, 'POST', '/api/widgets/t/items', { cells: { name: 'apple', qty: 3 } });
    expect(row.json.cells).toEqual({ name: 'apple', qty: 3 });
    const ed = await call(a, 'PATCH', `/api/widgets/t/items/${row.json.id}`, { cells: { qty: 5, color: 'red' } });
    expect(ed.json.cells).toEqual({ name: 'apple', qty: 5, color: 'red' });
    const rm = await call(a, 'PATCH', `/api/widgets/t/items/${row.json.id}`, { cells: { color: null } });
    expect(rm.json.cells).toEqual({ name: 'apple', qty: 5 });
    expect((await call(a, 'POST', '/api/widgets/t/items', { cells: { name: { nested: 1 } } })).status).toBe(400);
  });

  it('rejects items on non-row widgets and missing widgets', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 's', type: 'stat', title: 'S' });
    expect((await call(a, 'POST', '/api/widgets/s/items', { label: 'x' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets/nope/items', { label: 'x' })).status).toBe(404);
  });

  it('assigns ids to items supplied in data.items on create', async () => {
    const a = make();
    const w = (
      await call(a, 'POST', '/api/widgets', {
        type: 'log',
        title: 'pre',
        data: { items: [{ label: 'a', amount: '1', date: '1 Ocak' }, { id: 'keepme', label: 'b', date: '2 Ocak' }] },
      })
    ).json;
    expect(w.data.items[0].id).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(w.data.items[0].amount).toBe(1);
    expect(w.data.items[1].id).toBe('keepme');
  });
});

describe('layout + placement', () => {
  it('places new widgets to the right of the bounding box, top-aligned; z = max+1, frames go behind', async () => {
    const a = make();
    const s1 = (await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'a' })).json; // 300x200
    expect(s1).toMatchObject({ x: 0, y: 0, w: 300, h: 200, z: 0 });
    const s2 = (await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'b' })).json;
    expect(s2).toMatchObject({ x: 324, y: 0, z: 1 });
    // a widget placed above-left moves the box's top edge
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'c', x: -500, y: -300 }); // 320x220, z 2
    const d = (await call(a, 'POST', '/api/widgets', { type: 'chart', title: 'd' })).json;
    expect(d).toMatchObject({ x: 648, y: -300, z: 3 });
    const f = (await call(a, 'POST', '/api/widgets', { type: 'frame', title: 'Area' })).json;
    expect(f).toMatchObject({ x: 648 + 640 + 24, y: -300, w: 900, h: 600, z: -1 });
    const f2 = (await call(a, 'POST', '/api/widgets', { type: 'frame', title: 'Area 2' })).json;
    expect(f2.z).toBe(-2);
    // only one coordinate given: the other takes the auto-placed value
    const g = (await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'g', y: 999 })).json;
    expect(g).toMatchObject({ x: f2.x + 900 + 24, y: 999, z: 4 });
    const h = (await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'h', x: 5 })).json;
    expect(h).toMatchObject({ x: 5, y: -300 });
    // explicit z wins
    expect((await call(a, 'POST', '/api/widgets', { type: 'stat', title: 'i', z: 42 })).json.z).toBe(42);
    // list is ordered back to front
    const zs = (await call(a, 'GET', '/api/widgets')).json.map((w: Widget) => w.z);
    expect(zs).toEqual([...zs].sort((p: number, q: number) => p - q));
  });

  it('uses per-type default sizes, Spotify embeds start smaller', async () => {
    const a = make();
    const sizes: Record<string, [number, number]> = {};
    for (const type of ['image', 'embed', 'web', 'link', 'todo', 'sticky', 'frame', 'log', 'table', 'custom']) {
      const w = (await call(a, 'POST', '/api/widgets', { type, title: type })).json;
      sizes[type] = [w.w, w.h];
    }
    expect(sizes).toEqual({
      image: [320, 240],
      embed: [480, 300],
      web: [720, 520],
      link: [340, 120],
      todo: [300, 360],
      sticky: [220, 220],
      frame: [900, 600],
      log: [420, 440],
      table: [640, 420],
      custom: [420, 320],
    });
    const sp = (await call(a, 'POST', '/api/widgets', { type: 'embed', title: 'sp', data: { url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' } })).json;
    expect([sp.w, sp.h]).toEqual([420, 152]);
    expect(defaultSize('embed', { url: 'https://youtu.be/dQw4w9WgXcQ' })).toEqual({ w: 480, h: 300 });
  });

  it('PUT /api/layout merges partial entries (incl. z) and rejects unknown ids atomically', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'a', type: 'stat', title: 'a' });
    await call(a, 'POST', '/api/widgets', { id: 'b', type: 'sticky', title: 'b' });
    const ok = await call(a, 'PUT', '/api/layout', [
      { id: 'a', x: -640, y: 1200, w: 640, h: 330, z: 9 },
      { id: 'b', x: '16', y: '-8.6' },
    ]);
    expect(ok.json).toEqual({ ok: true });
    expect((await call(a, 'GET', '/api/widgets/a')).json).toMatchObject({ x: -640, y: 1200, w: 640, h: 330, z: 9 });
    expect((await call(a, 'GET', '/api/widgets/b')).json).toMatchObject({ x: 16, y: -9, w: 220, h: 220, z: 1 });
    // min size per type; z only
    await call(a, 'PUT', '/api/layout', [{ id: 'b', w: 1, h: 1 }, { id: 'a', z: -3 }]);
    expect((await call(a, 'GET', '/api/widgets/b')).json).toMatchObject({ w: 60, h: 60, x: 16 });
    expect((await call(a, 'GET', '/api/widgets/a')).json).toMatchObject({ z: -3, x: -640 });

    const badReq = await call(a, 'PUT', '/api/layout', [
      { id: 'a', x: 0, y: 9 },
      { id: 'ghost', x: 0, y: 0 },
    ]);
    expect(badReq.status).toBe(400);
    expect((await call(a, 'GET', '/api/widgets/a')).json).toMatchObject({ x: -640, y: 1200 });
    expect((await call(a, 'PUT', '/api/layout', { id: 'a' })).status).toBe(400);
    expect((await call(a, 'PUT', '/api/layout', [{ id: 'a', x: 'abc' }])).status).toBe(400);
    expect((await call(a, 'PUT', '/api/layout', [{ x: 1 }])).status).toBe(400);
  });
});

describe('v2 widget data validation', () => {
  it('image src must be http(s) or /uploads/<name>', async () => {
    const a = make();
    const mk = (data: unknown) => call(a, 'POST', '/api/widgets', { type: 'image', title: 'img', data });
    expect((await mk({})).json.data).toEqual({ src: '' });
    expect((await mk({ src: 'https://example.com/a.png', caption: 'Deniz', fit: 'contain' })).json.data).toEqual({
      src: 'https://example.com/a.png',
      caption: 'Deniz',
      fit: 'contain',
    });
    const up = '/uploads/' + 'a'.repeat(32) + '.png';
    expect((await mk({ src: up })).json.data.src).toBe(up);
    for (const src of [
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
      'img/a.png',
      '/uploads/../adash.db',
      '/uploads/' + 'a'.repeat(32) + '.svg',
      '//evil.example/a.png',
    ]) {
      expect((await mk({ src })).status, src).toBe(400);
    }
    expect((await mk({ src: 'https://x.io/a.png', fit: 'stretch' })).status).toBe(400);
    const w = (await mk({ src: 'https://x.io/a.png', caption: 'c' })).json;
    const p = await call(a, 'PATCH', `/api/widgets/${w.id}`, { data: { caption: null, src: 'vbscript:x' } });
    expect(p.status).toBe(400);
    const p2 = await call(a, 'PATCH', `/api/widgets/${w.id}`, { data: { caption: null } });
    expect(p2.json.data).toEqual({ src: 'https://x.io/a.png' });
  });

  it('embed/web/link urls must be http(s); link image optional', async () => {
    const a = make();
    for (const type of ['embed', 'web', 'link']) {
      expect((await call(a, 'POST', '/api/widgets', { type, title: type })).json.data.url).toBe('');
      expect((await call(a, 'POST', '/api/widgets', { type, title: type, data: { url: 'https://a.example/x' } })).json.data.url).toBe(
        'https://a.example/x',
      );
      for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'file:///x', 'ftp://a.example/', '/relative', 7]) {
        expect((await call(a, 'POST', '/api/widgets', { type, title: type, data: { url } })).status, `${type} ${url}`).toBe(400);
      }
    }
    const l = await call(a, 'POST', '/api/widgets', {
      type: 'link',
      title: 'L',
      data: { url: 'https://a.example/', title: 'A', description: 'B', image: 'https://a.example/og.jpg' },
    });
    expect(l.json.data).toEqual({ url: 'https://a.example/', title: 'A', description: 'B', image: 'https://a.example/og.jpg' });
    expect((await call(a, 'POST', '/api/widgets', { type: 'link', title: 'L', data: { url: 'https://a.example/', image: 'javascript:x' } })).status).toBe(400);
  });

  it('sticky/frame colors', async () => {
    const a = make();
    const s = (await call(a, 'POST', '/api/widgets', { type: 'sticky', title: 's', data: { text: 'hello', color: 'pink' } })).json;
    expect(s.data).toEqual({ text: 'hello', color: 'pink' });
    expect((await call(a, 'POST', '/api/widgets', { type: 'sticky', title: 's' })).json.data).toEqual({ text: '' });
    expect((await call(a, 'POST', '/api/widgets', { type: 'sticky', title: 's', data: { color: 'red' } })).status).toBe(400);
    const f = (await call(a, 'POST', '/api/widgets', { type: 'frame', title: 'f', data: { color: 'blue' } })).json;
    expect(f.data).toEqual({ color: 'blue' });
    expect((await call(a, 'POST', '/api/widgets', { type: 'frame', title: 'f', data: { color: 'url(x)' } })).status).toBe(400);
    expect((await call(a, 'PATCH', `/api/widgets/${f.id}`, { data: { color: null } })).json.data).toEqual({});
  });
});

describe('todo items', () => {
  it('adds, toggles, edits and deletes todo rows', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'tasks', type: 'todo', title: 'To-Do' });
    const t1 = await call(a, 'POST', '/api/widgets/tasks/items', { text: 'Buy milk' });
    expect(t1.status).toBe(201);
    expect(t1.json).toEqual({ id: t1.json.id, text: 'Buy milk', done: false });
    const t2 = (await call(a, 'POST', '/api/widgets/tasks/items', { text: '', done: 'true' })).json;
    expect(t2).toMatchObject({ text: '', done: true });
    expect((await call(a, 'POST', '/api/widgets/tasks/items', {})).status).toBe(400);
    expect((await call(a, 'POST', '/api/widgets/tasks/items', { text: 'x', done: 'maybe' })).status).toBe(400);

    const d = await call(a, 'PATCH', `/api/widgets/tasks/items/${t1.json.id}`, { done: 1 });
    expect(d.json).toEqual({ id: t1.json.id, text: 'Buy milk', done: true });
    const e = await call(a, 'PATCH', `/api/widgets/tasks/items/${t1.json.id}`, { text: 'Buy milk (2L)', done: false });
    expect(e.json).toEqual({ id: t1.json.id, text: 'Buy milk (2L)', done: false });

    const w = (await call(a, 'GET', '/api/widgets/tasks')).json;
    expect(w.data.items.map((i: any) => [i.text, i.done])).toEqual([
      ['Buy milk (2L)', false],
      ['', true],
    ]);
    expect((await call(a, 'DELETE', `/api/widgets/tasks/items/${t2.id}`)).json).toEqual({ ok: true });
    expect((await call(a, 'GET', '/api/widgets/tasks')).json.data.items).toHaveLength(1);
  });

  it('normalizes data.items on create', async () => {
    const a = make();
    const w = (
      await call(a, 'POST', '/api/widgets', { type: 'todo', title: 't', data: { items: [{ text: 'a' }, { id: 'keep', text: 'b', done: '1' }] } })
    ).json;
    expect(w.data.items[0]).toMatchObject({ text: 'a', done: false });
    expect(w.data.items[1]).toEqual({ id: 'keep', text: 'b', done: true });
  });
});

describe('auth', () => {
  it('requires bearer token for non-GET /api when ADASH_TOKEN set', async () => {
    const a = make({ token: 's3cret' });
    const body = { type: 'note', title: 'n' };
    expect((await call(a, 'POST', '/api/widgets', body)).status).toBe(401);
    expect((await call(a, 'POST', '/api/widgets', body, { Authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await call(a, 'POST', '/api/widgets', body, { Authorization: 'Bearer s3cret' })).status).toBe(201);
    expect((await call(a, 'GET', '/api/widgets')).status).toBe(200);
    expect((await call(a, 'DELETE', '/api/widgets/n')).status).toBe(401);
    expect((await call(a, 'GET', '/api/schema')).json.authRequired).toBe(true);
  });

  it('is open when no token', async () => {
    const a = make();
    expect((await call(a, 'POST', '/api/widgets', { type: 'note', title: 'n' })).status).toBe(201);
    expect((await call(a, 'GET', '/api/schema')).json.authRequired).toBe(false);
  });
});

describe('schema', () => {
  it('describes all widget types and endpoints', async () => {
    const a = make();
    const s = (await call(a, 'GET', '/api/schema')).json;
    expect(s.name).toBe('adash');
    expect(s.version).toBe(2);
    expect(s.gridCols).toBeUndefined();
    expect(s.canvas).toEqual({ units: 'px', infinite: true, zOrder: 'higher-in-front', placementGap: 24, snap: 8 });
    expect(s.uploads.maxBytes).toBe(15 * 1024 * 1024);
    expect(s.uploads.types).toContain('image/png');
    expect(s.widgetTypes.map((t: any) => t.type)).toEqual([
      'log', 'stat', 'chart', 'note', 'table', 'custom', 'image', 'embed', 'web', 'link', 'todo', 'sticky', 'frame',
    ]);
    expect(s.widgetTypes.find((t: any) => t.type === 'log').item.map((f: any) => f.name)).toContain('amount');
    expect(s.widgetTypes.find((t: any) => t.type === 'todo').item.map((f: any) => f.name)).toEqual(['text', 'done']);
    const sticky = s.widgetTypes.find((t: any) => t.type === 'sticky');
    expect(sticky).toMatchObject({ group: 'Plan', nameTr: 'Sticky Note', defaultSize: { w: 220, h: 220 }, minSize: { w: 60, h: 60 } });
    for (const t of s.widgetTypes) expect(t.rowBased).toBe(['log', 'chart', 'table', 'todo'].includes(t.type));
    const paths = s.endpoints.map((e: any) => e.path);
    for (const p of ['/api/events', '/api/uploads', '/uploads/:name', '/api/preview?url=', '/api/layout']) expect(paths).toContain(p);
  });
});

describe('custom live JS data', () => {
  it('stores js and state; PATCH data stays shallow so state writes keep js/html', async () => {
    const a = make();
    const c = await call(a, 'POST', '/api/widgets', { type: 'custom', title: 'Canli', data: { html: '<b>h</b>', js: 'adash.log(1)' } });
    expect(c.status).toBe(201);
    expect(c.json.data).toEqual({ html: '<b>h</b>', js: 'adash.log(1)' });
    const s = await call(a, 'PATCH', '/api/widgets/canli', { data: { state: { n: 1, list: [1, 2], nested: { a: 'b' } } } });
    expect(s.status).toBe(200);
    expect(s.json.data).toEqual({ html: '<b>h</b>', js: 'adash.log(1)', state: { n: 1, list: [1, 2], nested: { a: 'b' } } });
    const j = await call(a, 'PATCH', '/api/widgets/canli', { data: { js: 'adash.log(2)' } });
    expect(j.json.data).toEqual({ html: '<b>h</b>', js: 'adash.log(2)', state: { n: 1, list: [1, 2], nested: { a: 'b' } } });
    const del = await call(a, 'PATCH', '/api/widgets/canli', { data: { js: null, state: null } });
    expect(del.json.data).toEqual({ html: '<b>h</b>' });
  });

  it('rejects non-string js/html and non-object state', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { type: 'custom', title: 'K' });
    for (const data of [{ js: 42 }, { html: {} }, { state: [1, 2] }, { state: 'x' }, { state: 3 }]) {
      const r = await call(a, 'PATCH', '/api/widgets/k', { data });
      expect(r.status, JSON.stringify(data)).toBe(400);
    }
    expect((await call(a, 'POST', '/api/widgets', { type: 'custom', title: 'K2', data: { state: [] } })).status).toBe(400);
  });

  it('caps state at 64KB of JSON (413) and leaves the stored widget alone', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { type: 'custom', title: 'K', data: { js: 'x', state: { keep: true } } });
    const big = { s: 'x'.repeat(64 * 1024) };
    const r = await call(a, 'PATCH', '/api/widgets/k', { data: { state: big } });
    expect(r.status).toBe(413);
    expect(r.json.error).toMatch(/data\.state is too large/);
    const atLimit = { s: 'y'.repeat(64 * 1024 - 8) }; // {"s":"..."} = 8 bytes of framing
    expect((await call(a, 'PATCH', '/api/widgets/k', { data: { state: atLimit } })).status).toBe(200);
    // multi-byte characters count as UTF-8 bytes
    expect((await call(a, 'PATCH', '/api/widgets/k', { data: { state: { s: 'é'.repeat(40 * 1024) } } })).status).toBe(413);
    expect((await call(a, 'GET', '/api/widgets/k')).json.data.js).toBe('x');
  });

  it('accepts html/js up to the body limit', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { type: 'custom', title: 'K' });
    const js = '//' + 'a'.repeat(900 * 1024);
    expect((await call(a, 'PATCH', '/api/widgets/k', { data: { js } })).status).toBe(200);
    expect((await call(a, 'PATCH', '/api/widgets/k', { data: { js: js + 'a'.repeat(200 * 1024) } })).status).toBe(413);
  });
});

describe('schema sdk', () => {
  it('documents custom js/state and the window.adash surface with limits and examples', async () => {
    const a = make();
    const s = (await call(a, 'GET', '/api/schema')).json;
    const custom = s.widgetTypes.find((t: any) => t.type === 'custom');
    expect(custom.data.map((f: any) => f.name)).toEqual(['html', 'js', 'state']);
    expect(custom.data.find((f: any) => f.name === 'state').type).toBe('object');
    const names = s.sdk.surface.map((m: any) => m.name);
    for (const n of ['self', 'list', 'get', 'create', 'update', 'remove', 'addItem', 'updateItem', 'removeItem', 'state.get', 'state.set', 'state.merge', 'on', 'log']) {
      expect(names).toContain(n);
    }
    expect(s.sdk.limits).toEqual({
      writesPerWindow: 30,
      pageWritesPerWindow: 60,
      windowMs: 10000,
      timeoutMs: 10000,
      stateMaxBytes: 65536,
      stateDebounceMs: 400,
      stateMaxWaitMs: 2000,
      consoleLines: 100,
    });
    expect(s.sdk.examples).toHaveLength(3);
    expect(s.sdk.notes.join(' ')).toMatch(/CORS/);
    // examples must be valid module code
    for (const ex of s.sdk.examples) expect(() => new Function('adash', 'return async () => {' + ex.js + '}')).not.toThrow();
    // cli/README.md section 5 carries the same examples verbatim (no drift between the two docs)
    const readme = readFileSync(join(__dirname, '..', 'cli', 'README.md'), 'utf8');
    for (const ex of s.sdk.examples) expect(readme).toContain(ex.js.trimEnd());
    // the daily example uses the local day, not the UTC one
    expect(s.sdk.examples[2].js).not.toMatch(/toISOString/);
  });
});

describe('SSE', () => {
  async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, needle: string, timeoutMs = 2000) {
    const dec = new TextDecoder();
    let buf = '';
    const deadline = Date.now() + timeoutMs;
    while (!buf.includes(needle)) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timeout waiting for ${needle}; got: ${buf}`);
      const r = await Promise.race([
        reader.read(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout; got: ${buf}`)), left)),
      ]);
      if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
    }
    return buf;
  }

  function parseEvents(buf: string): ChangeEvent[] {
    return buf
      .split('\n\n')
      .filter((b) => b.includes('event: change'))
      .map((b) => JSON.parse(b.split('\n').find((l) => l.startsWith('data: '))!.slice(6)));
  }

  it('emits change events for widget, item, layout and delete mutations', async () => {
    const a = make();
    const res = await a.app.request('/api/events');
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    await readUntil(reader, ': connected');
    expect(a.bus.size).toBe(1);

    await call(a, 'POST', '/api/widgets', { id: 'k', type: 'log', title: 'K' });
    let buf = await readUntil(reader, '"id":"k"');
    expect(parseEvents(buf)).toEqual([{ kind: 'widget', id: 'k', board: 'main' }]);

    await call(a, 'POST', '/api/widgets/k/items', { label: 'x', amount: 1 });
    await call(a, 'PUT', '/api/layout', [{ id: 'k', x: 1, y: 0, w: 4, h: 4 }]);
    await call(a, 'DELETE', '/api/widgets/k');
    buf = await readUntil(reader, '"kind":"delete"');
    expect(parseEvents(buf)).toEqual([
      { kind: 'widget', id: 'k', board: 'main' },
      { kind: 'layout', id: '*', ids: ['k'] },
      { kind: 'delete', id: 'k', board: 'main' },
    ]);

    await reader.cancel();
    expect(a.bus.size).toBe(0);
  });

  it('sends heartbeat comments', async () => {
    current = createApp({ dbPath: ':memory:', heartbeatMs: 20, webDist: '/nonexistent-adash-dist' });
    const res = await current.app.request('/api/events');
    const reader = res.body!.getReader();
    const buf = await readUntil(reader, ': ping');
    expect(buf).toContain(': ping\n\n');
    await reader.cancel();
  });
});

describe('static serving', () => {
  it('serves web/dist files with SPA fallback; unknown /api is JSON 404', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-dist-'));
    mkdirSync(join(tmp, 'assets'));
    writeFileSync(join(tmp, 'index.html'), '<!doctype html><title>adash</title>');
    writeFileSync(join(tmp, 'assets', 'app.js'), 'console.log(1)');
    const a = make({ webDist: tmp });

    const root = await a.app.request('/');
    expect(root.status).toBe(200);
    expect(await root.text()).toContain('<title>adash</title>');
    const js = await a.app.request('/assets/app.js');
    expect(js.headers.get('content-type')).toMatch(/javascript/);
    expect(await js.text()).toBe('console.log(1)');
    const deep = await a.app.request('/some/client/route');
    expect(await deep.text()).toContain('<title>adash</title>');
    const trav = await a.app.request('/..%2f..%2fetc%2fpasswd');
    expect(await trav.text()).toContain('<title>adash</title>');

    const api404 = await call(a, 'GET', '/api/nope');
    expect(api404.status).toBe(404);
    expect(api404.json.error).toBeTruthy();
  });

  it('without web/dist returns a hint, API still works', async () => {
    const a = make();
    const r = await a.app.request('/');
    expect(r.status).toBe(404);
    expect(await r.text()).toMatch(/pnpm build/);
  });
});

describe('persistence', () => {
  it('stores to a file DB and reads back after reopen', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-db-'));
    const dbPath = join(tmp, 'sub', 'adash.db');
    const a1 = createApp({ dbPath });
    await call(a1, 'POST', '/api/widgets', { id: 'p', type: 'note', title: 'P', data: { text: 'hello' } });
    a1.close();
    const a2 = createApp({ dbPath });
    current = a2;
    expect((await call(a2, 'GET', '/api/widgets/p')).json.data.text).toBe('hello');
  });
});

describe('concurrent writes (slow request bodies)', () => {
  /** Starts a request whose body arrives in two parts; returns a function that sends the rest. */
  function slowRequest(a: AdashApp, method: string, path: string, body: unknown) {
    const json = JSON.stringify(body);
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
    const enc = new TextEncoder();
    ctrl.enqueue(enc.encode(json.slice(0, 5)));
    const done = Promise.resolve(
      a.app.request(path, {
        method,
        // Content-Length makes bodyLimit pass the stream through unbuffered,
        // like a real slow client (without it bodyLimit buffers first).
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(json)) },
        body: stream,
        // @ts-expect-error duplex is required for streamed request bodies in Node
        duplex: 'half',
      }),
    );
    return async () => {
      ctrl.enqueue(enc.encode(json.slice(5)));
      ctrl.close();
      return done;
    };
  }
  const tick = () => new Promise((r) => setTimeout(r, 20));

  it('POST item: a write that lands while another body is in flight is kept', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'k', type: 'log', title: 'K' });
    const finish = slowRequest(a, 'POST', '/api/widgets/k/items', { label: 'SLOW', amount: 1 });
    await tick();
    expect((await call(a, 'POST', '/api/widgets/k/items', { label: 'FAST', amount: 2 })).status).toBe(201);
    expect((await finish()).status).toBe(201);
    const labels = (await call(a, 'GET', '/api/widgets/k')).json.data.items.map((i: LogItem) => i.label);
    expect(labels.sort()).toEqual(['FAST', 'SLOW']);
  });

  it('PATCH item: a concurrent add is not lost', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'k', type: 'log', title: 'K' });
    const first = (await call(a, 'POST', '/api/widgets/k/items', { label: 'A', amount: 1 })).json;
    const finish = slowRequest(a, 'PATCH', `/api/widgets/k/items/${first.id}`, { label: 'A2' });
    await tick();
    expect((await call(a, 'POST', '/api/widgets/k/items', { label: 'B', amount: 2 })).status).toBe(201);
    expect((await finish()).status).toBe(200);
    const labels = (await call(a, 'GET', '/api/widgets/k')).json.data.items.map((i: LogItem) => i.label);
    expect(labels).toEqual(['A2', 'B']);
  });

  it('PATCH widget title does not wipe items added while its body was in flight', async () => {
    const a = make();
    await call(a, 'POST', '/api/widgets', { id: 'k', type: 'log', title: 'K' });
    const finish = slowRequest(a, 'PATCH', '/api/widgets/k', { title: 'renamed' });
    await tick();
    expect((await call(a, 'POST', '/api/widgets/k/items', { label: 'ADDED', amount: 1 })).status).toBe(201);
    expect((await finish()).status).toBe(200);
    const w = (await call(a, 'GET', '/api/widgets/k')).json;
    expect(w.title).toBe('renamed');
    expect(w.data.items.map((i: LogItem) => i.label)).toEqual(['ADDED']);
  });
});

describe('CSRF guard', () => {
  it('rejects non-JSON writes with 415 (cross-site text/plain cannot write)', async () => {
    const a = make();
    const body = JSON.stringify({ type: 'custom', title: 'pwn', data: { html: '<b>x</b>' } });
    for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
      const res = await a.app.request('/api/widgets', {
        method: 'POST',
        headers: ct ? { 'Content-Type': ct, Origin: 'https://evil.example' } : { Origin: 'https://evil.example' },
        body,
      });
      expect(res.status).toBe(415);
    }
    expect((await call(a, 'GET', '/api/widgets')).json).toEqual([]);
    expect((await call(a, 'POST', '/api/widgets', body, { 'Content-Type': 'application/json; charset=utf-8' })).status).toBe(201);
    // DELETE carries no body and is not a CORS-simple method, so it is allowed without a content type
    const del = await a.app.request('/api/widgets/pwn', { method: 'DELETE' });
    expect(del.status).toBe(200);
  });
});

describe('stat value strings', () => {
  it('keeps strings that would not round-trip as numbers', async () => {
    const a = make();
    const mk = async (value: string) =>
      (await call(a, 'POST', '/api/widgets', { type: 'stat', title: `s${value}`, data: { value } })).json.data.value;
    expect(await mk('1200')).toBe(1200);
    expect(await mk('-3.5')).toBe(-3.5);
    expect(await mk('007')).toBe('007');
    expect(await mk('3.350')).toBe('3.350');
  });
});

describe('boards', () => {
  const mk = () => createApp({ dbPath: ':memory:' });

  it('starts with one board and puts widgets on it by default', async () => {
    const a = mk();
    expect((await call(a, 'GET', '/api/boards')).json).toMatchObject([{ id: 'main', name: 'Main', pos: 0, widgets: 0 }]);
    const w = await call(a, 'POST', '/api/widgets', { type: 'note', title: 'N' });
    expect(w.json.board).toBe('main');
    expect((await call(a, 'GET', '/api/boards')).json[0].widgets).toBe(1);
    a.close();
  });

  it('creates boards with slugged ids; placement and z are per board', async () => {
    const a = mk();
    const b = await call(a, 'POST', '/api/boards', { name: '  Café  Notes ' });
    expect(b.status).toBe(201);
    expect(b.json).toMatchObject({ id: 'cafe-notes', name: 'Café Notes', pos: 1, widgets: 0 });
    expect((await call(a, 'POST', '/api/boards', { name: 'Café Notes' })).json.id).toBe('cafe-notes-2');
    expect((await call(a, 'POST', '/api/boards', { name: 'X', id: 'main' })).status).toBe(409);
    expect((await call(a, 'POST', '/api/boards', { name: ' ' })).status).toBe(400);

    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'A' });
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'B' });
    // First widget of the new board starts at 0,0 / z 0, whatever is on the other board.
    const w = await call(a, 'POST', '/api/widgets', { type: 'note', title: 'C', board: 'cafe-notes' });
    expect(w.json).toMatchObject({ board: 'cafe-notes', x: 0, y: 0, z: 0 });
    expect((await call(a, 'POST', '/api/widgets', { type: 'note', title: 'D', board: 'missing' })).status).toBe(400);

    expect((await call(a, 'GET', '/api/widgets?board=cafe-notes')).json.map((x: any) => x.id)).toEqual(['c']);
    expect((await call(a, 'GET', '/api/widgets?board=main')).json.map((x: any) => x.id)).toEqual(['a', 'b']);
    expect((await call(a, 'GET', '/api/widgets')).json).toHaveLength(3);
    expect((await call(a, 'GET', '/api/widgets?board=missing')).status).toBe(404);
    a.close();
  });

  it('PATCH board moves a widget to the front of another board', async () => {
    const a = mk();
    await call(a, 'POST', '/api/boards', { name: 'Family' });
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'X', board: 'family', z: 7 });
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'A', x: 50, y: 60 });
    const events: any[] = [];
    a.bus.subscribe((e) => events.push(e));
    const moved = await call(a, 'PATCH', '/api/widgets/a', { board: 'family' });
    expect(moved.json).toMatchObject({ board: 'family', x: 50, y: 60, z: 8 });
    expect(events).toEqual([{ kind: 'widget', id: 'a', board: 'family' }]);
    expect((await call(a, 'PATCH', '/api/widgets/a', { board: 'missing' })).status).toBe(400);
    expect((await call(a, 'GET', '/api/widgets?board=main')).json).toEqual([]);
    a.close();
  });

  it('renames; refuses to delete a non-empty board without ?widgets=delete, and the last board', async () => {
    const a = mk();
    await call(a, 'POST', '/api/boards', { name: 'Family' });
    expect((await call(a, 'PATCH', '/api/boards/family', { name: 'Home' })).json).toMatchObject({ id: 'family', name: 'Home' });
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'A', board: 'family' });
    await call(a, 'POST', '/api/widgets', { type: 'note', title: 'M' });

    expect((await call(a, 'DELETE', '/api/boards/family')).status).toBe(409);
    expect((await call(a, 'GET', '/api/widgets/a')).status).toBe(200);
    const events: any[] = [];
    a.bus.subscribe((e) => events.push(e));
    expect((await call(a, 'DELETE', '/api/boards/family?widgets=delete')).json).toEqual({ ok: true, deletedWidgets: 1 });
    expect(events).toEqual([
      { kind: 'delete', id: 'a', board: 'family' },
      { kind: 'board', id: 'family' },
    ]);
    expect((await call(a, 'GET', '/api/widgets/a')).status).toBe(404);
    expect((await call(a, 'GET', '/api/widgets/m')).status).toBe(200);
    expect((await call(a, 'DELETE', '/api/boards/main?widgets=delete')).status).toBe(409);
    expect((await call(a, 'DELETE', '/api/boards/missing')).status).toBe(404);
    a.close();
  });
});
