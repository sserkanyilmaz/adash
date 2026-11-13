/**
 * Wire protocol between a live JS card (sandboxed iframe, opaque origin) and the
 * board. Every message carries `__adash: 1`. Pure: no DOM, no React.
 *
 * card -> board  {kind:'req', id, op, args, echo?} a window.adash call (echo: made inside a self:true change callback)
 *                {kind:'log', level, text}         console line
 *                {kind:'error', message, line?}    uncaught error / unhandled rejection
 * board -> card  {kind:'res', id, ok, value|error} answer to a req
 *                {kind:'event', event, payload}    change / resize / theme
 *                {kind:'self', self}               new self snapshot (title/size/theme)
 */
import { WIDGET_TYPES, type WidgetType } from '../../../../shared/types';

export const MSG_TAG = '__adash';

export type Theme = 'light' | 'dark';

export interface CardSelf {
  id: string;
  title: string;
  w: number;
  h: number;
  theme: Theme;
}

/** Ops that change the board and count toward the per-card write limit. */
export const WRITE_OPS = ['create', 'update', 'remove', 'addItem', 'updateItem', 'removeItem'] as const;
export const READ_OPS = ['list', 'get', 'state.get'] as const;
export const STATE_WRITE_OPS = ['state.set', 'state.merge'] as const;
export type WriteOp = (typeof WRITE_OPS)[number];
export type Op = WriteOp | (typeof READ_OPS)[number] | (typeof STATE_WRITE_OPS)[number];
const ALL_OPS: readonly string[] = [...WRITE_OPS, ...READ_OPS, ...STATE_WRITE_OPS];

export type Json = Record<string, unknown>;

export type SdkRequest =
  | { op: 'list' }
  | { op: 'get'; id: string }
  | { op: 'create'; body: Json & { type: WidgetType; title: string } }
  | { op: 'update'; id: string; body: Json }
  | { op: 'remove'; id: string }
  | { op: 'addItem'; id: string; item: Json }
  | { op: 'updateItem'; id: string; itemId: string; patch: Json }
  | { op: 'removeItem'; id: string; itemId: string }
  | { op: 'state.get' }
  | { op: 'state.set'; state: Json }
  | { op: 'state.merge'; patch: Json };

export interface RawRequest {
  reqId: number;
  op: string;
  args: unknown;
  /** Sent from inside an on('change') callback for an echo of the card's own write (self:true). */
  echo: boolean;
}

export type Parsed = { ok: true; req: SdkRequest } | { ok: false; error: string };

export function isPlainObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && Object.prototype.toString.call(v) === '[object Object]';
}

const WIDGET_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CREATE_KEYS = new Set(['type', 'title', 'x', 'y', 'w', 'h', 'z', 'config', 'data', 'id']);
const UPDATE_KEYS = new Set(['title', 'x', 'y', 'w', 'h', 'z', 'config', 'data']);
const NUM_KEYS = ['x', 'y', 'w', 'h', 'z'];

/** The envelope of a card message, or null when it is not one of ours. */
export function envelope(data: unknown): { kind: string; msg: Json } | null {
  if (!isPlainObject(data) || data[MSG_TAG] !== 1 || typeof data.kind !== 'string') return null;
  return { kind: data.kind, msg: data };
}

/** Pulls {reqId, op, args} out of a req message; null when malformed (no id to answer to). */
export function rawRequest(msg: Json): RawRequest | null {
  const id = msg.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) return null;
  return { reqId: id, op: typeof msg.op === 'string' ? msg.op : '', args: msg.args, echo: msg.echo === true };
}

function widgetId(v: unknown, what = 'id'): string {
  if (typeof v !== 'string' || !WIDGET_ID_RE.test(v)) throw new Error(`${what} must be a widget id string ([a-z0-9-], 1-64 chars)`);
  return v;
}

function itemId(v: unknown): string {
  if (typeof v !== 'string' || !ITEM_ID_RE.test(v)) throw new Error('itemId must be an item id string');
  return v;
}

function obj(v: unknown, what: string): Json {
  if (!isPlainObject(v)) throw new Error(`${what} must be a plain object`);
  return v;
}

function onlyKeys(o: Json, allowed: Set<string>, what: string): void {
  for (const k of Object.keys(o)) if (!allowed.has(k)) throw new Error(`${what}: unknown field "${k}" (allowed: ${[...allowed].join(', ')})`);
  for (const k of NUM_KEYS) {
    if (o[k] !== undefined && (typeof o[k] !== 'number' || !Number.isFinite(o[k]))) throw new Error(`${what}.${k} must be a finite number`);
  }
  if (o.title !== undefined && (typeof o.title !== 'string' || !o.title.trim())) throw new Error(`${what}.title must be a non-empty string`);
  if (o.config !== undefined) obj(o.config, `${what}.config`);
  if (o.data !== undefined) obj(o.data, `${what}.data`);
}

/** Validates the shape of one request. Content rules (data fields, sizes) stay with the server. */
export function parseRequest(op: string, args: unknown): Parsed {
  try {
    if (!ALL_OPS.includes(op)) throw new Error(`unknown operation "${op}"`);
    if (!Array.isArray(args)) throw new Error('args must be an array');
    const a = args as unknown[];
    const arity = (n: number) => {
      if (a.length > n) throw new Error(`adash.${op} takes ${n} argument${n === 1 ? '' : 's'}, got ${a.length}`);
    };
    switch (op as Op) {
      case 'list':
      case 'state.get':
        arity(0);
        return { ok: true, req: { op: op as 'list' | 'state.get' } };
      case 'get':
        arity(1);
        return { ok: true, req: { op: 'get', id: widgetId(a[0]) } };
      case 'remove':
        arity(1);
        return { ok: true, req: { op: 'remove', id: widgetId(a[0]) } };
      case 'create': {
        arity(1);
        const body = obj(a[0], 'create(body)');
        onlyKeys(body, CREATE_KEYS, 'create');
        if (!(WIDGET_TYPES as readonly unknown[]).includes(body.type)) throw new Error(`create.type must be one of ${WIDGET_TYPES.join(', ')}`);
        if (typeof body.title !== 'string') throw new Error('create.title is required');
        if (body.id !== undefined) widgetId(body.id, 'create.id');
        return { ok: true, req: { op: 'create', body: body as Json & { type: WidgetType; title: string } } };
      }
      case 'update': {
        arity(2);
        const id = widgetId(a[0]);
        const body = obj(a[1], 'update(id, patch)');
        onlyKeys(body, UPDATE_KEYS, 'update');
        if (Object.keys(body).length === 0) throw new Error('update: nothing to change');
        return { ok: true, req: { op: 'update', id, body } };
      }
      case 'addItem':
        arity(2);
        return { ok: true, req: { op: 'addItem', id: widgetId(a[0]), item: obj(a[1], 'addItem(id, item)') } };
      case 'updateItem':
        arity(3);
        return { ok: true, req: { op: 'updateItem', id: widgetId(a[0]), itemId: itemId(a[1]), patch: obj(a[2], 'updateItem(id, itemId, patch)') } };
      case 'removeItem':
        arity(2);
        return { ok: true, req: { op: 'removeItem', id: widgetId(a[0]), itemId: itemId(a[1]) } };
      case 'state.set':
        arity(1);
        return { ok: true, req: { op: 'state.set', state: obj(a[0], 'state.set(obj)') } };
      case 'state.merge':
        arity(1);
        return { ok: true, req: { op: 'state.merge', patch: obj(a[0], 'state.merge(patch)') } };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: false, error: `unknown operation "${op}"` };
}

export function isWriteOp(op: string): op is WriteOp {
  return (WRITE_OPS as readonly string[]).includes(op);
}

/** UTF-8 byte length of the JSON of a value. */
export function jsonBytes(v: unknown): number {
  return new TextEncoder().encode(JSON.stringify(v)).length;
}

/** Shallow merge where null deletes a key (same rule as PATCH data). */
export function mergeState(base: Json, patch: Json): Json {
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}
