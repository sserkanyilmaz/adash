// CLI contract test: spawns cli/adash.mjs against a throwaway stub HTTP server and
// asserts the exact method/path/body/headers each command sends.
// Runs under both `node --test cli/adash.test.mjs` and `pnpm test` (vitest).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const runner = process.env.VITEST ? await import('vitest') : await import('node:test');
const test = runner.test;
const before = runner.beforeAll ?? runner.before;
const after = runner.afterAll ?? runner.after;
const beforeEach = runner.beforeEach;

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'adash.mjs');
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const widget = (id, type, extra = {}) => ({
  id, type, title: id, x: 0, y: 0, w: 420, h: 440, z: 0,
  config: type === 'log' ? { unit: '$', showTotal: true, showChart: true } : type === 'table' ? { columns: ['name', 'status'] } : {},
  data: ['log', 'chart', 'table', 'todo'].includes(type) ? { items: [] } : type === 'stat' ? { value: 0 } : {},
  createdAt: '2026-11-12T00:00:00.000Z', updatedAt: '2026-11-12T00:00:00.000Z',
  ...extra,
});
const WIDGETS = {
  profits: widget('profits', 'log'),
  weekly: widget('weekly', 'chart'),
  tasks: widget('tasks', 'table'),
  balance: widget('balance', 'stat'),
  notes: widget('notes', 'note'),
  card: widget('card', 'custom'),
  live: widget('live', 'custom', { data: { html: '<p>é</p>', js: 'adash.log(1)', state: { n: 1 } } }),
  today: widget('today', 'todo', { x: -300, y: -200, w: 300, h: 360, z: 3, data: { items: [{ id: 'k9x2a1b3', text: 'Buy milk', done: false }] } }),
  photo: widget('photo', 'image', { x: 900, y: 40, w: 320, h: 240, z: 5, data: { src: '/uploads/0123456789abcdef0123456789abcdef.png' } }),
};
const BOARDS = [{ id: 'main', name: 'Main', pos: 0, widgets: 9, createdAt: '2026-11-12T00:00:00.000Z' }];
const SCHEMA = {
  name: 'adash', version: 2, authRequired: false,
  canvas: { units: 'px', infinite: true, zOrder: 'higher-in-front', placementGap: 24, snap: 8 },
  uploads: { maxBytes: 15 * 1024 * 1024, types: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'] },
  widgetTypes: [{ type: 'sticky', nameTr: 'Sticky Note', group: 'Plan', description: 'note', rowBased: false, defaultSize: { w: 220, h: 220 }, minSize: { w: 60, h: 60 }, config: [], data: [] }],
  endpoints: [{ method: 'POST', path: '/api/uploads', description: 'upload', returns: 'UploadResponse' }],
};

let server;
let base;
let requests = [];

before(async () => {
  server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      const isJson = /^application\/json/i.test(req.headers['content-type'] ?? '');
      const body = rawBuf.length && isJson ? JSON.parse(rawBuf.toString('utf8')) : undefined;
      requests.push({ method: req.method, path: req.url, body, raw: rawBuf, headers: req.headers });
      const send = (status, obj) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const m = req.url.match(/^\/api\/widgets\/([^/]+)(?:\/items(?:\/([^/]+))?)?$/);
      if (req.url === '/api/boards' && req.method === 'GET') return send(200, BOARDS);
      if (req.url === '/api/boards' && req.method === 'POST') return send(201, { id: body.id ?? 'school', name: body.name, pos: 1, widgets: 0 });
      if (req.url.startsWith('/api/boards/') && req.method === 'DELETE') return send(200, { ok: true, deletedWidgets: req.url.includes('widgets=delete') ? 2 : 0 });
      if (req.url.startsWith('/api/widgets?board=') && req.method === 'GET') return send(200, Object.values(WIDGETS).filter((w) => (w.board ?? 'main') === req.url.split('=')[1]));
      if (req.url === '/api/widgets' && req.method === 'GET') return send(200, Object.values(WIDGETS));
      if (req.url === '/api/widgets' && req.method === 'POST') {
        const { id, type, title, config, data, ...pos } = body;
        return send(201, widget(id ?? 'gen', type, { title, ...pos, ...(data ? { data } : {}) }));
      }
      if (req.url === '/api/uploads' && req.method === 'POST') {
        return send(201, { url: '/uploads/0123456789abcdef0123456789abcdef.png', bytes: rawBuf.length, type: req.headers['content-type'] });
      }
      if (req.url === '/api/schema') return send(200, SCHEMA);
      if (m) {
        const id = decodeURIComponent(m[1]);
        const w = WIDGETS[id];
        if (!w) return send(404, { error: `widget not found: ${id}` });
        if (req.url.includes('/items')) {
          if (req.method === 'DELETE') return send(200, { ok: true });
          return send(req.method === 'POST' ? 201 : 200, { id: m[2] ?? 'it000001', ...(w.type === 'todo' && req.method === 'POST' ? { done: false } : {}), ...body });
        }
        if (req.method === 'GET') return send(200, w);
        if (req.method === 'DELETE') return send(200, { ok: true });
        if (req.method === 'PATCH') return send(200, { ...w, ...body, data: { ...w.data, ...(body.data ?? {}) } });
      }
      if (req.url === '/api/layout' && req.method === 'PUT') return send(200, { ok: true });
      send(404, { error: 'no route' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((r) => server.close(r)));
beforeEach(() => { requests = []; });

function run(args, { input, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, ADASH_URL: base, ADASH_TOKEN: '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input ?? '');
  });
}

const mutations = () => requests.filter((r) => r.method !== 'GET').map(({ method, path, body }) => ({ method, path, body }));

test('new log with --id (target scenario step 1)', async () => {
  const r = await run(['new', 'log', 'Daily Profits', '--id', 'profits']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations(), [{ method: 'POST', path: '/api/widgets', body: { type: 'log', title: 'Daily Profits', id: 'profits' } }]);
  assert.match(r.stdout, /created: profits/);
});

test('new chart/table/stat map flags into config/data', async () => {
  assert.equal((await run(['new', 'chart', 'Weekly', '--kind', 'bar', '--unit', '€', '--w', '6', '--h', '3'])).code, 0);
  assert.equal((await run(['new', 'table', 'Tasks', '--columns', 'name, status,'])).code, 0);
  assert.equal((await run(['new', 'stat', 'Balance', '--unit', '$'])).code, 0);
  assert.deepEqual(mutations().map((m) => m.body), [
    { type: 'chart', title: 'Weekly', w: 6, h: 3, config: { kind: 'bar', unit: '€' } },
    { type: 'table', title: 'Tasks', config: { columns: ['name', 'status'] } },
    { type: 'stat', title: 'Balance', data: { unit: '$' } },
  ]);
});

test('new rejects unknown type and bad --kind without calling server', async () => {
  const a = await run(['new', 'pie', 'x']);
  const b = await run(['new', 'chart', 'x', '--kind', 'pie']);
  assert.equal(a.code, 2);
  assert.match(a.stderr, /unknown type/);
  assert.equal(b.code, 2);
  assert.equal(requests.length, 0);
});

test('add log with negative amount -150 (target scenario step 2)', async () => {
  const r = await run(['add', 'profits', 'LP', '-150', '--date', 'Nov 12']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(requests.map((q) => `${q.method} ${q.path}`), ['GET /api/widgets/profits', 'POST /api/widgets/profits/items']);
  assert.deepEqual(requests[1].body, { label: 'LP', date: 'Nov 12', amount: -150 });
  assert.equal(typeof requests[1].body.amount, 'number');
});

test('add log positive amount, --date=, note (target scenario step 3)', async () => {
  const r = await run(['add', 'profits', 'BTC 50x', '3500', '--date=Nov 13', '--note', 'leverage']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations()[0].body, { label: 'BTC 50x', date: 'Nov 13', amount: 3500, note: 'leverage' });
});

test('add log without --date sends today as "Nov 12"', async () => {
  const r = await run(['add', 'profits', 'coffee', '-4.5']);
  assert.equal(r.code, 0, r.stderr);
  const d = new Date();
  assert.deepEqual(mutations()[0].body, { label: 'coffee', date: `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`, amount: -4.5 });
});

test('add log without amount omits amount', async () => {
  await run(['add', 'profits', 'label only', '--date', 'Jan 1']);
  assert.deepEqual(mutations()[0].body, { label: 'label only', date: 'Jan 1' });
});

test('add rejects non-numeric amount', async () => {
  const r = await run(['add', 'profits', 'LP', 'abc']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /must be a number/);
  assert.equal(mutations().length, 0);
});

test('add rejects thousands-separated amounts instead of reading them as decimals', async () => {
  for (const amt of ['3.500', '3,500', '-1.234.567', '12,000']) {
    const r = await run(['add', 'profits', 'LP', amt]);
    assert.equal(r.code, 2, `${amt}: ${r.stderr}`);
    assert.match(r.stderr, /thousands/);
  }
  assert.equal(mutations().length, 0);
  for (const [amt, want] of [['3,5', 3.5], ['0.125', 0.125], ['-4.5', -4.5], ['1250', 1250], ['12,25', 12.25]]) {
    requests = [];
    const r = await run(['add', 'profits', 'LP', amt, '--date', 'Jan 1']);
    assert.equal(r.code, 0, `${amt}: ${r.stderr}`);
    assert.equal(mutations()[0].body.amount, want);
  }
});

test('add chart maps label->x, amount->y (negative ok)', async () => {
  const r = await run(['add', 'weekly', 'Mon', '-12.5']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations(), [{ method: 'POST', path: '/api/widgets/weekly/items', body: { x: 'Mon', y: -12.5 } }]);
});

test('add table with repeated --cell and positional shortcut', async () => {
  assert.equal((await run(['add', 'tasks', '--cell', 'name=Deploy', '--cell', 'status=done', '--cell', 'score=5'])).code, 0);
  assert.equal((await run(['add', 'tasks', 'Backup', '007'])).code, 0);
  assert.deepEqual(mutations().map((m) => m.body), [
    { cells: { name: 'Deploy', status: 'done', score: 5 } },
    { cells: { name: 'Backup', status: '007' } },
  ]);
});

test('add on a non-row widget errors without POST', async () => {
  const r = await run(['add', 'balance', 'x', '1']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /cannot take rows/);
  assert.equal(mutations().length, 0);
});

test('set stat with negative --delta', async () => {
  const r = await run(['set', 'balance', '12500', '--delta', '-3.5', '--label', 'total', '--unit', '$']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations(), [{ method: 'PATCH', path: '/api/widgets/balance', body: { data: { value: 12500, label: 'total', delta: -3.5, unit: '$' } } }]);
});

test('set accepts negative value and keeps non-numeric as string', async () => {
  await run(['set', 'balance', '-42']);
  await run(['set', 'balance', '3.350']);
  assert.deepEqual(mutations().map((m) => m.body.data.value), [-42, '3.350']);
});

test('note from args and from stdin "-"', async () => {
  assert.equal((await run(['note', 'notes', 'hello', 'world'])).code, 0);
  assert.equal((await run(['note', 'notes', '-'], { input: '# Heading\nline 2\n' })).code, 0);
  assert.deepEqual(mutations().map((m) => m.body), [{ data: { text: 'hello world' } }, { data: { text: '# Heading\nline 2' } }]);
});

test('html from file and from stdin', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'adash-cli-'));
  const file = join(dir, 'w.html');
  writeFileSync(file, '<b>hi</b>\n');
  assert.equal((await run(['html', 'card', file])).code, 0);
  assert.equal((await run(['html', 'card', '-'], { input: '<i>x</i>' })).code, 0);
  assert.deepEqual(mutations(), [
    { method: 'PATCH', path: '/api/widgets/card', body: { data: { html: '<b>hi</b>\n' } } },
    { method: 'PATCH', path: '/api/widgets/card', body: { data: { html: '<i>x</i>' } } },
  ]);
  const missing = await run(['html', 'card', join(dir, 'missing.html')]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /cannot read file/);
});

test('edit log item: negative amount, clear note', async () => {
  const r = await run(['edit', 'profits', 'abc123', '--amount', '-200', '--note', '', '--label', 'LP v2']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations(), [{ method: 'PATCH', path: '/api/widgets/profits/items/abc123', body: { label: 'LP v2', amount: -200, note: null } }]);
});

test('edit chart and table items', async () => {
  await run(['edit', 'weekly', 'i1', '--label', 'Tue', '--amount', '7']);
  await run(['edit', 'tasks', 'i2', '--cell', 'status=cancelled']);
  assert.deepEqual(mutations().map((m) => [m.path, m.body]), [
    ['/api/widgets/weekly/items/i1', { x: 'Tue', y: 7 }],
    ['/api/widgets/tasks/items/i2', { cells: { status: 'cancelled' } }],
  ]);
});

test('rm widget and rm item', async () => {
  await run(['rm', 'profits', 'abc123']);
  await run(['rm', 'profits']);
  assert.deepEqual(mutations(), [
    { method: 'DELETE', path: '/api/widgets/profits/items/abc123', body: undefined },
    { method: 'DELETE', path: '/api/widgets/profits', body: undefined },
  ]);
});

test('title joins words', async () => {
  await run(['title', 'profits', 'New', 'Title']);
  assert.deepEqual(mutations(), [{ method: 'PATCH', path: '/api/widgets/profits', body: { title: 'New Title' } }]);
});

test('api raw: body arg, stdin, /api prefix', async () => {
  const layout = [{ id: 'profits', x: 0, y: 0, w: 4, h: 4 }];
  assert.equal((await run(['api', 'put', '/api/layout', JSON.stringify(layout)])).code, 0);
  assert.equal((await run(['api', 'PATCH', 'widgets/profits', '-'], { input: '{"title":"T"}' })).code, 0);
  const g = await run(['api', 'GET', '/health']);
  assert.deepEqual(mutations(), [
    { method: 'PUT', path: '/api/layout', body: layout },
    { method: 'PATCH', path: '/api/widgets/profits', body: { title: 'T' } },
  ]);
  assert.equal(requests.at(-1).path, '/api/health');
  assert.equal(g.code, 1); // stub has no /api/health
  const bad = await run(['api', 'POST', '/api/widgets', '{nope']);
  assert.equal(bad.code, 2);
});

test('ls --json prints raw JSON; ls human lists ids', async () => {
  const j = await run(['ls', '--json']);
  assert.equal(j.code, 0, j.stderr);
  assert.deepEqual(JSON.parse(j.stdout), Object.values(WIDGETS));
  const h = await run(['ls']);
  assert.match(h.stdout, /log\s+profits/);
});

test('js sets data.js on an existing custom widget only (file and stdin), creating nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'adash-cli-'));
  const file = join(dir, 'card.js');
  writeFileSync(file, 'adash.log("hi")\n');
  const a = await run(['js', 'card', file]);
  assert.equal(a.code, 0, a.stderr);
  assert.match(a.stdout, /updated: card .*JS; html and state kept/);
  assert.equal((await run(['js', 'card', '-'], { input: 'x()' })).code, 0);
  assert.deepEqual(mutations(), [
    { method: 'PATCH', path: '/api/widgets/card', body: { data: { js: 'adash.log("hi")\n' } } },
    { method: 'PATCH', path: '/api/widgets/card', body: { data: { js: 'x()' } } },
  ]);
  requests = [];
  const wrongType = await run(['js', 'profits', file]);
  assert.equal(wrongType.code, 2);
  assert.match(wrongType.stderr, /js only works on custom/);
  const missing = await run(['js', 'missing', file]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /HTTP 404/);
  const noFile = await run(['js', 'card', join(dir, 'missing.js')]);
  assert.equal(noFile.code, 1);
  assert.match(noFile.stderr, /cannot read file/);
  assert.equal((await run(['js', 'card'])).code, 2);
  assert.deepEqual(mutations(), []);
});

test('new custom with --js/--html files; --js only for custom', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'adash-cli-'));
  writeFileSync(join(dir, 'k.js'), 'adash.log(1)');
  writeFileSync(join(dir, 'k.html'), '<div id="app"></div>');
  const r = await run(['new', 'custom', 'Live Card', '--id', 'live2', '--js', join(dir, 'k.js'), '--html', join(dir, 'k.html')]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal((await run(['new', 'custom', 'Only', '--js', '-'], { input: 'x()' })).code, 0);
  assert.deepEqual(mutations().map((m) => m.body), [
    { type: 'custom', title: 'Live Card', id: 'live2', data: { html: '<div id="app"></div>', js: 'adash.log(1)' } },
    { type: 'custom', title: 'Only', data: { js: 'x()' } },
  ]);
  requests = [];
  const bad = await run(['new', 'note', 'N', '--js', join(dir, 'k.js')]);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--js only for custom/);
  const both = await run(['new', 'custom', 'N', '--js', '-', '--html', '-']);
  assert.equal(both.code, 2);
  assert.equal(requests.length, 0);
});

test('get on a custom widget prints html/js/state sizes; --json prints everything', async () => {
  const r = await run(['get', 'live']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /9 B HTML · 12 B JS · 7 B state/);
  assert.match(r.stdout, /live JS card/);
  const j = await run(['get', 'live', '--json']);
  assert.deepEqual(JSON.parse(j.stdout).data, { html: '<p>é</p>', js: 'adash.log(1)', state: { n: 1 } });
  const ls = await run(['ls']);
  assert.match(ls.stdout, /custom\s+live\s+.*9 B HTML · 12 B JS · 7 B state/);
});

test('get and schema', async () => {
  const g = await run(['get', 'profits']);
  assert.equal(g.code, 0, g.stderr);
  assert.match(g.stdout, /profits · Log \(log\)/);
  const s = await run(['schema', '--json']);
  assert.equal(JSON.parse(s.stdout).name, 'adash');
  assert.deepEqual(requests.map((q) => q.path), ['/api/widgets/profits', '/api/schema']);
});

test('ADASH_TOKEN sends Bearer header; absent when unset', async () => {
  await run(['boards'], { env: { ADASH_TOKEN: 's3cret' } });
  await run(['boards']);
  assert.equal(requests[0].headers.authorization, 'Bearer s3cret');
  assert.equal(requests[1].headers.authorization, undefined);
});

test('HTTP error -> exit 1 with server error message; --json error on stderr', async () => {
  const r = await run(['get', 'missing']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /HTTP 404.*widget not found: missing/);
  const j = await run(['get', 'missing', '--json']);
  assert.equal(j.code, 1);
  assert.deepEqual(JSON.parse(j.stderr), { error: 'HTTP 404 GET /api/widgets/missing: widget not found: missing', status: 404 });
  assert.equal(j.stdout, '');
});

test('server unreachable -> clear error, non-zero exit', async () => {
  const tmp = createServer();
  await new Promise((r) => tmp.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${tmp.address().port}`;
  await new Promise((r) => tmp.close(r));
  const r = await run(['ls'], { env: { ADASH_URL: url + '/' } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`server unreachable at ${url.replace(/[.]/g, '\\.')}`));
});

test('usage errors: unknown command, unknown flag, flag not allowed, missing value', async () => {
  for (const args of [['frobnicate'], ['ls', '--bogus', 'x'], ['ls', '-x'], ['rm', 'profits', '--date', 'x'], ['add', 'profits', 'LP', '--date']]) {
    const r = await run(args);
    assert.equal(r.code, 2, `${args.join(' ')} -> ${r.code} ${r.stderr}`);
    assert.ok(r.stderr.length > 0);
  }
  assert.equal(requests.length, 0);
});

test('--help and help print examples, exit 0; no args exits 2', async () => {
  for (const args of [['--help'], ['help'], ['add', '-h']]) {
    const r = await run(args);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /adash add profits "LP" -150 --date "Nov 12"/);
  }
  assert.equal((await run([])).code, 2);
});

test('"--" makes following tokens positional', async () => {
  await run(['add', 'profits', '--', '--weird label', '5', '--date', 'x'].slice(0, 5));
  assert.equal(mutations()[0].body.label, '--weird label');
});

// --------------------------------------------------------------------------
// v2: canvas (pixel positions, z) and the new widget types

const tmp = mkdtempSync(join(tmpdir(), 'adash-v2-'));
const allBytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i)); // every byte value: catches any utf8/text mangling
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), allBytes, allBytes]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), allBytes]);
const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), allBytes]);
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'latin1'), allBytes]);
const AVIF = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypmif1\0\0\0\0mif1avifmiaf', 'latin1'), allBytes]);
const file = (name, buf) => {
  const p = join(tmp, name);
  writeFileSync(p, buf);
  return p;
};

test('new accepts every v2 type with pixel flags; negative values as flag values and --x=-n', async () => {
  const r = await run(['new', 'note', 'Plan', '--x', '-200', '--y=-40', '--w', '320', '--h', '220', '--z', '-3', '--id', 'plan']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /created: plan \(note\) "Plan" · 320×220 @ -200,-40 · z -3/);
  for (const t of ['image', 'embed', 'web', 'link', 'todo', 'sticky', 'frame']) {
    const x = await run(['new', t, `T ${t}`]);
    assert.equal(x.code, 0, `${t}: ${x.stderr}`);
  }
  assert.deepEqual(mutations().map((m) => m.body), [
    { type: 'note', title: 'Plan', id: 'plan', x: -200, y: -40, z: -3, w: 320, h: 220 },
    ...['image', 'embed', 'web', 'link', 'todo', 'sticky', 'frame'].map((t) => ({ type: t, title: `T ${t}` })),
  ]);
});

test('new maps v2 data flags (--url, --src, --caption, --fit, --text, --color)', async () => {
  const cases = [
    [['new', 'embed', 'Music', '--url', 'https://youtu.be/dQw4w9WgXcQ'], { type: 'embed', title: 'Music', data: { url: 'https://youtu.be/dQw4w9WgXcQ' } }],
    [['new', 'image', 'Cat', '--src', 'https://e.com/k.jpg', '--caption', 'Mochi', '--fit', 'contain'], { type: 'image', title: 'Cat', data: { src: 'https://e.com/k.jpg', caption: 'Mochi', fit: 'contain' } }],
    [['new', 'image', 'Local', '--src', '/uploads/0123456789abcdef0123456789abcdef.png'], { type: 'image', title: 'Local', data: { src: '/uploads/0123456789abcdef0123456789abcdef.png' } }],
    [['new', 'sticky', 'S', '--text', 'hello', '--color', 'pink'], { type: 'sticky', title: 'S', data: { text: 'hello', color: 'pink' } }],
    [['new', 'frame', 'Crypto', '--color', 'blue', '--w', '1400', '--h', '700'], { type: 'frame', title: 'Crypto', w: 1400, h: 700, data: { color: 'blue' } }],
  ];
  for (const [args] of cases) assert.equal((await run(args)).code, 0, args.join(' '));
  assert.deepEqual(mutations().map((m) => m.body), cases.map((c) => c[1]));
});

test('new rejects bad v2 flags without calling the server', async () => {
  for (const args of [
    ['new', 'note', 'x', '--x', '1.5'],
    ['new', 'note', 'x', '--w', '0'],
    ['new', 'note', 'x', '--w', '-10'],
    ['new', 'note', 'x', '--y', 'abc'],
    ['new', 'sticky', 'x', '--color', 'orange'],
    ['new', 'note', 'x', '--color', 'pink'],
    ['new', 'embed', 'x', '--url', 'javascript:alert(1)'],
    ['new', 'image', 'x', '--src', 'data:image/png;base64,AAAA'],
    ['new', 'image', 'x', '--src', '/uploads/../etc/passwd'],
    ['new', 'image', 'x', '--fit', 'fill'],
  ]) {
    const r = await run(args);
    assert.equal(r.code, 2, `${args.join(' ')} -> ${r.code} ${r.stderr}`);
  }
  assert.equal(requests.length, 0);
});

test('img <file> uploads the exact file bytes with the sniffed Content-Type, then creates the image widget', async () => {
  const p = file('cat.png', PNG);
  const r = await run(['img', p, '--caption', 'Mochi', '--x', '-500', '--y', '-200', '--w', '640', '--h', '480', '--z', '9']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(requests.map((q) => `${q.method} ${q.path}`), ['POST /api/uploads', 'POST /api/widgets']);
  const up = requests[0];
  assert.equal(up.headers['content-type'], 'image/png');
  assert.ok(up.raw.equals(PNG), 'upload body must be the exact file bytes');
  assert.equal(Number(up.headers['content-length']), PNG.length);
  assert.deepEqual(requests[1].body, {
    type: 'image', title: 'cat', x: -500, y: -200, z: 9, w: 640, h: 480,
    data: { caption: 'Mochi', src: '/uploads/0123456789abcdef0123456789abcdef.png' },
  });
  assert.match(r.stdout, /uploaded \/uploads\/0123456789abcdef0123456789abcdef\.png/);
});

test('img picks Content-Type from magic bytes for jpeg/gif/webp/avif (even with a wrong extension)', async () => {
  const cases = [['a.jpg', JPEG, 'image/jpeg'], ['b.gif', GIF, 'image/gif'], ['c.webp', WEBP, 'image/webp'], ['d.avif', AVIF, 'image/avif'], ['wrong.png', JPEG, 'image/jpeg']];
  for (const [name, buf] of cases) assert.equal((await run(['img', file(name, buf), '--title', name])).code, 0, name);
  const ups = requests.filter((q) => q.path === '/api/uploads');
  assert.deepEqual(ups.map((q) => q.headers['content-type']), cases.map((c) => c[2]));
  ups.forEach((q, i) => assert.ok(q.raw.equals(cases[i][1]), `${cases[i][0]} bytes`));
  assert.deepEqual(requests.filter((q) => q.path === '/api/widgets').map((q) => q.body.title), cases.map((c) => c[0]));
});

test('img - reads the image bytes from stdin', async () => {
  const r = await run(['img', '-', '--json'], { input: GIF });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(requests[0].headers['content-type'], 'image/gif');
  assert.ok(requests[0].raw.equals(GIF));
  const out = JSON.parse(r.stdout);
  assert.equal(out.type, 'image');
  assert.deepEqual(out.upload, { url: '/uploads/0123456789abcdef0123456789abcdef.png', bytes: GIF.length, type: 'image/gif' });
  assert.equal(requests[1].body.title, 'Photo');
});

test('img <url> creates an image widget with that src and uploads nothing', async () => {
  const r = await run(['img', 'https://example.com/photos/landscape.jpg', '--fit', 'contain']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations(), [{ method: 'POST', path: '/api/widgets', body: { type: 'image', title: 'landscape', data: { fit: 'contain', src: 'https://example.com/photos/landscape.jpg' } } }]);
});

test('img rejects svg/html, corrupt files, other schemes, missing files and bad flags before uploading', async () => {
  const cases = [
    [file('x.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 2, /svg\/html/],
    [file('x.html', '﻿  <!doctype html><p>hi'), 2, /svg\/html/],
    [file('broken.png', 'not really a png'), 2, /content is not a valid PNG/],
    [file('x.txt', 'hello'), 2, /unsupported/],
    [file('empty.png', ''), 2, /empty file/],
    ['javascript:alert(1)', 2, /http\(s\)/],
    ['data:image/png;base64,AAAA', 2, /http\(s\)/],
    [join(tmp, 'missing.png'), 1, /cannot read file/],
    [tmp, 1, /cannot read file/],
  ];
  for (const [arg, code, re] of cases) {
    const r = await run(['img', arg]);
    assert.equal(r.code, code, `${arg}: ${r.stderr}`);
    assert.match(r.stderr, re, arg);
  }
  const bad = await run(['img', file('ok.png', PNG), '--x', 'left']);
  assert.equal(bad.code, 2);
  assert.equal(requests.length, 0);
});

test('embed / web / link send {url} with title and pixel position', async () => {
  assert.equal((await run(['embed', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '--title', 'Music', '--x', '-480', '--y', '0'])).code, 0);
  assert.equal((await run(['embed', 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'])).code, 0);
  assert.equal((await run(['web', 'https://news.ycombinator.com/', '--w', '720', '--h', '900'])).code, 0);
  assert.equal((await run(['link', 'https://github.com/anthropics', '--title', 'GitHub', '--id', 'gh'])).code, 0);
  assert.deepEqual(mutations(), [
    { method: 'POST', path: '/api/widgets', body: { type: 'embed', title: 'Music', x: -480, y: 0, data: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } } },
    { method: 'POST', path: '/api/widgets', body: { type: 'embed', title: 'Spotify', data: { url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M' } } },
    { method: 'POST', path: '/api/widgets', body: { type: 'web', title: 'news.ycombinator.com', w: 720, h: 900, data: { url: 'https://news.ycombinator.com/' } } },
    { method: 'POST', path: '/api/widgets', body: { type: 'link', title: 'GitHub', id: 'gh', data: { url: 'https://github.com/anthropics' } } },
  ]);
});

test('embed / web / link reject non-http(s) URLs', async () => {
  for (const args of [['embed', 'javascript:alert(1)'], ['web', 'file:///etc/passwd'], ['link', 'example.com'], ['link', 'https://a.com', 'extra']]) {
    const r = await run(args);
    assert.equal(r.code, 2, args.join(' '));
  }
  assert.equal(requests.length, 0);
});

test('sticky: text from args or stdin, --color, negative positional text, title derived from text', async () => {
  assert.equal((await run(['sticky', 'Friday:', 'tax', 'deadline', '--color', 'pink', '--x', '-260', '--y', '-10'])).code, 0);
  assert.equal((await run(['sticky', '-'], { input: 'first line\nsecond\n' })).code, 0);
  assert.equal((await run(['sticky', '-150'])).code, 0);
  assert.equal((await run(['sticky', 'x', '--title', 'Reminder'])).code, 0);
  assert.deepEqual(mutations().map((m) => m.body), [
    { type: 'sticky', title: 'Friday: tax deadline', x: -260, y: -10, data: { text: 'Friday: tax deadline', color: 'pink' } },
    { type: 'sticky', title: 'first line', data: { text: 'first line\nsecond' } },
    { type: 'sticky', title: '-150', data: { text: '-150' } },
    { type: 'sticky', title: 'Reminder', data: { text: 'x' } },
  ]);
  const bad = await run(['sticky', 'x', '--color', 'red']);
  assert.equal(bad.code, 2);
});

test('text that starts with "-" but is not a flag stays positional; flags before "--" still work', async () => {
  assert.equal((await run(['sticky', '- buy milk'])).code, 0);
  assert.equal((await run(['sticky', '-not a number', '--color', 'blue'])).code, 0);
  const j = await run(['sticky', '--json', '--', '--weird']);
  assert.equal(j.code, 0, j.stderr);
  assert.equal(JSON.parse(j.stdout).type, 'sticky');
  assert.deepEqual(mutations().map((m) => m.body.data), [{ text: '- buy milk' }, { text: '-not a number', color: 'blue' }, { text: '--weird' }]);
  assert.equal((await run(['sticky', '-x'])).code, 2); // a real-looking unknown flag is still an error
});

test('img sizes the widget to the photo aspect ratio (PNG / JPEG / GIF / WebP headers) unless --w/--h are given', async () => {
  const png = (w, h) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8);
    b.write('IHDR', 12, 'latin1');
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };
  // JPEG: SOI, an APP0 segment, then SOF0 with height 700 / width 1000.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xbc, 0x03, 0xe8, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  const gif = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([0x64, 0x00, 0x64, 0x00]), Buffer.alloc(8)]);
  const webpL = Buffer.alloc(30);
  webpL.write('RIFF', 0, 'latin1');
  webpL.write('WEBPVP8L', 8, 'latin1');
  webpL[20] = 0x2f;
  webpL.writeUInt32LE((800 - 1) | ((400 - 1) << 14), 21);
  const cases = [
    [png(700, 1000), { w: 280, h: 400 }],
    [png(1000, 1000), { w: 320, h: 320 }],
    [jpeg, { w: 320, h: 224 }],
    [gif, { w: 320, h: 320 }],
    [webpL, { w: 320, h: 160 }],
  ];
  for (const [buf, want] of cases) {
    requests = [];
    const r = await run(['img', file('dims.bin', buf), '--title', 't']);
    assert.equal(r.code, 0, r.stderr);
    const body = requests.find((q) => q.path === '/api/widgets').body;
    assert.deepEqual({ w: body.w, h: body.h }, want);
  }
  requests = [];
  assert.equal((await run(['img', file('dims2.png', png(700, 1000)), '--w', '500'])).code, 0);
  const body = requests.find((q) => q.path === '/api/widgets').body;
  assert.equal(body.w, 500);
  assert.equal(body.h, undefined);
});

test('frame: title + color + geometry', async () => {
  const r = await run(['frame', 'Crypto', 'Desk', '--color', 'blue', '--x', '-40', '--y', '-80', '--w', '1400', '--h', '700', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(mutations(), [{ method: 'POST', path: '/api/widgets', body: { type: 'frame', title: 'Crypto Desk', x: -40, y: -80, w: 1400, h: 700, data: { color: 'blue' } } }]);
  assert.equal(JSON.parse(r.stdout).type, 'frame');
});

test('todo adds a row (after checking the widget type); add on a todo widget does the same', async () => {
  const r = await run(['todo', 'today', 'Buy', 'milk']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /added: today\/it000001  \[ \] Buy milk/);
  assert.equal((await run(['add', 'today', 'Pay bill'])).code, 0);
  assert.deepEqual(requests.map((q) => `${q.method} ${q.path}`), ['GET /api/widgets/today', 'POST /api/widgets/today/items', 'GET /api/widgets/today', 'POST /api/widgets/today/items']);
  assert.deepEqual(mutations().map((m) => m.body), [{ text: 'Buy milk' }, { text: 'Pay bill' }]);
});

test('todo on a non-todo widget errors without POST', async () => {
  const r = await run(['todo', 'profits', 'x']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /only works on todo/);
  assert.equal(mutations().length, 0);
});

test('done / undone PATCH the item with done:true / done:false', async () => {
  const d = await run(['done', 'today', 'k9x2a1b3']);
  assert.equal(d.code, 0, d.stderr);
  assert.match(d.stdout, /done: today\/k9x2a1b3  \[x\]/);
  const u = await run(['undone', 'today', 'k9x2a1b3', '--json']);
  assert.equal(u.code, 0, u.stderr);
  assert.deepEqual(JSON.parse(u.stdout), { id: 'k9x2a1b3', done: false });
  assert.deepEqual(mutations(), [
    { method: 'PATCH', path: '/api/widgets/today/items/k9x2a1b3', body: { done: true } },
    { method: 'PATCH', path: '/api/widgets/today/items/k9x2a1b3', body: { done: false } },
  ]);
  assert.equal((await run(['done', 'today'])).code, 2);
  assert.equal((await run(['done', 'profits', 'x'])).code, 2);
});

test('edit --text on a todo row; --text rejected on other types', async () => {
  assert.equal((await run(['edit', 'today', 'k9x2a1b3', '--text', 'Buy milk (2 L)'])).code, 0);
  assert.equal((await run(['edit', 'profits', 'a', '--text', 'x'])).code, 2);
  assert.deepEqual(mutations(), [{ method: 'PATCH', path: '/api/widgets/today/items/k9x2a1b3', body: { text: 'Buy milk (2 L)' } }]);
});

test('move PATCHes only the given geometry fields (negative ok)', async () => {
  const r = await run(['move', 'profits', '--x', '480', '--y', '-200']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /moved: profits · 420×440 @ 480,-200 · z 0/);
  assert.equal((await run(['move', 'photo', '--w', '640', '--h=480', '--z', '-1'])).code, 0);
  assert.deepEqual(mutations(), [
    { method: 'PATCH', path: '/api/widgets/profits', body: { x: 480, y: -200 } },
    { method: 'PATCH', path: '/api/widgets/photo', body: { z: -1, w: 640, h: 480 } },
  ]);
});

test('move without flags, with a positional number, or a bad value is a usage error', async () => {
  for (const args of [['move', 'profits'], ['move', 'profits', '-200'], ['move', 'profits', '--x', '1e3'], ['move', 'profits', '--h', '0'], ['move', 'profits', '--date', 'x']]) {
    const r = await run(args);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.stderr}`);
  }
  assert.equal(requests.length, 0);
});

test('ls shows type, id, title, x,y, w×h, z and suggests free space right of / below the bounding box', async () => {
  const r = await run(['ls']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^TYPE\s+ID\s+TITLE\s+X,Y\s+W×H\s+Z\s+CONTENT/);
  assert.match(r.stdout, /todo\s+today\s+today\s+-300,-200\s+300×360\s+3\s+0\/1 done/);
  assert.match(r.stdout, /image\s+photo\s+photo\s+900,40\s+320×240\s+5\s+\/uploads\//);
  // bbox: x -300..1220 (photo 900+320), y -200..440 (log 0+440)
  assert.match(r.stdout, /canvas: x -300…1220, y -200…440 \(9 widgets\)/);
  assert.match(r.stdout, /free space: right --x 1244 --y -200 · below --x -300 --y 464/);
});

test('get renders todo rows and image details; schema v2 shows canvas + uploads', async () => {
  const t = await run(['get', 'today']);
  assert.match(t.stdout, /today · To-Do \(todo\) · "today" · 300×360 @ -300,-200 · z 3/);
  assert.match(t.stdout, /k9x2a1b3\s+\[ \]\s+Buy milk/);
  const i = await run(['get', 'photo']);
  assert.match(i.stdout, /src: \/uploads\/0123456789abcdef0123456789abcdef\.png/);
  const s = await run(['schema']);
  assert.equal(s.code, 0, s.stderr);
  assert.match(s.stdout, /adash v2 · canvas: px/);
  assert.match(s.stdout, /uploads: max 15\.0 MB/);
  assert.match(s.stdout, /sticky · Sticky Note · Plan 220×220px \(min 60×60\)/);
  assert.match(s.stdout, /POST\s+\/api\/uploads/);
});

test('per-command --help prints that command with examples; ADASH_TOKEN reaches uploads too', async () => {
  for (const [cmd, re] of [['img', /adash img ~\/Desktop\/cat\.jpg/], ['move', /--y -200/], ['todo', /adash todo today/], ['sticky', /--color/]]) {
    const r = await run([cmd, '--help']);
    assert.equal(r.code, 0);
    assert.match(r.stdout, re, cmd);
  }
  const all = await run(['--help']);
  for (const c of ['img', 'embed', 'web', 'link', 'sticky', 'frame', 'todo', 'done', 'undone', 'move']) assert.match(all.stdout, new RegExp(`\\n  ${c} `), c);
  assert.equal(requests.length, 0);
  await run(['img', file('t.png', PNG)], { env: { ADASH_TOKEN: 's3cret' } });
  assert.deepEqual(requests.map((q) => q.headers.authorization), ['Bearer s3cret', 'Bearer s3cret']);
});

test('boards lists; board new/rm call the boards API; --force deletes widgets too', async () => {
  const l = await run(['boards']);
  assert.equal(l.code, 0, l.stderr);
  assert.match(l.stdout, /main\s+Main\s+9/);
  const n = await run(['board', 'new', 'School', 'Work', '--id', 'school']);
  assert.equal(n.code, 0, n.stderr);
  assert.match(n.stdout, /board created: school/);
  await run(['board', 'rm', 'school']);
  await run(['board', 'rm', 'school', '--force']);
  assert.deepEqual(mutations(), [
    { method: 'POST', path: '/api/boards', body: { name: 'School Work', id: 'school' } },
    { method: 'DELETE', path: '/api/boards/school', body: undefined },
    { method: 'DELETE', path: '/api/boards/school?widgets=delete', body: undefined },
  ]);
  assert.equal((await run(['board', 'nope'])).code, 2);
});

test('--board / ADASH_BOARD pick the target board of new widgets; move --board moves; ls --board filters', async () => {
  await run(['sticky', 'Buy milk', '--board', 'school']);
  await run(['new', 'note', 'N'], { env: { ADASH_BOARD: 'family' } });
  await run(['sticky', 'x', '--board', 'school'], { env: { ADASH_BOARD: 'family' } });
  await run(['move', 'profits', '--board', 'school']);
  const m = mutations();
  assert.equal(m[0].body.board, 'school');
  assert.equal(m[1].body.board, 'family');
  assert.equal(m[2].body.board, 'school');
  assert.deepEqual(m[3], { method: 'PATCH', path: '/api/widgets/profits', body: { board: 'school' } });
  requests = [];
  const r = await run(['ls', '--board', 'main']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(requests.map((q) => q.path), ['/api/widgets?board=main']);
});
