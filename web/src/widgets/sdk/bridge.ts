/**
 * Board side of a live JS card. Accepts messages only from that card's iframe
 * window, validates every request, applies the per-card write limit and the
 * state size cap, performs the request through the normal web API client and
 * answers. Also forwards board changes to the card, flagging the card's own
 * write echoes with self:true. No DOM / React here so it can be unit tested.
 */
import {
  CUSTOM_STATE_MAX_BYTES,
  SDK_CONSOLE_LINES,
  SDK_PAGE_WRITE_LIMIT,
  SDK_STATE_DEBOUNCE_MS,
  SDK_STATE_LOOP_MAX,
  SDK_STATE_MAX_WAIT_MS,
  SDK_WRITE_LIMIT,
  SDK_WRITE_WINDOW_MS,
  type ChangeEvent,
  type CreateWidgetBody,
  type ItemInput,
  type ItemPatch,
  type UpdateWidgetBody,
  type Widget,
} from '../../../../shared/types';
import {
  MSG_TAG,
  envelope,
  isPlainObject,
  isWriteOp,
  jsonBytes,
  mergeState,
  parseRequest,
  rawRequest,
  type CardSelf,
  type Json,
  type SdkRequest,
} from './protocol';
import { createRateLimiter, sharedPageLimiter, type RateLimiter } from './rateLimit';

export interface BridgeApi {
  list(): Promise<Widget[]>;
  get(id: string): Promise<Widget>;
  create(body: CreateWidgetBody): Promise<Widget>;
  patch(id: string, body: UpdateWidgetBody, opts?: { keepalive?: boolean }): Promise<Widget>;
  /**
   * Delete a widget. In the app this is the board's undo-aware delete: the widget is
   * hidden at once with the "Geri al" toast and the real DELETE goes out later;
   * `beforeSend` is called right before that DELETE (so its SSE echo still counts as self).
   */
  remove(id: string, beforeSend?: () => void): Promise<unknown>;
  addItem(id: string, item: ItemInput): Promise<unknown>;
  patchItem(id: string, itemId: string, patch: ItemPatch): Promise<unknown>;
  deleteItem(id: string, itemId: string): Promise<unknown>;
}

/** Anything with postMessage (the iframe's contentWindow in the app, a stub in tests). */
export interface PostTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

export type LogLevel = 'log' | 'info' | 'warn' | 'error';
export interface ConsoleLine {
  level: LogLevel;
  text: string;
  at: number;
}
export interface CardError {
  message: string;
  line?: number;
  at: number;
}

export interface BridgeOptions {
  widgetId: string;
  /** The card iframe's contentWindow. Messages from any other source are ignored. */
  target: () => PostTarget | null;
  api: BridgeApi;
  onLog: (line: ConsoleLine) => void;
  onError: (err: CardError) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  limit?: number;
  windowMs?: number;
  /** Limiter shared by all cards on the page (default: the module-wide one). */
  pageLimiter?: RateLimiter;
  debounceMs?: number;
  /** A card that keeps writing state is still saved at least this often. */
  maxWaitMs?: number;
  /** How long after a write its SSE echo still counts as self. */
  echoMs?: number;
}

export interface Bridge {
  /** Feed a window 'message' event. Returns true when it came from this card and was handled. */
  handle(ev: { source: unknown; data: unknown }): boolean;
  /** A board change (SSE). Forwarded to the card as on('change'). */
  notifyChange(ev: ChangeEvent): void;
  emit(event: 'resize' | 'theme', payload: unknown): void;
  setSelf(self: CardSelf): void;
  /** The widget's data.state as the board currently knows it. */
  setServerState(state: Json | undefined): void;
  /** Send any debounced state write now (keepalive: from pagehide/visibilitychange). */
  flush(keepalive?: boolean): Promise<void>;
  /** New code was loaded into the card: clear the state write-loop pause. */
  reset(): void;
  dispose(): void;
}

export const RATE_LIMIT_MESSAGE = (limit: number, windowMs: number) =>
  `adash: write rate limit hit (max ${limit} writes per ${Math.round(windowMs / 1000)}s per card); ` +
  `if the card reacts to on("change"), skip events with e.self === true`;

export const PAGE_LIMIT_MESSAGE = (limit: number, windowMs: number) =>
  `adash: write rate limit hit (max ${limit} writes per ${Math.round(windowMs / 1000)}s for all live cards on the page together)`;

export const STATE_LOOP_MESSAGE = (n: number) =>
  `adash.state: write loop detected (the card saved state in reaction to its own change event ${n} times in a row; ` +
  `skip e.self === true in on("change")). State writes are paused until the card's code reloads.`;

/** The fields a card sees of a widget. */
export function project(w: Widget): Json {
  return { id: w.id, type: w.type, title: w.title, x: w.x, y: w.y, w: w.w, h: w.h, z: w.z, config: w.config, data: w.data };
}

const LEVELS = new Set<LogLevel>(['log', 'info', 'warn', 'error']);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function createBridge(opts: BridgeOptions): Bridge {
  const now = opts.now ?? Date.now;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const limit = opts.limit ?? SDK_WRITE_LIMIT;
  const windowMs = opts.windowMs ?? SDK_WRITE_WINDOW_MS;
  const debounceMs = opts.debounceMs ?? SDK_STATE_DEBOUNCE_MS;
  const maxWaitMs = opts.maxWaitMs ?? SDK_STATE_MAX_WAIT_MS;
  const echoMs = opts.echoMs ?? 5000;
  const limiter = createRateLimiter(limit, windowMs, now);
  const page = opts.pageLimiter ?? sharedPageLimiter(SDK_PAGE_WRITE_LIMIT, windowMs);
  /** Takes one write slot from both the card's and the page's budget; returns the reason when either is spent. */
  const takeWrite = (): string | null => {
    if (limiter.remaining() === 0) return RATE_LIMIT_MESSAGE(limit, windowMs);
    if (page.remaining() === 0) return PAGE_LIMIT_MESSAGE(SDK_PAGE_WRITE_LIMIT, windowMs);
    limiter.take();
    page.take();
    return null;
  };
  const self = opts.widgetId;
  let disposed = false;

  /** False when the message could not be sent (frame gone, or the value is not cloneable / too deep). */
  const post = (msg: Json): boolean => {
    const t = opts.target();
    if (!t || disposed) return false;
    try {
      t.postMessage({ [MSG_TAG]: 1, ...msg }, '*');
      return true;
    } catch {
      return false;
    }
  };

  // --- own-write echoes ----------------------------------------------------
  const echoes = new Map<string, { n: number; until: number }>();
  const markEcho = (id: string) => {
    const e = echoes.get(id) ?? { n: 0, until: 0 };
    e.n++;
    e.until = now() + echoMs;
    echoes.set(id, e);
  };
  const unmarkEcho = (id: string) => {
    const e = echoes.get(id);
    if (!e) return;
    if (--e.n <= 0) echoes.delete(id);
  };
  /** Re-arm the echo window of a write that is sent later than it was asked for (undo-able delete). */
  const armEcho = (id: string) => {
    const e = echoes.get(id);
    if (e) e.until = now() + echoMs;
    else markEcho(id);
  };
  const consumeEcho = (id: string): boolean => {
    const e = echoes.get(id);
    if (!e) return false;
    if (now() > e.until) {
      echoes.delete(id);
      return false;
    }
    if (--e.n <= 0) echoes.delete(id);
    return true;
  };

  // A create's id is unknown until the response; its SSE echo may arrive first,
  // so changes wait while a create is in flight.
  let creating = 0;
  let queued: ChangeEvent[] = [];
  const deliver = (ev: ChangeEvent) => {
    const ids = ev.ids && ev.ids.length ? ev.ids : [ev.id];
    const hits = ids.map(consumeEcho);
    const payload: Json = { kind: ev.kind, id: ev.id, self: hits.some(Boolean) };
    if (ev.ids) payload.ids = ev.ids;
    post({ kind: 'event', event: 'change', payload });
  };

  // --- state -----------------------------------------------------------------
  let server: Json = {};
  let pending: Json | null = null;
  let inflight: Json | null = null;
  let timer: unknown = null;
  /** When the oldest unsaved write of the current batch was made (max-wait). */
  let firstPendingAt = 0;
  let chain: Promise<void> = Promise.resolve();
  const currentState = (): Json => pending ?? inflight ?? server;
  // Write-loop guard: batches holding a write made inside a self:true change callback, in a row.
  let batchFromEcho = false;
  let loopRun = 0;
  let paused = false;

  const sendState = async (keepalive = false) => {
    if (!pending) return;
    loopRun = batchFromEcho ? loopRun + 1 : 0;
    batchFromEcho = false;
    if (loopRun >= SDK_STATE_LOOP_MAX && !keepalive) {
      paused = true;
      pending = null;
      opts.onError({ message: STATE_LOOP_MESSAGE(loopRun), at: now() });
      return;
    }
    const body = pending;
    pending = null;
    inflight = body;
    markEcho(self);
    try {
      const patch = { data: { state: body } } as UpdateWidgetBody;
      const w = await (keepalive ? opts.api.patch(self, patch, { keepalive: true }) : opts.api.patch(self, patch));
      const s = (w?.data as Json | undefined)?.state;
      server = isPlainObject(s) ? s : body;
    } catch (e) {
      unmarkEcho(self);
      opts.onLog({ level: 'error', text: `adash.state: save failed: ${e instanceof Error ? e.message : String(e)}`, at: now() });
    } finally {
      if (inflight === body) inflight = null;
    }
  };
  const flush = (keepalive = false) => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    chain = chain.then(() => sendState(keepalive));
    return chain;
  };
  /** Debounce timer fired: a state save counts as a write, so wait for a slot when the budget is spent. */
  const timedFlush = () => {
    timer = null;
    if (!pending) return;
    if (takeWrite() !== null) {
      timer = setTimer(timedFlush, 1000);
      return;
    }
    void flush();
  };
  const putState = (next: Json, fromEcho: boolean): Json => {
    if (paused) throw new Error(STATE_LOOP_MESSAGE(SDK_STATE_LOOP_MAX));
    const clean = JSON.parse(JSON.stringify(next)) as Json;
    const bytes = jsonBytes(clean);
    if (bytes > CUSTOM_STATE_MAX_BYTES) throw new Error(`adash.state: too large (${bytes} bytes, max ${CUSTOM_STATE_MAX_BYTES})`);
    if (!pending) firstPendingAt = now();
    pending = clean;
    if (fromEcho) batchFromEcho = true;
    if (timer !== null) clearTimer(timer);
    // Trailing debounce, capped so a card writing more often than the debounce still gets saved.
    const wait = Math.max(0, Math.min(debounceMs, firstPendingAt + maxWaitMs - now()));
    timer = setTimer(timedFlush, wait);
    return clean;
  };

  // --- requests ----------------------------------------------------------------
  const tracked = async <T>(id: string, run: () => Promise<T>): Promise<T> => {
    markEcho(id);
    try {
      return await run();
    } catch (e) {
      unmarkEcho(id);
      throw e;
    }
  };

  const perform = async (req: SdkRequest, fromEcho: boolean): Promise<unknown> => {
    const api = opts.api;
    switch (req.op) {
      case 'list':
        return (await api.list()).map(project);
      case 'get':
        return project(await api.get(req.id));
      case 'create': {
        creating++;
        try {
          const w = await api.create(req.body as unknown as CreateWidgetBody);
          markEcho(w.id);
          return project(w);
        } finally {
          if (--creating === 0) {
            const q = queued;
            queued = [];
            q.forEach(deliver);
          }
        }
      }
      case 'update':
        return project(await tracked(req.id, () => api.patch(req.id, req.body as UpdateWidgetBody)));
      case 'remove':
        await tracked(req.id, () => api.remove(req.id, () => armEcho(req.id)));
        return true;
      case 'addItem':
        return tracked(req.id, () => api.addItem(req.id, req.item as unknown as ItemInput));
      case 'updateItem':
        return tracked(req.id, () => api.patchItem(req.id, req.itemId, req.patch as ItemPatch));
      case 'removeItem':
        await tracked(req.id, () => api.deleteItem(req.id, req.itemId));
        return true;
      case 'state.get': {
        // Unsaved local writes win; otherwise read the server (the board's copy may lag an SSE refetch).
        if (pending || inflight) return currentState();
        const w = await api.get(self);
        if (pending || inflight) return currentState();
        const s = (w.data as Json | undefined)?.state;
        server = isPlainObject(s) ? s : {};
        return server;
      }
      case 'state.set':
        return putState(req.state, fromEcho);
      case 'state.merge':
        return putState(mergeState(currentState(), req.patch), fromEcho);
    }
  };

  const reply = (id: number, ok: boolean, valueOrError: unknown) => {
    const sent = post(ok ? { kind: 'res', id, ok: true, value: valueOrError } : { kind: 'res', id, ok: false, error: String(valueOrError) });
    // The value could not be cloned into the card (e.g. nested too deep): reject instead of letting it time out.
    if (!sent && ok) post({ kind: 'res', id, ok: false, error: 'adash: the result could not be sent to the card (not cloneable or nested too deep)' });
  };

  const onRequest = (msg: Json) => {
    const raw = rawRequest(msg);
    if (!raw) return;
    const parsed = parseRequest(raw.op, raw.args);
    if (!parsed.ok) return reply(raw.reqId, false, `adash.${raw.op || '?'}: ${parsed.error}`);
    if (isWriteOp(parsed.req.op)) {
      const refused = takeWrite();
      if (refused) return reply(raw.reqId, false, refused);
    }
    perform(parsed.req, raw.echo).then(
      (v) => reply(raw.reqId, true, v === undefined ? null : v),
      (e) => reply(raw.reqId, false, `adash.${parsed.req.op}: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  return {
    handle(ev) {
      if (disposed) return false;
      const env = envelope(ev.data);
      if (!env) return false;
      const t = opts.target();
      if (!t || ev.source !== t) return false;
      const { kind, msg } = env;
      if (kind === 'req') onRequest(msg);
      else if (kind === 'log') {
        const level = LEVELS.has(msg.level as LogLevel) ? (msg.level as LogLevel) : 'log';
        opts.onLog({ level, text: clip(String(msg.text ?? ''), 2000), at: now() });
      } else if (kind === 'error') {
        const line = typeof msg.line === 'number' && Number.isSafeInteger(msg.line) && msg.line > 0 ? msg.line : undefined;
        opts.onError({ message: clip(String(msg.message ?? 'Error'), 1000), line, at: now() });
      } else return false;
      return true;
    },
    notifyChange(ev) {
      if (disposed) return;
      if (creating > 0) queued.push(ev);
      else deliver(ev);
    },
    emit(event, payload) {
      post({ kind: 'event', event, payload });
    },
    setSelf(s) {
      post({ kind: 'self', self: s });
    },
    setServerState(state) {
      server = isPlainObject(state) ? state : {};
    },
    flush,
    reset() {
      paused = false;
      loopRun = 0;
      batchFromEcho = false;
    },
    dispose() {
      if (pending) void flush();
      else if (timer !== null) clearTimer(timer);
      disposed = true;
    },
  };
}

/** Ring buffer append for the console drawer. */
export function pushLine<T>(lines: readonly T[], line: T, max = SDK_CONSOLE_LINES): T[] {
  const next = lines.length >= max ? lines.slice(lines.length - max + 1) : lines.slice();
  next.push(line);
  return next;
}
