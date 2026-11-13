import { describe, expect, it, vi } from 'vitest';
import type { Widget } from '../../../../shared/types';
import { buildSrcdoc, escapeInlineScript } from './bootstrap';
import { createBridge, pushLine, type BridgeApi, type BridgeOptions, type ConsoleLine, type CardError, type PostTarget } from './bridge';
import { parseRequest } from './protocol';
import { createRateLimiter, type RateLimiter } from './rateLimit';

const widget = (id: string, extra: Partial<Widget> = {}): Widget =>
  ({ id, type: 'stat', title: id, x: 0, y: 0, w: 300, h: 200, z: 0, config: {}, data: { value: 0 }, createdAt: '', updatedAt: '', ...extra }) as Widget;

/** Fake iframe window + fake API + manual clock/timers. */
function setup(over: Partial<BridgeApi> = {}, opts: Partial<BridgeOptions> & { clock?: { t: number } } = {}) {
  const sent: any[] = [];
  const frame: PostTarget = { postMessage: (m) => sent.push(m) };
  const clock = opts.clock ?? { t: 1000 };
  const nowFn = () => clock.t;
  const timers: { fn: () => void; at: number }[] = [];
  const api: BridgeApi = {
    list: vi.fn(async () => [widget('a'), widget('b')]),
    get: vi.fn(async (id: string) => widget(id)),
    create: vi.fn(async (b: any) => widget(b.id ?? 'yeni', { type: b.type, title: b.title })),
    patch: vi.fn(async (id: string, b: any) => widget(id, { data: { value: 0, ...b.data } })),
    remove: vi.fn(async () => ({ ok: true })),
    addItem: vi.fn(async (_id: string, item: any) => ({ id: 'it1', ...item })),
    patchItem: vi.fn(async (_id: string, itemId: string, p: any) => ({ id: itemId, ...p })),
    deleteItem: vi.fn(async () => ({ ok: true })),
    ...over,
  };
  const logs: ConsoleLine[] = [];
  const errors: CardError[] = [];
  const bridge = createBridge({
    widgetId: 'kart',
    target: () => frame,
    api,
    onLog: (l) => logs.push(l),
    onError: (e) => errors.push(e),
    now: nowFn,
    pageLimiter: createRateLimiter(60, 10_000, nowFn),
    ...opts,
    setTimer: (fn, ms) => {
      const h = { fn, at: clock.t + ms };
      timers.push(h);
      return h;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as never);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  let id = 0;
  const reqWith = async (extra: Record<string, unknown>, op: string, ...args: unknown[]) => {
    const reqId = ++id;
    const handled = bridge.handle({ source: frame, data: { __adash: 1, kind: 'req', id: reqId, op, args, ...extra } });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    return { handled, res: sent.find((m) => m.kind === 'res' && m.id === reqId) };
  };
  const req = (op: string, ...args: unknown[]) => reqWith({}, op, ...args);
  const advance = async (ms: number) => {
    clock.t += ms;
    for (const h of timers.filter((x) => x.at <= clock.t)) {
      timers.splice(timers.indexOf(h), 1);
      h.fn();
    }
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  };
  const events = () => sent.filter((m) => m.kind === 'event');
  return { bridge, frame, api, sent, logs, errors, req, reqWith, advance, events, setNow: (v: number) => (clock.t = v), now: nowFn };
}

describe('protocol: request validation', () => {
  it('accepts every documented op with a valid shape', () => {
    const ok = (op: string, ...args: unknown[]) => expect(parseRequest(op, args)).toMatchObject({ ok: true });
    ok('list');
    ok('get', 'karlar');
    ok('create', { type: 'stat', title: 'T', x: -10, y: 5, data: { value: 1 } });
    ok('update', 'toplam', { data: { value: 3 } });
    ok('remove', 'x-1');
    ok('addItem', 'karlar', { label: 'LP', amount: -150 });
    ok('updateItem', 'karlar', 'a1B2_c-3', { amount: 1 });
    ok('removeItem', 'karlar', 'a1b2c3d4');
    ok('state.get');
    ok('state.set', { a: 1 });
    ok('state.merge', { a: null });
  });

  it('rejects malformed requests with a clear message', () => {
    const bad = (op: string, args: unknown, re: RegExp) => {
      const r = parseRequest(op, args);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(re);
    };
    bad('eval', [], /unknown operation/);
    bad('__proto__', [], /unknown operation/);
    bad('list', 'nope', /args must be an array/);
    bad('get', [], /widget id/);
    bad('get', ['../etc'], /widget id/);
    bad('get', ['Karlar'], /widget id/);
    bad('get', ['a', 'b'], /takes 1 argument/);
    bad('create', [{ title: 'x' }], /create.type/);
    bad('create', [{ type: 'bogus', title: 'x' }], /create.type/);
    bad('create', [{ type: 'stat' }], /title/);
    bad('create', [{ type: 'stat', title: 'x', evil: 1 }], /unknown field "evil"/);
    bad('create', [{ type: 'stat', title: 'x', x: '10' }], /create.x must be a finite number/);
    bad('update', ['a', {}], /nothing to change/);
    bad('update', ['a', { type: 'note' }], /unknown field "type"/);
    bad('update', ['a', { data: [1] }], /update.data must be a plain object/);
    bad('update', ['a', null], /plain object/);
    bad('addItem', ['a', 'row'], /plain object/);
    bad('updateItem', ['a', 'bad id!', {}], /itemId/);
    bad('state.set', [[1, 2]], /plain object/);
    bad('state.set', [new Date()], /plain object/);
  });
});

describe('bridge: source check', () => {
  it('ignores messages from any window but the card iframe', async () => {
    const s = setup();
    const other = { postMessage: () => {} };
    const msg = { __adash: 1, kind: 'req', id: 1, op: 'list', args: [] };
    expect(s.bridge.handle({ source: other, data: msg })).toBe(false);
    expect(s.bridge.handle({ source: null, data: msg })).toBe(false);
    expect(s.bridge.handle({ source: s.frame, data: { ...msg, __adash: 2 } })).toBe(false);
    expect(s.bridge.handle({ source: s.frame, data: 'string' })).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.api.list).not.toHaveBeenCalled();
    expect(s.sent).toHaveLength(0);
    expect((await s.req('list')).res).toMatchObject({ __adash: 1, kind: 'res', ok: true });
    expect(s.api.list).toHaveBeenCalledTimes(1);
  });

  it('answers invalid requests with an error and never calls the API', async () => {
    const s = setup();
    const { res } = await s.req('update', 'a', { type: 'note' });
    expect(res).toMatchObject({ ok: false });
    expect(res.error).toMatch(/^adash\.update: update: unknown field "type"/);
    expect(s.api.patch).not.toHaveBeenCalled();
  });

  it('drops a req without a numeric id silently', () => {
    const s = setup();
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'req', id: 'x', op: 'list', args: [] } });
    expect(s.sent).toHaveLength(0);
  });

  it('performs requests through the API and projects widgets', async () => {
    const s = setup();
    const { res } = await s.req('get', 'toplam');
    expect(res.value).toEqual({ id: 'toplam', type: 'stat', title: 'toplam', x: 0, y: 0, w: 300, h: 200, z: 0, config: {}, data: { value: 0 } });
    expect(res.value.createdAt).toBeUndefined();
    await s.req('update', 'toplam', { data: { value: 5 } });
    expect(s.api.patch).toHaveBeenCalledWith('toplam', { data: { value: 5 } });
    expect((await s.req('remove', 'b')).res).toMatchObject({ ok: true, value: true });
    const failing = setup({ get: vi.fn(async () => Promise.reject(new Error('widget not found: nope'))) });
    expect((await failing.req('get', 'nope')).res).toMatchObject({ ok: false, error: 'adash.get: widget not found: nope' });
  });

  it('forwards log and error lines, clipped and sanitized', () => {
    const s = setup();
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'log', level: 'warn', text: 'dikkat' } });
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'log', level: 'evil', text: 'x'.repeat(5000) } });
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'error', message: 'TypeError: boom', line: 3 } });
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'error', message: 'x', line: -4 } });
    expect(s.logs[0]).toMatchObject({ level: 'warn', text: 'dikkat' });
    expect(s.logs[1].level).toBe('log');
    expect(s.logs[1].text.length).toBe(2000);
    expect(s.errors[0]).toMatchObject({ message: 'TypeError: boom', line: 3 });
    expect(s.errors[1].line).toBeUndefined();
  });
});

describe('bridge: rate limiter', () => {
  it('sliding window: limit per window, rejected takes do not consume', () => {
    let t = 0;
    const l = createRateLimiter(3, 1000, () => t);
    expect([l.take(), l.take(), l.take(), l.take()]).toEqual([true, true, true, false]);
    t = 999;
    expect(l.take()).toBe(false);
    t = 1000;
    expect(l.take()).toBe(true);
    expect(l.remaining()).toBe(2); // the three takes at t=0 left the window
  });

  it('rejects the 31st write in 10 s; reads and state.set calls do not count', async () => {
    const s = setup();
    for (let i = 0; i < 30; i++) expect((await s.req('update', 'toplam', { data: { value: i } })).res.ok).toBe(true);
    expect((await s.req('list')).res.ok).toBe(true);
    expect((await s.req('state.set', { n: 1 })).res.ok).toBe(true);
    const r31 = await s.req('addItem', 'karlar', { label: 'x' });
    expect(r31.res.ok).toBe(false);
    expect(r31.res.error).toMatch(/rate limit.*max 30 writes per 10s/);
    expect(s.api.addItem).not.toHaveBeenCalled();
    await s.advance(10_001);
    expect((await s.req('addItem', 'karlar', { label: 'x' })).res.ok).toBe(true);
  });
});

describe('bridge: page-wide limit', () => {
  it('cards on one page share one budget, so a card spawning cards cannot multiply its writes', async () => {
    const clock = { t: 1000 };
    const page: RateLimiter = createRateLimiter(60, 10_000, () => clock.t);
    const a = setup({}, { clock, pageLimiter: page });
    const b = setup({}, { clock, pageLimiter: page });
    for (let i = 0; i < 30; i++) expect((await a.req('update', 'x', { title: 't' + i })).res.ok).toBe(true);
    for (let i = 0; i < 30; i++) expect((await b.req('update', 'x', { title: 't' + i })).res.ok).toBe(true);
    const c = setup({}, { clock, pageLimiter: page });
    const r = await c.req('update', 'x', { title: 'over' });
    expect(r.res.ok).toBe(false);
    expect(r.res.error).toMatch(/max 60 writes per 10s for all live cards/);
    expect(c.api.patch).not.toHaveBeenCalled();
    // A per-card refusal does not use up the page budget.
    expect((await a.req('update', 'x', { title: 'x' })).res.error).toMatch(/per card/);
  });

  it('the default page limiter is one module-wide instance', async () => {
    const { sharedPageLimiter } = await import('./rateLimit');
    expect(sharedPageLimiter(60, 10_000)).toBe(sharedPageLimiter(60, 10_000));
  });
});

describe('bridge: state', () => {
  it('debounces writes into one PATCH of data.state only', async () => {
    const s = setup();
    await s.req('state.set', { a: 1 });
    await s.req('state.merge', { b: 2 });
    const merged = await s.req('state.merge', { a: null, c: 'x' });
    expect(merged.res.value).toEqual({ b: 2, c: 'x' });
    expect((await s.req('state.get')).res.value).toEqual({ b: 2, c: 'x' });
    expect(s.api.patch).not.toHaveBeenCalled();
    await s.advance(400);
    expect(s.api.patch).toHaveBeenCalledTimes(1);
    expect(s.api.patch).toHaveBeenCalledWith('kart', { data: { state: { b: 2, c: 'x' } } });
  });

  it('state.get reads the server when nothing is pending', async () => {
    const s = setup({ get: vi.fn(async (id: string) => widget(id, { type: 'custom', data: { html: '', state: { srv: 1 } } as never })) });
    expect((await s.req('state.get')).res.value).toEqual({ srv: 1 });
    expect(s.api.get).toHaveBeenCalledWith('kart');
  });

  it('caps state at 64KB of JSON and keeps the old value', async () => {
    const s = setup();
    await s.req('state.set', { keep: 1 });
    const big = await s.req('state.set', { s: 'x'.repeat(64 * 1024) });
    expect(big.res.ok).toBe(false);
    expect(big.res.error).toMatch(/too large \(\d+ bytes, max 65536\)/);
    const mb = await s.req('state.merge', { s: 'ş'.repeat(33 * 1024) });
    expect(mb.res.ok).toBe(false);
    expect((await s.req('state.get')).res.value).toEqual({ keep: 1 });
    await s.advance(400);
    expect(s.api.patch).toHaveBeenCalledWith('kart', { data: { state: { keep: 1 } } });
  });

  it('saves at least every 2 s while writes keep coming faster than the debounce', async () => {
    const s = setup();
    let i = 0;
    for (let k = 0; k < 19; k++) {
      await s.req('state.set', { i: ++i });
      await s.advance(100);
    }
    expect(s.api.patch).not.toHaveBeenCalled(); // 1.9 s in
    await s.req('state.set', { i: ++i });
    await s.advance(100); // 2.0 s after the first unsaved write
    expect(s.api.patch).toHaveBeenCalledTimes(1);
    expect(s.api.patch).toHaveBeenLastCalledWith('kart', { data: { state: { i: 20 } } });
  });

  it('a state save counts as a write; with the budget spent it waits instead of dropping', async () => {
    const s = setup();
    for (let i = 0; i < 30; i++) await s.req('update', 'toplam', { data: { value: i } });
    await s.req('state.set', { a: 1 });
    await s.advance(400);
    expect(s.api.patch).toHaveBeenCalledTimes(30); // only the updates
    await s.advance(10_000);
    expect(s.api.patch).toHaveBeenCalledTimes(31);
    expect(s.api.patch).toHaveBeenLastCalledWith('kart', { data: { state: { a: 1 } } });
  });

  it('pauses state writes when the card keeps saving in reaction to its own echo', async () => {
    const s = setup();
    for (let k = 0; k < 9; k++) {
      expect((await s.reqWith({ echo: true }, 'state.merge', { n: k })).res.ok).toBe(true);
      await s.advance(400);
    }
    expect(s.api.patch).toHaveBeenCalledTimes(9);
    await s.reqWith({ echo: true }, 'state.merge', { n: 9 });
    await s.advance(400);
    expect(s.api.patch).toHaveBeenCalledTimes(9);
    expect(s.errors.at(-1)?.message).toMatch(/write loop detected/);
    const r = await s.req('state.set', { x: 1 });
    expect(r.res.ok).toBe(false);
    expect(r.res.error).toMatch(/paused/);
    s.bridge.reset(); // new code loaded
    expect((await s.req('state.set', { x: 1 })).res.ok).toBe(true);
  });

  it('writes that do not come from an own-echo callback never trip the loop guard', async () => {
    const s = setup();
    for (let k = 0; k < 15; k++) {
      await s.req('state.merge', { n: k });
      await s.advance(400);
      s.bridge.notifyChange({ kind: 'widget', id: 'kart' });
    }
    expect(s.api.patch).toHaveBeenCalledTimes(15);
    expect(s.errors).toHaveLength(0);
  });

  it('flush(true) saves with keepalive (pagehide)', async () => {
    const s = setup();
    await s.req('state.set', { bye: 1 });
    await s.bridge.flush(true);
    expect(s.api.patch).toHaveBeenCalledWith('kart', { data: { state: { bye: 1 } } }, { keepalive: true });
  });

  it('flushes pending state on dispose', async () => {
    const s = setup();
    await s.req('state.set', { last: true });
    s.bridge.dispose();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.api.patch).toHaveBeenCalledWith('kart', { data: { state: { last: true } } });
  });
});

describe('bridge: replies', () => {
  it('rejects the call when the result cannot be sent to the card instead of timing out', async () => {
    const sent: any[] = [];
    let first = true;
    const frame: PostTarget = {
      postMessage: (m: any) => {
        if (m.kind === 'res' && m.ok && first) {
          first = false;
          throw new DOMException('too deep', 'DataCloneError');
        }
        sent.push(m);
      },
    };
    const s = setup({}, { target: () => frame });
    s.bridge.handle({ source: frame, data: { __adash: 1, kind: 'req', id: 7, op: 'state.set', args: [{ a: 1 }] } });
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.find((m) => m.id === 7)).toMatchObject({ kind: 'res', ok: false, error: expect.stringMatching(/could not be sent/) });
  });

  it('remove re-arms its echo right before the delayed DELETE (undo window)', async () => {
    let send!: () => void;
    const s = setup({ remove: vi.fn(async (_id: string, beforeSend?: () => void) => ((send = beforeSend!), { ok: true })) });
    expect((await s.req('remove', 'b')).res).toMatchObject({ ok: true, value: true });
    await s.advance(5001); // longer than the echo window
    send(); // the board now sends the DELETE
    s.bridge.notifyChange({ kind: 'delete', id: 'b' });
    expect(s.events().map((e) => e.payload.self)).toEqual([true]);
  });
});

describe('bridge: change events and own-write flagging', () => {
  it('flags echoes of this card\'s own writes with self:true, others self:false', async () => {
    const s = setup();
    await s.req('update', 'toplam', { data: { value: 1 } });
    s.bridge.notifyChange({ kind: 'widget', id: 'toplam' });
    s.bridge.notifyChange({ kind: 'widget', id: 'toplam' }); // second change: not ours
    s.bridge.notifyChange({ kind: 'widget', id: 'karlar' });
    expect(s.events().map((e) => e.payload)).toEqual([
      { kind: 'widget', id: 'toplam', self: true },
      { kind: 'widget', id: 'toplam', self: false },
      { kind: 'widget', id: 'karlar', self: false },
    ]);
  });

  it('marks the echo before the request, so an SSE event that beats the response is still self', async () => {
    let release!: (w: Widget) => void;
    const s = setup({ patch: vi.fn(() => new Promise<Widget>((r) => (release = r))) });
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'req', id: 9, op: 'update', args: ['toplam', { title: 'T' }] } });
    s.bridge.notifyChange({ kind: 'widget', id: 'toplam' });
    release(widget('toplam'));
    expect(s.events()[0].payload.self).toBe(true);
  });

  it('echoes expire after 5 s and failed writes do not leave a mark', async () => {
    const s = setup({ remove: vi.fn(async () => Promise.reject(new Error('nope'))) });
    await s.req('update', 'a', { title: 'x' });
    await s.advance(5001);
    s.bridge.notifyChange({ kind: 'widget', id: 'a' });
    await s.req('remove', 'b');
    s.bridge.notifyChange({ kind: 'delete', id: 'b' });
    expect(s.events().map((e) => e.payload.self)).toEqual([false, false]);
  });

  it('holds changes while a create is in flight, then flags its echo', async () => {
    let release!: (w: Widget) => void;
    const s = setup({ create: vi.fn(() => new Promise<Widget>((r) => (release = r))) });
    s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'req', id: 1, op: 'create', args: [{ type: 'note', title: 'Yeni' }] } });
    s.bridge.notifyChange({ kind: 'widget', id: 'yeni' });
    s.bridge.notifyChange({ kind: 'widget', id: 'other' });
    expect(s.events()).toHaveLength(0);
    release(widget('yeni', { type: 'note' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(s.events().map((e) => e.payload)).toEqual([
      { kind: 'widget', id: 'yeni', self: true },
      { kind: 'widget', id: 'other', self: false },
    ]);
  });

  it('own state saves echo as self; layout events carry ids', async () => {
    const s = setup();
    await s.req('state.set', { a: 1 });
    await s.advance(400);
    s.bridge.notifyChange({ kind: 'widget', id: 'kart' });
    s.bridge.notifyChange({ kind: 'layout', id: '*', ids: ['a', 'b'] });
    expect(s.events().map((e) => e.payload)).toEqual([
      { kind: 'widget', id: 'kart', self: true },
      { kind: 'layout', id: '*', ids: ['a', 'b'], self: false },
    ]);
  });

  it('resize/theme/self go to the card only, nothing after dispose', () => {
    const s = setup();
    s.bridge.emit('resize', { w: 500, h: 300 });
    s.bridge.setSelf({ id: 'kart', title: 'K', w: 500, h: 300, theme: 'dark' });
    s.bridge.dispose();
    s.bridge.emit('theme', 'light');
    expect(s.sent.map((m) => m.kind + ':' + (m.event ?? ''))).toEqual(['event:resize', 'self:']);
    expect(s.bridge.handle({ source: s.frame, data: { __adash: 1, kind: 'log', text: 'x' } })).toBe(false);
  });
});

describe('console ring buffer', () => {
  it('keeps the last 100 lines', () => {
    let lines: number[] = [];
    for (let i = 0; i < 150; i++) lines = pushLine(lines, i);
    expect(lines).toHaveLength(100);
    expect(lines[0]).toBe(50);
    expect(lines[99]).toBe(149);
  });
});

describe('srcdoc', () => {
  const self = { id: 'kart', title: 'Kart', w: 420, h: 320, theme: 'dark' as const };

  it('bootstrap first, then default #app, then the js as a module', () => {
    const doc = buildSrcdoc({ html: '', js: 'adash.log("hi")', self });
    const iBoot = doc.indexOf('window,"adash"');
    const iApp = doc.indexOf('<div id="app"></div>');
    const iMod = doc.indexOf('<script type="module">');
    expect(iBoot).toBeGreaterThan(0);
    expect(iApp).toBeGreaterThan(iBoot);
    expect(iMod).toBeGreaterThan(iApp);
    expect(doc).toContain('data-theme="dark"');
    expect(doc).toContain('#app{');
  });

  it('reports user js lines relative to the js', () => {
    const js = 'const a = 1;\nthrow new Error("x");';
    const doc = buildSrcdoc({ html: '<p>\nmulti\nline</p>', js, self });
    const offset = Number(/OFFSET=(\d+)/.exec(doc)![1]);
    const lines = doc.split('\n');
    expect(lines[offset]).toBe('const a = 1;'); // document line offset+1 (1-based) = js line 1
    expect(lines[offset + 1]).toBe('throw new Error("x");');
  });

  it('injects into a full document without base element styles', () => {
    const doc = buildSrcdoc({ html: '<!doctype html><html><head><title>t</title></head><body><main></main></body></html>', js: 'x()', self });
    expect(doc.indexOf('window,"adash"')).toBeLessThan(doc.indexOf('<title>'));
    expect(doc.indexOf('<script type="module">')).toBeGreaterThan(doc.indexOf('<main>'));
    expect(doc.indexOf('<script type="module">')).toBeLessThan(doc.indexOf('</body>'));
    expect(doc).not.toContain('#app{');
    const offset = Number(/OFFSET=(\d+)/.exec(doc)![1]);
    expect(doc.split('\n')[offset]).toBe('x()');
  });

  it('cannot be broken out of by </script> in js or the title', () => {
    const doc = buildSrcdoc({ html: '', js: 'const s = "</script><b>x</b>";', self: { ...self, title: '</script><script>alert(1)</script> $& __OFFSET__' } });
    expect(doc.match(/<\/script>/gi)).toHaveLength(2); // runtime + module only
    expect(escapeInlineScript('a</SCRIPT>b<!--c')).toBe('a<\\/SCRIPT>b<\\!--c');
    expect(doc).toContain('$& __OFFSET__');
  });

  it('the bootstrap runtime is valid JavaScript', () => {
    const doc = buildSrcdoc({ html: '', js: 'x', self });
    const runtime = /<script>([\s\S]*?)<\/script>/.exec(doc)![1];
    expect(() => new Function(runtime)).not.toThrow();
    expect(runtime).toContain('e.source!==P');
  });

  it('runtime: flags calls made inside a self-echo change callback and rejects over-deep arguments', async () => {
    const doc = buildSrcdoc({ html: '', js: 'x', self });
    const runtime = /<script>([\s\S]*?)<\/script>/.exec(doc)![1];
    const posted: any[] = [];
    const listeners: Record<string, ((e: any) => void)[]> = {};
    const parent = { postMessage: (m: any) => posted.push(m) };
    const win: any = { parent, addEventListener: (t: string, f: (e: any) => void) => (listeners[t] ??= []).push(f) };
    const docStub = { documentElement: { setAttribute() {}, style: {} } };
    const con = { log() {}, info() {}, warn() {}, error() {} };
    new Function('window', 'document', 'console', runtime)(win, docStub, con);
    const adash = win.adash;
    const fire = (payload: unknown) => listeners.message.forEach((f) => f({ source: parent, data: { __adash: 1, kind: 'event', event: 'change', payload } }));
    adash.on('change', () => void adash.state.merge({ n: 1 }).catch(() => {}));
    fire({ kind: 'widget', id: 'kart', self: true });
    fire({ kind: 'widget', id: 'kart', self: false });
    void adash.state.merge({ n: 2 }).catch(() => {});
    expect(posted.filter((m) => m.kind === 'req').map((m) => m.echo === true)).toEqual([true, false, false]);
    let o: any = {};
    const root = o;
    for (let i = 0; i < 1500; i++) o = o.d = {};
    await expect(adash.state.set(root)).rejects.toThrow(/nested too deep \(max 1000 levels\)/);
    const cyc: any = { a: 1 };
    cyc.self = cyc;
    const before = posted.length;
    void adash.state.set(cyc).catch(() => {});
    expect(posted.length).toBe(before + 1); // cycles are not "deep": structured clone handles them
  });

  it('depends only on html/js/self (state is never baked in)', () => {
    expect(buildSrcdoc({ html: '', js: 'x', self })).toBe(buildSrcdoc({ html: '', js: 'x', self }));
    expect(buildSrcdoc({ html: '', js: 'x', self })).not.toBe(buildSrcdoc({ html: '', js: 'y', self }));
  });
});
