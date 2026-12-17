import { afterEach, describe, expect, it } from 'vitest';
import { VOICE_MAX_BYTES, VOICE_TEXT_MAX } from '../shared/types';
import { createApp, type AdashApp, type AppOptions } from './index';

let current: AdashApp | undefined;

afterEach(() => {
  current?.close();
  current = undefined;
});

const VOICE_URL = 'http://voice.internal:9000/secret-path';
const VOICE_KEY = 'k-secret-123';

interface Seen {
  url: string;
  method: string;
  headers: Headers;
  body: Uint8Array;
}

/** A fake voice service: records each call and answers with `reply`. */
function fakeFetch(reply: (seen: Seen, init: RequestInit) => Response | Promise<Response>) {
  const calls: Seen[] = [];
  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const body = init.body instanceof Uint8Array ? init.body : new Uint8Array(await new Response(init.body).arrayBuffer());
    const seen = { url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body };
    calls.push(seen);
    return reply(seen, init);
  }) as typeof fetch;
  return { fn, calls };
}

function make(opts: { token?: string; voice?: AppOptions['voice'] } = {}) {
  current = createApp({ dbPath: ':memory:', webDist: '/nonexistent-adash-dist', ...opts });
  return current;
}

async function post(a: AdashApp, body: Uint8Array | string, contentType: string, headers: Record<string, string> = {}) {
  const res = await a.app.request('/api/voice', {
    method: 'POST',
    headers: { 'Content-Type': contentType, ...headers },
    body: body as BodyInit,
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

const audio = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5]);
const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('voice', () => {
  it('is off without ADASH_VOICE_URL: GET says enabled:false, POST is 503', async () => {
    const a = make({ voice: { httpsUrl: 'https://dash.example.org/' } });
    const g = await a.app.request('/api/voice');
    expect(g.status).toBe(200);
    expect(await g.json()).toEqual({ enabled: false, httpsUrl: 'https://dash.example.org' });

    const p = await post(a, audio, 'audio/webm');
    expect(p.status).toBe(503);
    expect(p.json).toEqual({ error: 'voice is not configured (ADASH_VOICE_URL)' });

    a.close();
    const none = make();
    expect(await (await none.app.request('/api/voice')).json()).toEqual({ enabled: false, httpsUrl: null });
  });

  it('forwards bytes, content type and key, and returns the transcript', async () => {
    const f = fakeFetch(() => ok({ text: 'turn off the lights', delivered: true }));
    const a = make({ voice: { url: VOICE_URL, key: VOICE_KEY, fetch: f.fn } });
    expect(await (await a.app.request('/api/voice')).json()).toEqual({ enabled: true, httpsUrl: null });

    const r = await post(a, audio, 'audio/webm;codecs=opus');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ text: 'turn off the lights', delivered: true });
    expect(f.calls).toHaveLength(1);
    const c = f.calls[0];
    expect(c.url).toBe(VOICE_URL);
    expect(c.method).toBe('POST');
    expect(c.headers.get('content-type')).toBe('audio/webm;codecs=opus');
    expect(c.headers.get('x-voice-key')).toBe(VOICE_KEY);
    expect([...c.body]).toEqual([...audio]);
  });

  it('passes the open board (?board=) to the voice service; unknown boards are dropped', async () => {
    const f = fakeFetch(() => ok({ text: 'x', delivered: true }));
    const a = make({ voice: { url: VOICE_URL, fetch: f.fn } });
    await a.app.request('/api/boards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Café Notes', id: 'notes' }) });
    const send = (q: string) => a.app.request('/api/voice' + q, { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: audio });
    await send('?board=notes');
    await send('?board=missing');
    await send('');
    expect(f.calls.map((c) => c.headers.get('x-adash-board'))).toEqual(['notes', null, null]);
    expect(decodeURIComponent(f.calls[0].headers.get('x-adash-board-name')!)).toBe('Café Notes');
  });

  it('omits X-Voice-Key without a key and passes delivered:false + error through', async () => {
    const f = fakeFetch(() => ok({ text: 'hello', delivered: false, error: 'bot offline' }));
    const a = make({ voice: { url: VOICE_URL, fetch: f.fn } });
    for (const t of ['audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg']) {
      const r = await post(a, audio, t);
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ text: 'hello', delivered: false, error: 'bot offline' });
    }
    expect(f.calls.every((c) => !c.headers.has('x-voice-key'))).toBe(true);
  });

  it('needs the token when auth is on', async () => {
    const f = fakeFetch(() => ok({ text: 'x', delivered: true }));
    const a = make({ token: 'tok', voice: { url: VOICE_URL, fetch: f.fn } });
    expect((await a.app.request('/api/voice')).status).toBe(200);
    expect((await post(a, audio, 'audio/webm')).status).toBe(401);
    expect((await post(a, audio, 'audio/webm', { Authorization: 'Bearer nope' })).status).toBe(401);
    expect(f.calls).toHaveLength(0);
    expect((await post(a, audio, 'audio/webm', { Authorization: 'Bearer tok' })).status).toBe(200);
  });

  it('rejects non-audio types with 415 and empty bodies with 400', async () => {
    const f = fakeFetch(() => ok({ text: 'x', delivered: true }));
    const a = make({ voice: { url: VOICE_URL, fetch: f.fn } });
    expect((await post(a, '{"a":1}', 'application/json')).status).toBe(400);
    expect((await post(a, 'hello', 'text/plain')).status).toBe(415);
    expect((await post(a, audio, 'multipart/form-data; boundary=x')).status).toBe(415);
    expect((await post(a, audio, 'video/webm')).status).toBe(415);
    expect((await post(a, new Uint8Array(0), 'audio/webm')).status).toBe(400);
    expect(f.calls).toHaveLength(0);
  });

  it('rejects recordings over VOICE_MAX_BYTES with 413', async () => {
    const f = fakeFetch(() => ok({ text: 'x', delivered: true }));
    const a = make({ voice: { url: VOICE_URL, fetch: f.fn } });
    const big = new Uint8Array(VOICE_MAX_BYTES + 1);
    expect((await post(a, big, 'audio/webm')).status).toBe(413);
    expect((await post(a, big, 'audio/webm', { 'Content-Length': String(big.length) })).status).toBe(413);
    expect(f.calls).toHaveLength(0);
    expect((await post(a, big.subarray(0, VOICE_MAX_BYTES), 'audio/webm')).status).toBe(200);
  });

  it('answers 502 for upstream errors, non-JSON and bad shapes without leaking url or key', async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => new Response('boom', { status: 500 }), 'voice service failed: HTTP 500'],
      [() => new Response('<html>', { status: 200 }), 'voice service failed: response is not JSON'],
      [() => ok({ transcript: 'x' }), 'voice service failed: invalid response'],
      [() => Promise.reject(new TypeError(`connect ECONNREFUSED ${VOICE_URL}`)), 'voice service failed: unreachable'],
    ];
    for (const [reply, msg] of cases) {
      const a = make({ voice: { url: VOICE_URL, key: VOICE_KEY, fetch: fakeFetch(reply).fn } });
      const r = await post(a, audio, 'audio/webm');
      expect(r.status).toBe(502);
      expect(r.json).toEqual({ error: msg });
      expect(r.text).not.toContain('voice.internal');
      expect(r.text).not.toContain(VOICE_KEY);
      a.close();
      current = undefined;
    }
  });

  it('answers 502 when the voice service does not reply in time', async () => {
    const f = fakeFetch(
      (_seen, init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
        }),
    );
    const a = make({ voice: { url: VOICE_URL, fetch: f.fn, timeoutMs: 50 } });
    const t0 = Date.now();
    const r = await post(a, audio, 'audio/webm');
    expect(r.status).toBe(502);
    expect(r.json).toEqual({ error: 'voice service failed: timeout' });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('lists both endpoints in /api/schema', async () => {
    const a = make();
    const s = await (await a.app.request('/api/schema')).json();
    const eps = (s.endpoints as { method: string; path: string }[]).filter((e) => e.path === '/api/voice').map((e) => e.method);
    expect(eps.sort()).toEqual(['GET', 'POST']);
  });
});

describe('typed message', () => {
  it('forwards JSON {text} trimmed, and rejects empty or oversized text', async () => {
    const f = fakeFetch((seen) => ok({ text: JSON.parse(new TextDecoder().decode(seen.body)).text, delivered: true }));
    const a = make({ voice: { url: VOICE_URL, key: VOICE_KEY, fetch: f.fn } });
    const p = await post(a, JSON.stringify({ text: '  add a note to the board  ' }), 'application/json');
    expect(p.status).toBe(200);
    expect(p.json).toEqual({ text: 'add a note to the board', delivered: true });
    expect(f.calls[0].headers.get('content-type')).toBe('application/json');
    expect(f.calls[0].headers.get('x-voice-key')).toBe(VOICE_KEY);
    expect((await post(a, JSON.stringify({ text: '   ' }), 'application/json')).status).toBe(400);
    expect((await post(a, JSON.stringify({ text: 'x'.repeat(VOICE_TEXT_MAX + 1) }), 'application/json')).status).toBe(400);
    expect(f.calls.length).toBe(1);
  });
});

describe('change event actor', () => {
  it('echoes a valid X-Adash-Actor on change events and drops invalid ones', async () => {
    const { app, bus, close } = createApp({ dbPath: ':memory:' });
    const seen: unknown[] = [];
    bus.subscribe((e) => seen.push(e));
    const post = (actor?: string) =>
      app.request('/api/widgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(actor ? { 'X-Adash-Actor': actor } : {}) },
        body: JSON.stringify({ type: 'sticky', title: 'x' }),
      });
    expect((await post('Claude')).status).toBe(201);
    expect((await post('not valid!')).status).toBe(201);
    expect((await post()).status).toBe(201);
    close();
    expect(seen.map((e) => (e as { actor?: string }).actor)).toEqual(['claude', undefined, undefined]);
  });
});

describe('agent progress', () => {
  const send = (a: AdashApp, body: unknown, headers: Record<string, string> = {}) =>
    a.app.request('/api/agent/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  it('rebroadcasts a valid event as kind "agent" and rejects bad ones', async () => {
    const a = make();
    const seen: unknown[] = [];
    a.bus.subscribe((e) => seen.push(e));
    expect((await send(a, { run: 'r1', status: 'started', by: 'claude' })).status).toBe(200);
    expect((await send(a, { run: 'r1', status: 'done', by: 'claude', text: '  Koydum.  ' })).status).toBe(200);
    expect((await send(a, { run: 'bad id!', status: 'done', by: 'claude' })).status).toBe(400);
    expect((await send(a, { run: 'r1', status: 'maybe', by: 'claude' })).status).toBe(400);
    expect((await send(a, { run: 'r1', status: 'done', by: 'Not Valid' })).status).toBe(400);
    expect((await send(a, { run: 'r1', status: 'done', by: 'claude', text: 5 })).status).toBe(400);
    expect(seen).toEqual([
      { kind: 'agent', id: '*', agent: { run: 'r1', status: 'started', by: 'claude' } },
      { kind: 'agent', id: '*', agent: { run: 'r1', status: 'done', by: 'claude', text: 'Koydum.' } },
    ]);
  });

  it('needs the token when ADASH_TOKEN is set', async () => {
    const a = make({ token: 'tok' });
    expect((await send(a, { run: 'r1', status: 'started', by: 'claude' })).status).toBe(401);
    expect((await send(a, { run: 'r1', status: 'started', by: 'claude' }, { Authorization: 'Bearer tok' })).status).toBe(200);
  });

  it('passes the run id from the voice service through', async () => {
    const f = fakeFetch(() => ok({ text: 'hello', delivered: true, run: 'abc_123' }));
    const a = make({ voice: { url: VOICE_URL, fetch: f.fn } });
    const r = await post(a, JSON.stringify({ text: 'hello' }), 'application/json');
    expect(r.json).toEqual({ text: 'hello', delivered: true, run: 'abc_123' });
    const f2 = fakeFetch(() => ok({ text: 'x', delivered: true, run: 'no good!' }));
    const b = make({ voice: { url: VOICE_URL, fetch: f2.fn } });
    expect((await post(b, JSON.stringify({ text: 'x' }), 'application/json')).json).toEqual({ text: 'x', delivered: true });
  });
});
