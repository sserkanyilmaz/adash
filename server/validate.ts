import { randomBytes } from 'node:crypto';
import { isSafeImageSrc, safeHttpUrl, safeImageSrc } from '../shared/embed';
import {
  CANVAS_COLORS,
  CHART_KINDS,
  CUSTOM_STATE_MAX_BYTES,
  COORD_ABS_MAX,
  Z_ABS_MAX,
  DEFAULT_CONFIG,
  DEFAULT_DATA,
  IMAGE_FITS,
  ITEM_ID_LENGTH,
  ITEM_ID_PATTERN,
  MIN_SIZES,
  formatShortDate,
  isCanvasColor,
  type AnyItem,
  type ChartItem,
  type LogItem,
  type RowWidgetType,
  type TableCell,
  type TableItem,
  type TodoItem,
  type WidgetType,
} from '../shared/types';

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}

export const bad = (msg: string): never => {
  throw new HttpError(400, msg);
};

export type Obj = Record<string, unknown>;

export function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function requireObj(v: unknown, what = 'body'): Obj {
  if (!isObj(v)) bad(`${what} must be a JSON object`);
  return v as Obj;
}

const NUMERIC_RE = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** number or numeric string -> finite number; anything else -> undefined. */
export function coerceNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const s = v.trim();
    if (NUMERIC_RE.test(s)) {
      const n = Number(s);
      return Number.isFinite(n) ? n : undefined;
    }
  }
  return undefined;
}

export function requireNumber(v: unknown, field: string): number {
  const n = coerceNumber(v);
  if (n === undefined) bad(`${field} must be a number`);
  return n as number;
}

/** Integer: coerced, rounded, clamped to [min, max]. */
export function clampInt(v: unknown, field: string, min: number, max: number): number {
  const n = requireNumber(v, field);
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** World-space coordinate (x, y): any integer, clamped to +-COORD_ABS_MAX. */
export function coordInt(v: unknown, field: string): number {
  return clampInt(v, field, -COORD_ABS_MAX, COORD_ABS_MAX);
}

/** Stacking order: any integer, clamped to +-Z_ABS_MAX. */
export function zInt(v: unknown, field: string): number {
  return clampInt(v, field, -Z_ABS_MAX, Z_ABS_MAX);
}

/** Width/height in pixels, raised to the type's minimum size. */
export function sizeInt(v: unknown, field: 'w' | 'h' | `${string}.w` | `${string}.h`, type: WidgetType): number {
  const min = MIN_SIZES[type][field.endsWith('w') ? 'w' : 'h'];
  return clampInt(v, field, min, COORD_ABS_MAX);
}

export function requireString(v: unknown, field: string, opts: { allowNumber?: boolean; max?: number } = {}): string {
  let s: string;
  if (typeof v === 'string') s = v;
  else if (opts.allowNumber && typeof v === 'number' && Number.isFinite(v)) s = String(v);
  else return bad(`${field} must be a string`);
  if (opts.max !== undefined && s.length > opts.max) bad(`${field} is too long (max ${opts.max})`);
  return s;
}

export function coerceBool(v: unknown, field: string): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1 || v === '1') return true;
  if (v === 'false' || v === 0 || v === '0') return false;
  return bad(`${field} must be a boolean`);
}

export function requireTitle(v: unknown): string {
  const t = requireString(v, 'title', { allowNumber: true, max: 200 }).trim();
  if (!t) bad('title must not be empty');
  return t;
}

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

const TR_MAP: Record<string, string> = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

export function slugify(title: string, fallback = 'widget'): string {
  const s = title
    .replace(/[çÇğĞıIİöÖşŞüÜ]/g, (ch) => TR_MAP[ch] ?? ch)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, 64).replace(/-+$/g, '') || fallback;
}

/** Slug from title, suffixed -2, -3, ... until `taken` returns false. Always <= 64 chars. */
export function uniqueSlug(title: string, taken: (id: string) => boolean, fallback = 'widget'): string {
  const base = slugify(title, fallback);
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const head = base.slice(0, 64 - suffix.length).replace(/-+$/g, '') || fallback;
    const candidate = head + suffix;
    if (!taken(candidate)) return candidate;
  }
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export function newItemId(existing: Set<string>): string {
  for (;;) {
    const id = randomBytes(12).toString('base64url').slice(0, ITEM_ID_LENGTH);
    if (!existing.has(id)) return id;
  }
}

function normalizeCells(v: unknown, field = 'cells'): Record<string, TableCell> {
  const o = requireObj(v, field);
  const out: Record<string, TableCell> = {};
  for (const [k, val] of Object.entries(o)) {
    if (typeof val === 'string') out[k] = val;
    else if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
    else if (typeof val === 'boolean') out[k] = String(val);
    else bad(`${field}.${k} must be a string or number`);
  }
  return out;
}

/** Validate + coerce a new item (POST /items or data.items entry). id is assigned by the caller. */
export function buildItem(type: RowWidgetType, raw: unknown, id: string): AnyItem {
  const b = requireObj(raw, 'item');
  if (type === 'log') {
    const item: LogItem = {
      id,
      date:
        b.date === undefined || b.date === null || b.date === ''
          ? formatShortDate(new Date())
          : requireString(b.date, 'date', { allowNumber: true, max: 100 }),
      label: b.label === undefined ? '' : requireString(b.label, 'label', { allowNumber: true, max: 500 }),
    };
    if (b.amount !== undefined && b.amount !== null && b.amount !== '') item.amount = requireNumber(b.amount, 'amount');
    if (b.note !== undefined && b.note !== null) item.note = requireString(b.note, 'note', { allowNumber: true, max: 5000 });
    return item;
  }
  if (type === 'chart') {
    if (b.x === undefined) bad('x is required');
    if (b.y === undefined) bad('y is required');
    const item: ChartItem = {
      id,
      x: requireString(b.x, 'x', { allowNumber: true, max: 200 }),
      y: requireNumber(b.y, 'y'),
    };
    return item;
  }
  if (type === 'todo') {
    if (b.text === undefined || b.text === null) bad('text is required');
    const item: TodoItem = {
      id,
      text: requireString(b.text, 'text', { allowNumber: true, max: 2000 }),
      done: b.done === undefined || b.done === null ? false : coerceBool(b.done, 'done'),
    };
    return item;
  }
  const item: TableItem = { id, cells: b.cells === undefined ? {} : normalizeCells(b.cells) };
  return item;
}

/** Apply a PATCH body to an existing item, returning the new item. */
export function patchItem(type: RowWidgetType, existing: AnyItem, raw: unknown): AnyItem {
  const b = requireObj(raw, 'body');
  if (type === 'log') {
    const item = { ...(existing as LogItem) };
    if (b.label !== undefined) item.label = requireString(b.label, 'label', { allowNumber: true, max: 500 });
    if (b.date !== undefined) item.date = requireString(b.date, 'date', { allowNumber: true, max: 100 });
    if (b.amount === null || b.amount === '') delete item.amount;
    else if (b.amount !== undefined) item.amount = requireNumber(b.amount, 'amount');
    if (b.note === null) delete item.note;
    else if (b.note !== undefined) item.note = requireString(b.note, 'note', { allowNumber: true, max: 5000 });
    return item;
  }
  if (type === 'chart') {
    const item = { ...(existing as ChartItem) };
    if (b.x !== undefined) item.x = requireString(b.x, 'x', { allowNumber: true, max: 200 });
    if (b.y !== undefined) item.y = requireNumber(b.y, 'y');
    return item;
  }
  if (type === 'todo') {
    const item = { ...(existing as TodoItem) };
    if (b.text !== undefined) item.text = requireString(b.text, 'text', { allowNumber: true, max: 2000 });
    if (b.done !== undefined) item.done = coerceBool(b.done, 'done');
    return item;
  }
  const item = { ...(existing as TableItem), cells: { ...(existing as TableItem).cells } };
  if (b.cells !== undefined) {
    const c = requireObj(b.cells, 'cells');
    const removed = Object.keys(c).filter((k) => c[k] === null);
    const rest = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null));
    Object.assign(item.cells, normalizeCells(rest));
    for (const k of removed) delete item.cells[k];
  }
  return item;
}

function normalizeItems(type: RowWidgetType, v: unknown): AnyItem[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) bad('data.items must be an array');
  const seen = new Set<string>();
  const out: AnyItem[] = [];
  for (const raw of v as unknown[]) {
    const o = requireObj(raw, 'data.items[]');
    let id = typeof o.id === 'string' && ITEM_ID_PATTERN.test(o.id) && !seen.has(o.id) ? o.id : '';
    if (!id) id = newItemId(seen);
    seen.add(id);
    out.push(buildItem(type, o, id));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Config / data
// ---------------------------------------------------------------------------

/** Shallow merge where `null` deletes a key. */
export function shallowMerge(base: Obj, patch: Obj): Obj {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

export function normalizeConfig(type: WidgetType, cfg: Obj): Obj {
  const c: Obj = { ...cfg };
  if (type === 'log') {
    if (c.unit !== undefined) c.unit = requireString(c.unit, 'config.unit', { max: 20 });
    if (c.showTotal !== undefined) c.showTotal = coerceBool(c.showTotal, 'config.showTotal');
    if (c.showChart !== undefined) c.showChart = coerceBool(c.showChart, 'config.showChart');
  } else if (type === 'chart') {
    if (c.kind === undefined) c.kind = DEFAULT_CONFIG.chart.kind;
    if (!(CHART_KINDS as readonly unknown[]).includes(c.kind)) bad(`config.kind must be one of ${CHART_KINDS.join(', ')}`);
    if (c.unit !== undefined) c.unit = requireString(c.unit, 'config.unit', { max: 20 });
  } else if (type === 'table') {
    let cols = c.columns ?? [];
    if (typeof cols === 'string') cols = cols.split(',').map((s) => s.trim()).filter(Boolean);
    if (!Array.isArray(cols)) bad('config.columns must be an array of strings');
    c.columns = (cols as unknown[]).map((col) => requireString(col, 'config.columns[]', { allowNumber: true, max: 100 }));
  }
  return c;
}

export function normalizeData(type: WidgetType, data: Obj): Obj {
  const d: Obj = { ...data };
  switch (type) {
    case 'log':
    case 'chart':
    case 'table':
    case 'todo':
      d.items = normalizeItems(type, d.items);
      break;
    case 'stat': {
      const v = d.value;
      if (v === undefined) d.value = DEFAULT_DATA.stat.value;
      else if (typeof v === 'number') d.value = Number.isFinite(v) ? v : bad('data.value must be finite');
      else if (typeof v === 'string') {
        // Only turn a string into a number when nothing is lost: "1200" -> 1200,
        // but "007" and "3.350" stay strings (they would not round-trip).
        const n = coerceNumber(v);
        d.value = n !== undefined && String(n) === v.trim() ? n : v;
      }
      else bad('data.value must be a number or string');
      if (d.label !== undefined) d.label = requireString(d.label, 'data.label', { allowNumber: true, max: 200 });
      if (d.unit !== undefined) d.unit = requireString(d.unit, 'data.unit', { max: 20 });
      if (d.delta !== undefined) d.delta = requireNumber(d.delta, 'data.delta');
      break;
    }
    case 'note':
      d.text = d.text === undefined ? '' : requireString(d.text, 'data.text', { allowNumber: true });
      break;
    case 'custom':
      d.html = d.html === undefined ? '' : requireString(d.html, 'data.html');
      if (d.js !== undefined) d.js = requireString(d.js, 'data.js');
      if (d.state !== undefined) d.state = customState(d.state);
      break;
    case 'image':
      d.src = imageSrc(d.src, 'data.src');
      optString(d, 'caption', 'data.caption', 2000);
      if (d.fit !== undefined && !(IMAGE_FITS as readonly unknown[]).includes(d.fit)) {
        bad(`data.fit must be one of ${IMAGE_FITS.join(', ')}`);
      }
      break;
    case 'embed':
    case 'web':
      d.url = httpUrlOrEmpty(d.url, 'data.url');
      break;
    case 'link':
      d.url = httpUrlOrEmpty(d.url, 'data.url');
      optString(d, 'title', 'data.title', 500);
      optString(d, 'description', 'data.description', 2000);
      if (d.image !== undefined) {
        const img = imageSrc(d.image, 'data.image');
        if (img === '') delete d.image;
        else d.image = img;
      }
      break;
    case 'sticky':
      d.text = d.text === undefined ? '' : requireString(d.text, 'data.text', { allowNumber: true });
      color(d);
      break;
    case 'frame':
      color(d);
      break;
  }
  return d;
}

/** custom data.state: a plain JSON object of at most CUSTOM_STATE_MAX_BYTES (UTF-8 bytes of its JSON). */
export function customState(v: unknown): Obj {
  if (!isObj(v)) return bad('data.state must be a JSON object');
  const bytes = Buffer.byteLength(JSON.stringify(v), 'utf8');
  if (bytes > CUSTOM_STATE_MAX_BYTES) {
    throw new HttpError(413, `data.state is too large (${bytes} bytes, max ${CUSTOM_STATE_MAX_BYTES})`);
  }
  return v;
}

const MAX_URL = 4096;

/** "" (not set yet) or an absolute http(s) URL, returned normalized. Rejects javascript:, data:, file:, relative. */
export function httpUrlOrEmpty(v: unknown, field: string): string {
  if (v === undefined) return '';
  const s = requireString(v, field, { max: MAX_URL }).trim();
  if (s === '') return '';
  const u = safeHttpUrl(s);
  if (!u) return bad(`${field} must be an http(s) URL`);
  return u;
}

/** "" or an http(s) URL or "/uploads/<name>". */
export function imageSrc(v: unknown, field: string): string {
  if (v === undefined) return '';
  const s = requireString(v, field, { max: MAX_URL }).trim();
  if (s === '') return '';
  if (!isSafeImageSrc(s)) return bad(`${field} must be an http(s) URL or /uploads/<name>`);
  return safeImageSrc(s) as string;
}

function optString(d: Obj, key: string, field: string, max: number): void {
  if (d[key] !== undefined) d[key] = requireString(d[key], field, { allowNumber: true, max });
}

function color(d: Obj): void {
  if (d.color !== undefined && !isCanvasColor(d.color)) bad(`data.color must be one of ${CANVAS_COLORS.join(', ')}`);
}
