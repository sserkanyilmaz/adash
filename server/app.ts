import { AsyncLocalStorage } from 'node:async_hooks';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isHttpUrl, toEmbed } from '../shared/embed';
import {
  ACTOR_HEADER,
  ACTOR_PATTERN,
  AGENT_RUN_PATTERN,
  AGENT_STATUSES,
  AGENT_TEXT_MAX,
  type AgentStatus,
  BOARDS_MAX,
  BOARD_NAME_MAX,
  BODY_LIMIT_BYTES,
  DEFAULT_BOARD_ID,
  DEFAULT_CONFIG,
  DEFAULT_DATA,
  DEFAULT_SIZES,
  EMBED_DEFAULT_SIZES,
  ITEM_ID_PATTERN,
  MIN_SIZES,
  PLACEMENT_GAP,
  COORD_ABS_MAX,
  Z_ABS_MAX,
  ROW_WIDGET_TYPES,
  SSE_EVENT_NAME,
  SSE_HEARTBEAT_MS,
  UPLOAD_FORM_FIELD,
  UPLOAD_MAX_BYTES,
  UPLOAD_MIME_TYPES,
  VOICE_MAX_BYTES,
  VOICE_TEXT_MAX,
  WIDGET_ID_PATTERN,
  WIDGET_TYPES,
  isRowWidgetType,
  isUploadMimeType,
  isVoiceMimeType,
  isWidgetType,
  type AnyItem,
  type Board,
  type ChangeEvent,
  type LayoutEntry,
  type RowWidgetType,
  type Widget,
  type WidgetType,
} from '../shared/types';
import { Store } from './db';
import { createPreviewer, type PreviewOptions } from './preview';
import { buildSchema } from './schema';
import { readUpload, sniffImageType, storeUpload } from './uploads';
import { createVoice, type VoiceOptions } from './voice';
import {
  HttpError,
  bad,
  coordInt,
  zInt,
  isObj,
  sizeInt,
  newItemId,
  normalizeConfig,
  normalizeData,
  patchItem,
  buildItem,
  requireObj,
  requireTitle,
  shallowMerge,
  uniqueSlug,
  type Obj,
} from './validate';

export interface AppOptions {
  /** SQLite path, or ":memory:". */
  dbPath: string;
  /** When set, non-GET /api requests need `Authorization: Bearer <token>`. */
  token?: string;
  /** Directory with the built web app. Default: <repo>/web/dist. */
  webDist?: string;
  /** SSE heartbeat interval (ms). Default SSE_HEARTBEAT_MS. */
  heartbeatMs?: number;
  /**
   * Where uploads are stored. Default <dir of dbPath>/uploads; for ":memory:"
   * a fresh temp directory is created on first upload.
   */
  uploadsDir?: string;
  /** Overrides for GET /api/preview (tests use a short timeout). */
  preview?: PreviewOptions;
  /** Voice command forwarding (POST /api/voice). Without `url`, voice is off. */
  voice?: VoiceOptions;
}

export type ChangeListener = (e: ChangeEvent) => void;

export class EventBus {
  private subs = new Set<ChangeListener>();
  emit(e: ChangeEvent): void {
    for (const fn of [...this.subs]) {
      try {
        fn(e);
      } catch {
        /* a broken subscriber must not break the mutation */
      }
    }
  }
  subscribe(fn: ChangeListener): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
  get size(): number {
    return this.subs.size;
  }
}

export const DEFAULT_WEB_DIST = fileURLToPath(new URL('../web/dist', import.meta.url));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function tokenMatches(header: string | undefined, token: string): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!m) return false;
  const a = Buffer.from(m[1].trim());
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isJsonContentType(v: string | undefined): boolean {
  return /^application\/json\s*(;|$)/i.test((v ?? '').trim());
}

/** Bare lowercase media type ("image/png") of a Content-Type header. */
function mediaType(v: string | undefined): string {
  return (v ?? '').split(';')[0].trim().toLowerCase();
}

/** Origin of this dashboard as the browser sees it (honours X-Forwarded-* from a reverse proxy). */
function selfOrigin(c: Context): string {
  const u = new URL(c.req.url);
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0].trim();
  const host = c.req.header('x-forwarded-host')?.split(',')[0].trim();
  return `${proto === 'https' || proto === 'http' ? proto : u.protocol.slice(0, -1)}://${host || u.host}`;
}

/**
 * multipart/form-data is a CORS "simple" type, so a cross-site page could post
 * one without a preflight. Reject it when the browser says the request is
 * cross-site (Sec-Fetch-Site) or the Origin's host is not ours.
 */
function isCrossSite(c: Context): boolean {
  const site = c.req.header('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return true;
  const origin = c.req.header('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(selfOrigin(c)).host;
  } catch {
    return true;
  }
}

async function readJson(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) bad('request body is required');
  try {
    return JSON.parse(text);
  } catch {
    return bad('request body is not valid JSON');
  }
}

/** Default size for a new widget: type default, Spotify embeds smaller. */
export function defaultSize(type: WidgetType, data: unknown): { w: number; h: number } {
  if (type === 'embed' && isObj(data) && toEmbed(data.url)?.provider === 'spotify') return { ...EMBED_DEFAULT_SIZES.spotify };
  return { ...DEFAULT_SIZES[type] };
}

function now(): string {
  return new Date().toISOString();
}

export function createApp(opts: AppOptions) {
  const store = new Store(opts.dbPath);
  const bus = new EventBus();
  const token = opts.token || undefined;
  const webDist = resolve(opts.webDist ?? DEFAULT_WEB_DIST);
  const heartbeatMs = opts.heartbeatMs ?? SSE_HEARTBEAT_MS;
  const preview = createPreviewer(opts.preview);
  const voice = createVoice(opts.voice);
  let uploadsDir = opts.uploadsDir ?? (opts.dbPath === ':memory:' ? undefined : join(dirname(resolve(opts.dbPath)), 'uploads'));
  const getUploadsDir = (): string => (uploadsDir ??= mkdtempSync(join(tmpdir(), 'adash-uploads-')));
  const app = new Hono();

  // Change events carry the writer's X-Adash-Actor (if any). The actor rides an
  // AsyncLocalStorage so emit sites deep in helpers need no request argument.
  const actorCtx = new AsyncLocalStorage<string | undefined>();
  const emit = (e: ChangeEvent) => {
    const actor = actorCtx.getStore();
    bus.emit(actor ? { ...e, actor } : e);
  };
  app.use('/api/*', (c, next) => {
    const raw = (c.req.header(ACTOR_HEADER) ?? '').trim().toLowerCase();
    return actorCtx.run(ACTOR_PATTERN.test(raw) ? raw : undefined, next);
  });

  const mustGet = (id: string): Widget => {
    if (!WIDGET_ID_PATTERN.test(id)) throw new HttpError(400, `invalid widget id: ${id}`);
    const w = store.get(id);
    if (!w) throw new HttpError(404, `widget not found: ${id}`);
    return w;
  };

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    console.error('[adash] unhandled error', err);
    return c.json({ error: 'internal server error' }, 500);
  });

  app.notFound((c) => c.json({ error: `not found: ${c.req.method} ${c.req.path}` }, 404));

  app.use('/api/*', async (c, next) => {
    const m = c.req.method;
    // /api/preview makes the server fetch an arbitrary URL (LAN included), so
    // with auth on it needs the token even though it is a GET.
    const needsToken = (m !== 'GET' && m !== 'HEAD') || c.req.path === '/api/preview';
    if (token && needsToken && !tokenMatches(c.req.header('authorization'), token)) {
      return c.json({ error: 'unauthorized: send Authorization: Bearer <ADASH_TOKEN>' }, 401);
    }
    // CSRF guard: a cross-site page can send a "simple" text/plain POST without
    // a CORS preflight. Requiring application/json on every write forces the
    // preflight, which this server never answers with CORS headers.
    // POST /api/uploads instead takes an image/* type (also preflighted) or
    // multipart (simple, so it additionally gets an origin check).
    // POST /api/voice takes raw audio/* bytes; an audio type is not CORS-simple,
    // so a cross-site page cannot send one without the preflight either.
    if (m === 'POST' && c.req.path === '/api/voice') {
      // ...or a typed message as application/json {text} (preflighted like every other JSON write).
      if (!isVoiceMimeType(c.req.header('content-type')) && !isJsonContentType(c.req.header('content-type'))) {
        return c.json({ error: 'Content-Type must be an audio/* type (audio/webm, audio/ogg, audio/mp4, audio/wav, audio/mpeg) or application/json' }, 415);
      }
    } else if (m === 'POST' && c.req.path === '/api/uploads') {
      const t = mediaType(c.req.header('content-type'));
      if (t === 'multipart/form-data') {
        if (isCrossSite(c)) return c.json({ error: 'cross-site upload rejected' }, 403);
      } else if (!isUploadMimeType(t)) {
        return c.json({ error: `Content-Type must be one of ${UPLOAD_MIME_TYPES.join(', ')} or multipart/form-data` }, 415);
      }
    } else if ((m === 'POST' || m === 'PUT' || m === 'PATCH') && !isJsonContentType(c.req.header('content-type'))) {
      return c.json({ error: 'Content-Type must be application/json' }, 415);
    }
    await next();
  });

  const jsonLimit = bodyLimit({
    maxSize: BODY_LIMIT_BYTES,
    onError: (c) => c.json({ error: `request body too large (max ${BODY_LIMIT_BYTES} bytes)` }, 413),
  });
  // Multipart framing adds a little on top of the file itself; the file size is checked again after parsing.
  const uploadLimit = bodyLimit({
    maxSize: UPLOAD_MAX_BYTES + 64 * 1024,
    onError: (c) => c.json({ error: `upload too large (max ${UPLOAD_MAX_BYTES} bytes)` }, 413),
  });
  const voiceLimit = bodyLimit({
    maxSize: VOICE_MAX_BYTES,
    onError: (c) => c.json({ error: `recording too large (max ${VOICE_MAX_BYTES} bytes)` }, 413),
  });
  app.use('/api/*', (c, next) => {
    if (c.req.path === '/api/uploads') return uploadLimit(c, next);
    if (c.req.path === '/api/voice') return voiceLimit(c, next);
    return jsonLimit(c, next);
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('/api/schema', (c) => c.json(buildSchema(Boolean(token))));

  // --- boards ----------------------------------------------------------------

  const mustGetBoard = (id: string): Board => {
    if (!WIDGET_ID_PATTERN.test(id)) throw new HttpError(400, `invalid board id: ${id}`);
    const b = store.getBoard(id);
    if (!b) throw new HttpError(404, `board not found: ${id}`);
    return b;
  };
  /** Board named in a request body (must exist), or the first board when none is named. */
  const targetBoard = (v: unknown): string => {
    if (v === undefined || v === null || v === '') return store.listBoards()[0]?.id ?? DEFAULT_BOARD_ID;
    if (typeof v !== 'string' || !WIDGET_ID_PATTERN.test(v)) bad('board must be a board id');
    if (!store.boardExists(v as string)) bad(`unknown board: ${v as string} (see GET /api/boards)`);
    return v as string;
  };
  const boardName = (v: unknown): string => {
    if (typeof v !== 'string') bad('name must be a string');
    const name = (v as string).trim().replace(/\s+/g, ' ');
    if (!name) bad('name must not be empty');
    if (name.length > BOARD_NAME_MAX) bad(`name too long (max ${BOARD_NAME_MAX} characters)`);
    return name;
  };

  app.get('/api/boards', (c) => c.json(store.listBoards()));

  app.post('/api/boards', async (c) => {
    const b = requireObj(await readJson(c));
    const name = boardName(b.name);
    if (store.listBoards().length >= BOARDS_MAX) throw new HttpError(409, `too many boards (max ${BOARDS_MAX})`);
    let id: string;
    if (b.id !== undefined && b.id !== null && b.id !== '') {
      if (typeof b.id !== 'string' || !WIDGET_ID_PATTERN.test(b.id)) bad('id must match [a-z0-9-] (1-64 chars, no leading/trailing -)');
      id = b.id as string;
      if (store.boardExists(id)) throw new HttpError(409, `board id already exists: ${id}`);
    } else {
      id = uniqueSlug(name, (s) => store.boardExists(s), 'board');
    }
    store.insertBoard(id, name, now());
    emit({ kind: 'board', id });
    return c.json(store.getBoard(id), 201);
  });

  app.get('/api/boards/:id', (c) => c.json(mustGetBoard(c.req.param('id'))));

  app.patch('/api/boards/:id', async (c) => {
    const b = requireObj(await readJson(c));
    const cur = mustGetBoard(c.req.param('id'));
    if (b.id !== undefined && b.id !== cur.id) bad('id cannot be changed');
    if (b.name !== undefined) {
      store.renameBoard(cur.id, boardName(b.name));
      emit({ kind: 'board', id: cur.id });
    }
    return c.json(store.getBoard(cur.id));
  });

  // A board that still has widgets is only deleted with ?widgets=delete, so a
  // stray DELETE cannot wipe a canvas. The last board cannot be deleted.
  app.delete('/api/boards/:id', (c) => {
    const cur = mustGetBoard(c.req.param('id'));
    if (store.listBoards().length <= 1) throw new HttpError(409, 'the last board cannot be deleted');
    if (cur.widgets > 0 && c.req.query('widgets') !== 'delete') {
      throw new HttpError(409, `board "${cur.id}" has ${cur.widgets} widgets; add ?widgets=delete to delete them too`);
    }
    const ids = store.deleteBoard(cur.id);
    for (const id of ids) emit({ kind: 'delete', id, board: cur.id });
    emit({ kind: 'board', id: cur.id });
    return c.json({ ok: true, deletedWidgets: ids.length });
  });

  // --- widgets ---------------------------------------------------------------

  app.get('/api/widgets', (c) => {
    const board = c.req.query('board');
    if (board === undefined) return c.json(store.list());
    return c.json(store.list(mustGetBoard(board).id));
  });

  app.post('/api/widgets', async (c) => {
    const b = requireObj(await readJson(c));
    if (!isWidgetType(b.type)) bad(`type must be one of ${WIDGET_TYPES.join(', ')}`);
    const type = b.type as Widget['type'];
    const title = requireTitle(b.title);
    const board = targetBoard(b.board);

    let id: string;
    if (b.id !== undefined && b.id !== null && b.id !== '') {
      if (typeof b.id !== 'string' || !WIDGET_ID_PATTERN.test(b.id)) bad('id must match [a-z0-9-] (1-64 chars, no leading/trailing -)');
      id = b.id as string;
      if (store.exists(id)) throw new HttpError(409, `widget id already exists: ${id}`);
    } else {
      id = uniqueSlug(title, (s) => store.exists(s));
    }

    if (b.config !== undefined && !isObj(b.config)) bad('config must be an object');
    if (b.data !== undefined && !isObj(b.data)) bad('data must be an object');
    const config = normalizeConfig(type, shallowMerge(structuredClone(DEFAULT_CONFIG[type]) as Obj, (b.config as Obj) ?? {}));
    const data = normalizeData(type, shallowMerge(structuredClone(DEFAULT_DATA[type]) as Obj, (b.data as Obj) ?? {}));

    const size = defaultSize(type, data);
    const w = b.w === undefined ? Math.max(size.w, MIN_SIZES[type].w) : sizeInt(b.w, 'w', type);
    const h = b.h === undefined ? Math.max(size.h, MIN_SIZES[type].h) : sizeInt(b.h, 'h', type);
    const ext = store.extent(board);
    let auto = ext ? { x: ext.maxRight + PLACEMENT_GAP, y: ext.minY } : { x: 0, y: 0 };
    // Near the coordinate bound, start a new row under the bounding box instead of piling up at the clamp.
    if (ext && auto.x + w > COORD_ABS_MAX) auto = { x: ext.minX, y: ext.maxBottom + PLACEMENT_GAP };
    const x = b.x === undefined ? coordInt(auto.x, 'x') : coordInt(b.x, 'x');
    const y = b.y === undefined ? coordInt(auto.y, 'y') : coordInt(b.y, 'y');
    let z: number;
    if (b.z !== undefined) z = zInt(b.z, 'z');
    else if (!ext) z = 0;
    else {
      let wantZ = type === 'frame' ? ext.minZ - 1 : ext.maxZ + 1;
      let renumbered = false;
      if (Math.abs(wantZ) > Z_ABS_MAX) {
        // z hit the bound: renumber everyone 1..n (order kept) so the new widget still lands in front/behind.
        const n = store.renumberZ(board);
        wantZ = type === 'frame' ? 0 : n + 1;
        renumbered = true;
      }
      z = zInt(wantZ, 'z');
      if (renumbered) bus.emit({ kind: 'layout', id: '*', ids: store.list(board).map((it) => it.id) });
    }

    const ts = now();
    const widget = { id, board, type, title, x, y, w, h, z, config, data, createdAt: ts, updatedAt: ts } as unknown as Widget;
    store.insert(widget);
    emit({ kind: 'widget', id, board });
    return c.json(widget, 201);
  });

  app.get('/api/widgets/:id', (c) => c.json(mustGet(c.req.param('id'))));

  // Every handler reads the request body FIRST and only then does its
  // read-modify-write. Store calls are synchronous (DatabaseSync), so with no
  // await between the read and the write the update is atomic in this process.
  // Reading the row before `await readJson` would let a write that lands while
  // the body is still arriving be overwritten with a stale snapshot.
  app.patch('/api/widgets/:id', async (c) => {
    const b = requireObj(await readJson(c));
    const cur = mustGet(c.req.param('id'));
    if (b.type !== undefined && b.type !== cur.type) bad('type cannot be changed');
    if (b.id !== undefined && b.id !== cur.id) bad('id cannot be changed');

    const next: Obj = { ...cur };
    if (b.title !== undefined) next.title = requireTitle(b.title);
    if (b.x !== undefined) next.x = coordInt(b.x, 'x');
    if (b.y !== undefined) next.y = coordInt(b.y, 'y');
    if (b.w !== undefined) next.w = sizeInt(b.w, 'w', cur.type);
    if (b.h !== undefined) next.h = sizeInt(b.h, 'h', cur.type);
    if (b.z !== undefined) next.z = zInt(b.z, 'z');
    if (b.board !== undefined && b.board !== cur.board) {
      // Moving to another board: land in front of what is already there.
      const board = targetBoard(b.board);
      next.board = board;
      if (b.z === undefined) {
        const ext = store.extent(board);
        next.z = ext ? Math.min(ext.maxZ + 1, Z_ABS_MAX) : 0;
      }
    }
    if (b.config !== undefined) {
      if (!isObj(b.config)) bad('config must be an object');
      next.config = normalizeConfig(cur.type, shallowMerge(cur.config as unknown as Obj, b.config as Obj));
    }
    if (b.data !== undefined) {
      if (!isObj(b.data)) bad('data must be an object');
      next.data = normalizeData(cur.type, shallowMerge(cur.data as unknown as Obj, b.data as Obj));
    }
    next.updatedAt = now();
    const widget = next as unknown as Widget;
    store.update(widget);
    emit({ kind: 'widget', id: cur.id, board: widget.board });
    return c.json(widget);
  });

  app.delete('/api/widgets/:id', (c) => {
    const w = mustGet(c.req.param('id'));
    store.delete(w.id);
    emit({ kind: 'delete', id: w.id, board: w.board });
    return c.json({ ok: true });
  });

  app.put('/api/layout', async (c) => {
    const body = await readJson(c);
    if (!Array.isArray(body)) bad('body must be an array of {id, x?, y?, w?, h?, z?}');
    // Body is fully read; from here to store.updateLayout there is no await, so
    // the merge over the stored geometry cannot race another write.
    const byId = new Map<string, LayoutEntry>();
    for (const raw of body as unknown[]) {
      const e = requireObj(raw, 'layout entry');
      if (typeof e.id !== 'string' || !WIDGET_ID_PATTERN.test(e.id)) bad(`invalid widget id in layout: ${String(e.id)}`);
      const id = e.id as string;
      const cur = store.get(id);
      if (!cur) return bad(`unknown widget id in layout: ${id}`);
      const prev = byId.get(id) ?? { id, x: cur.x, y: cur.y, w: cur.w, h: cur.h, z: cur.z };
      byId.set(id, {
        id,
        x: e.x === undefined ? prev.x : coordInt(e.x, `${id}.x`),
        y: e.y === undefined ? prev.y : coordInt(e.y, `${id}.y`),
        w: e.w === undefined ? prev.w : sizeInt(e.w, `${id}.w`, cur.type),
        h: e.h === undefined ? prev.h : sizeInt(e.h, `${id}.h`, cur.type),
        z: e.z === undefined ? prev.z : zInt(e.z, `${id}.z`),
      });
    }
    const entries = [...byId.values()];
    if (entries.length) {
      store.updateLayout(entries, now());
      emit({ kind: 'layout', id: '*', ids: entries.map((e) => e.id) });
    }
    return c.json({ ok: true });
  });

  // --- uploads -------------------------------------------------------------

  app.post('/api/uploads', async (c) => {
    const ct = mediaType(c.req.header('content-type'));
    let bytes: Uint8Array;
    let declared: string | undefined;
    if (ct === 'multipart/form-data') {
      let form: FormData;
      try {
        form = await c.req.formData();
      } catch {
        return bad('malformed multipart body');
      }
      const file = form.get(UPLOAD_FORM_FIELD);
      if (!file || typeof file === 'string') return bad(`multipart field "${UPLOAD_FORM_FIELD}" must be a file`);
      if (file.size > UPLOAD_MAX_BYTES) throw new HttpError(413, `upload too large (max ${UPLOAD_MAX_BYTES} bytes)`);
      bytes = new Uint8Array(await file.arrayBuffer());
      declared = mediaType(file.type) || undefined;
    } else {
      bytes = new Uint8Array(await c.req.arrayBuffer());
      declared = ct;
    }
    if (!bytes.length) bad('empty upload');
    if (bytes.length > UPLOAD_MAX_BYTES) throw new HttpError(413, `upload too large (max ${UPLOAD_MAX_BYTES} bytes)`);
    const type = sniffImageType(bytes);
    if (!type) throw new HttpError(415, `file is not an allowed image (${UPLOAD_MIME_TYPES.join(', ')})`);
    // A declared image type must agree with the bytes (multipart parts may say application/octet-stream).
    if (declared && declared.startsWith('image/') && declared !== type) {
      throw new HttpError(415, `file content is ${type} but was declared as ${declared}`);
    }
    return c.json(storeUpload(getUploadsDir(), bytes, type), 201);
  });

  app.get('/uploads/:name', (c) => {
    const name = c.req.param('name');
    const file = uploadsDir ? readUpload(uploadsDir, name) : null;
    if (!file) return c.json({ error: `upload not found: ${name.slice(0, 80)}` }, 404);
    return c.body(new Uint8Array(file.bytes), 200, {
      'Content-Type': file.type,
      'Content-Length': String(file.bytes.length),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
  });

  // --- voice -----------------------------------------------------------------

  app.get('/api/voice', (c) => c.json(voice.info()));

  app.post('/api/voice', async (c) => {
    if (!voice.enabled) return c.json({ error: 'voice is not configured (ADASH_VOICE_URL)' }, 503);
    // ?board=<id>: the board open in the browser. An unknown one is simply not passed on.
    const qb = c.req.query('board');
    const on = qb && WIDGET_ID_PATTERN.test(qb) ? store.getBoard(qb) : undefined;
    const board = on ? { id: on.id, name: on.name } : undefined;
    // Typed message: {text} goes to the same service, which skips transcription.
    if (isJsonContentType(c.req.header('content-type'))) {
      const body = await readJson(c);
      const text = isObj(body) && typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) bad('text is required');
      if (text.length > VOICE_TEXT_MAX) bad(`text too long (max ${VOICE_TEXT_MAX} characters)`);
      const json = new TextEncoder().encode(JSON.stringify({ text }));
      return c.json(await voice.forward(json, 'application/json', c.req.raw.signal, board));
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!bytes.length) bad('empty recording');
    if (bytes.length > VOICE_MAX_BYTES) throw new HttpError(413, `recording too large (max ${VOICE_MAX_BYTES} bytes)`);
    // The middleware already checked it is audio/*; forward it verbatim (codecs parameter included).
    const ct = (c.req.header('content-type') ?? '').trim();
    return c.json(await voice.forward(bytes, ct, c.req.raw.signal, board));
  });

  // --- agent progress ------------------------------------------------------------
  // The agent service reports {run, status, by, text?}; the browser follows it over SSE.

  app.post('/api/agent/event', async (c) => {
    const body = await readJson(c);
    if (!isObj(body)) bad('body must be an object');
    const { run, status, by, text } = body as Record<string, unknown>;
    if (typeof run !== 'string' || !AGENT_RUN_PATTERN.test(run)) bad('run is required (letters, digits, - and _, max 64)');
    if (typeof status !== 'string' || !AGENT_STATUSES.includes(status as AgentStatus)) bad(`status must be one of ${AGENT_STATUSES.join(', ')}`);
    if (typeof by !== 'string' || !ACTOR_PATTERN.test(by)) bad('by is required (lowercase name, e.g. claude)');
    if (text !== undefined && typeof text !== 'string') bad('text must be a string');
    const t = typeof text === 'string' ? text.trim().slice(0, AGENT_TEXT_MAX) : '';
    bus.emit({ kind: 'agent', id: '*', agent: { run: run as string, status: status as AgentStatus, by: by as string, ...(t ? { text: t } : {}) } });
    return c.json({ ok: true });
  });

  // --- preview ---------------------------------------------------------------

  app.get('/api/preview', async (c) => {
    const url = c.req.query('url');
    if (!url) bad('url query parameter is required');
    if (!isHttpUrl(url)) bad('url must be an absolute http(s) URL');
    return c.json(await preview(url as string, selfOrigin(c)));
  });

  // --- items ---------------------------------------------------------------

  const rowWidget = (id: string) => {
    const w = mustGet(id);
    if (!isRowWidgetType(w.type)) bad(`widget type "${w.type}" has no items (only ${ROW_WIDGET_TYPES.join(', ')})`);
    const items = ((w.data as unknown as Obj).items as AnyItem[] | undefined) ?? [];
    return { w, type: w.type as RowWidgetType, items };
  };

  const saveItems = (w: Widget, items: AnyItem[]) => {
    const widget = { ...w, data: { ...(w.data as unknown as Obj), items }, updatedAt: now() } as Widget;
    store.update(widget);
    emit({ kind: 'widget', id: w.id, board: w.board });
  };

  const itemIndex = (items: AnyItem[], itemId: string): number => {
    if (!ITEM_ID_PATTERN.test(itemId)) bad(`invalid item id: ${itemId}`);
    const i = items.findIndex((it) => it.id === itemId);
    if (i < 0) throw new HttpError(404, `item not found: ${itemId}`);
    return i;
  };

  app.post('/api/widgets/:id/items', async (c) => {
    const body = await readJson(c);
    const { w, type, items } = rowWidget(c.req.param('id'));
    const item = buildItem(type, body, newItemId(new Set(items.map((i) => i.id))));
    saveItems(w, [...items, item]);
    return c.json(item, 201);
  });

  app.patch('/api/widgets/:id/items/:itemId', async (c) => {
    const body = await readJson(c);
    const { w, type, items } = rowWidget(c.req.param('id'));
    const i = itemIndex(items, c.req.param('itemId'));
    const item = patchItem(type, items[i], body);
    const next = [...items];
    next[i] = item;
    saveItems(w, next);
    return c.json(item);
  });

  app.delete('/api/widgets/:id/items/:itemId', (c) => {
    const { w, items } = rowWidget(c.req.param('id'));
    const i = itemIndex(items, c.req.param('itemId'));
    saveItems(
      w,
      items.filter((_, j) => j !== i),
    );
    return c.json({ ok: true });
  });

  // --- SSE -----------------------------------------------------------------

  app.get('/api/events', (c) => {
    const enc = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        let closed = false;
        const send = (s: string) => {
          if (closed) return;
          try {
            ctrl.enqueue(enc.encode(s));
          } catch {
            cleanup();
          }
        };
        const unsub = bus.subscribe((e) => send(`event: ${SSE_EVENT_NAME}\ndata: ${JSON.stringify(e)}\n\n`));
        const timer = setInterval(() => send(': ping\n\n'), heartbeatMs);
        timer.unref?.();
        cleanup = () => {
          if (closed) return;
          closed = true;
          unsub();
          clearInterval(timer);
          try {
            ctrl.close();
          } catch {
            /* already closed */
          }
        };
        c.req.raw.signal?.addEventListener('abort', () => cleanup(), { once: true });
        send('retry: 3000\n: connected\n\n');
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  // --- static web/dist with SPA fallback ----------------------------------

  app.get('*', (c) => {
    const path = c.req.path;
    if (path === '/api' || path.startsWith('/api/')) return c.json({ error: `not found: GET ${path}` }, 404);
    const indexFile = join(webDist, 'index.html');
    if (!existsSync(indexFile)) {
      return c.text('adash: web/dist not built. Run `pnpm build`, or use `pnpm dev:web`. API is at /api.', 404);
    }
    let rel: string;
    try {
      rel = decodeURIComponent(path);
    } catch {
      rel = '/';
    }
    const file = resolve(webDist, '.' + rel);
    if (file.startsWith(webDist + sep) && existsSync(file) && statSync(file).isFile()) {
      const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
      const immutable = file.startsWith(join(webDist, 'assets') + sep);
      return c.body(readFileSync(file), 200, {
        'Content-Type': type,
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
    }
    return c.body(readFileSync(indexFile), 200, {
      'Content-Type': MIME['.html'],
      'Cache-Control': 'no-cache',
    });
  });

  return { app, store, bus, close: () => store.close() };
}

export type AdashApp = ReturnType<typeof createApp>;
