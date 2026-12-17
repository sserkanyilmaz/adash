/**
 * adash shared contract (see docs/SPEC.md, extended and overridden by docs/SPEC-v2.md).
 *
 * This file is the ONLY coupling point between the server, web and CLI lanes.
 * Server and web import it directly; the CLI (plain .mjs) mirrors the wire
 * shapes documented here. Keep it free of runtime dependencies.
 *
 * Conventions:
 * - "Wire" types describe JSON exactly as it crosses HTTP.
 * - `*Input` types are what clients may SEND (looser: numbers may arrive as
 *   numeric strings and are coerced by the server). Stored/returned shapes are
 *   always the strict, coerced form.
 *
 * v2: x, y, w, h are PIXELS in world space (ints, x/y may be negative) and every
 * widget has an int `z` (stacking order, higher = in front).
 */

// ---------------------------------------------------------------------------
// Widget types
// ---------------------------------------------------------------------------

export const WIDGET_TYPES = [
  'log',
  'stat',
  'chart',
  'note',
  'table',
  'custom',
  'image',
  'embed',
  'web',
  'link',
  'todo',
  'sticky',
  'frame',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** Widget types whose rows live in `data.items` and accept /items endpoints. */
export const ROW_WIDGET_TYPES = ['log', 'chart', 'table', 'todo'] as const;
export type RowWidgetType = (typeof ROW_WIDGET_TYPES)[number];

/** Add-menu groups (Turkish labels are the group keys themselves). */
export const WIDGET_GROUPS = ['Veri', 'Medya', 'Plan'] as const;
export type WidgetGroup = (typeof WIDGET_GROUPS)[number];

export const WIDGET_GROUP_OF: Readonly<Record<WidgetType, WidgetGroup>> = {
  log: 'Veri',
  stat: 'Veri',
  chart: 'Veri',
  table: 'Veri',
  custom: 'Veri',
  image: 'Medya',
  embed: 'Medya',
  web: 'Medya',
  link: 'Medya',
  note: 'Plan',
  todo: 'Plan',
  sticky: 'Plan',
  frame: 'Plan',
};

/** Turkish display names for the add menu and CLI output. */
export const WIDGET_TYPE_NAMES_TR: Readonly<Record<WidgetType, string>> = {
  log: 'Kayıt Defteri',
  stat: 'Sayı',
  chart: 'Grafik',
  note: 'Not',
  table: 'Tablo',
  custom: 'Özel (HTML)',
  image: 'Fotoğraf',
  embed: 'Video / Müzik',
  web: 'Web Sayfası',
  link: 'Bağlantı',
  todo: 'Yapılacaklar',
  sticky: 'Yapışkan Not',
  frame: 'Çerçeve',
};

export function isWidgetType(v: unknown): v is WidgetType {
  return typeof v === 'string' && (WIDGET_TYPES as readonly string[]).includes(v);
}

export function isRowWidgetType(v: unknown): v is RowWidgetType {
  return typeof v === 'string' && (ROW_WIDGET_TYPES as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// Canvas geometry (pixels)
// ---------------------------------------------------------------------------

export interface PixelSize {
  w: number;
  h: number;
}
/** @deprecated v1 name; same shape as PixelSize. Values are pixels in v2. */
export type GridSize = PixelSize;

/** Default size (pixels) used when POST /api/widgets omits w/h. */
export const DEFAULT_SIZES: Readonly<Record<WidgetType, Readonly<PixelSize>>> = {
  stat: { w: 300, h: 200 },
  note: { w: 320, h: 220 },
  log: { w: 420, h: 440 },
  chart: { w: 640, h: 320 },
  table: { w: 640, h: 420 },
  custom: { w: 420, h: 320 },
  image: { w: 320, h: 240 },
  embed: { w: 480, h: 300 },
  web: { w: 720, h: 520 },
  link: { w: 340, h: 120 },
  todo: { w: 300, h: 360 },
  sticky: { w: 220, h: 220 },
  frame: { w: 900, h: 600 },
};

/** Default embed size per provider (embed widgets whose URL is Spotify start smaller). */
export const EMBED_DEFAULT_SIZES: Readonly<Record<'youtube' | 'spotify', Readonly<PixelSize>>> = {
  youtube: { w: 480, h: 300 },
  spotify: { w: 420, h: 152 },
};

export const MIN_SIZE: Readonly<PixelSize> = { w: 120, h: 80 };
export const MIN_SIZE_SMALL: Readonly<PixelSize> = { w: 60, h: 60 };

/** Minimum size per type: frame/sticky/image 60x60, everything else 120x80. Server clamps w/h up to this. */
export const MIN_SIZES: Readonly<Record<WidgetType, Readonly<PixelSize>>> = {
  stat: MIN_SIZE,
  note: MIN_SIZE,
  log: MIN_SIZE,
  chart: MIN_SIZE,
  table: MIN_SIZE,
  custom: MIN_SIZE,
  image: MIN_SIZE_SMALL,
  embed: MIN_SIZE,
  web: MIN_SIZE,
  link: MIN_SIZE,
  todo: MIN_SIZE,
  sticky: MIN_SIZE_SMALL,
  frame: MIN_SIZE_SMALL,
};

/**
 * Sanity bound for |x|, |y|, w, h, |z| (the board is "infinite"; this only keeps
 * values inside safe integers / sane SQLite ints). Server clamps to it.
 */
export const COORD_ABS_MAX = 10_000_000;

/**
 * Bound for |z|. Much smaller than COORD_ABS_MAX: when auto-placement would
 * push z past it, the server renumbers every widget's z by rank (order kept),
 * so "bring to front" never saturates.
 */
export const Z_ABS_MAX = 1_000_000;

/** Gap (px) between the existing bounding box and an auto-placed widget. */
export const PLACEMENT_GAP = 24;
/** Client snap grid (px); Alt disables snapping. */
export const SNAP_PX = 8;
export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 3;

/** v1 grid -> v2 pixel migration constants: x*110, y*110, w*110-14, h*110-14. */
export const V1_CELL_PX = 110;
export const V1_GAP_PX = 14;

/** Pure form of the v1 -> v2 coordinate migration (the server does the same in SQL). */
export function v1GridToPixels(g: { x: number; y: number; w: number; h: number }): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  return {
    x: g.x * V1_CELL_PX,
    y: g.y * V1_CELL_PX,
    w: g.w * V1_CELL_PX - V1_GAP_PX,
    h: g.h * V1_CELL_PX - V1_GAP_PX,
  };
}

// ---------------------------------------------------------------------------
// Misc constants
// ---------------------------------------------------------------------------

/**
 * Widget id: lowercase slug. Generated from the title when not given
 * (Turkish chars transliterated: ç→c ğ→g ı→i İ→i ö→o ş→s ü→u), and made unique
 * by suffixing "-2", "-3", ... on collision. Max 64 chars.
 */
export const WIDGET_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** Item id: short random token generated by the server (clients never choose it). */
export const ITEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
export const ITEM_ID_LENGTH = 8;

export const DEFAULT_PORT = 4321;
export const DEFAULT_DB_PATH = './data/adash.db';
export const DEFAULT_CLI_URL = 'http://localhost:4321';
/** Max accepted JSON request body (bytes). Larger bodies -> 413 {error}. Uploads have UPLOAD_MAX_BYTES, voice VOICE_MAX_BYTES. */
export const BODY_LIMIT_BYTES = 1024 * 1024;

export const SSE_EVENT_NAME = 'change';
export const SSE_HEARTBEAT_MS = 25_000;

/** Turkish month names, used for the default log item date "D MMMM" (e.g. "12 Kasım"). */
export const TR_MONTHS = [
  'Ocak',
  'Şubat',
  'Mart',
  'Nisan',
  'Mayıs',
  'Haziran',
  'Temmuz',
  'Ağustos',
  'Eylül',
  'Ekim',
  'Kasım',
  'Aralık',
] as const;

/** Format a date as "D MMMM" in Turkish, local time. formatTrDate(new Date(2026, 10, 12)) === "12 Kasım". */
export function formatTrDate(d: Date): string {
  return `${d.getDate()} ${TR_MONTHS[d.getMonth()]}`;
}

// ---------------------------------------------------------------------------
// Primitive aliases
// ---------------------------------------------------------------------------

/** ISO 8601 timestamp, e.g. "2026-11-12T19:23:00.000Z". */
export type ISODateString = string;
export type WidgetId = string;
export type ItemId = string;

/** A config/data object with no defined fields. Extra keys are preserved but ignored by the UI. */
export type EmptyShape = Record<string, never>;

// ---------------------------------------------------------------------------
// Per-type shapes (stored / returned form)
// ---------------------------------------------------------------------------

// log ------------------------------------------------------------------------
export interface LogItem {
  id: ItemId;
  /** Free text ("12 Kasım") or ISO date. Displayed verbatim. */
  date: string;
  label: string;
  /** Signed amount; negative = loss (red), positive = gain (green). */
  amount?: number;
  note?: string;
}
export interface LogConfig {
  /** Default "$". Rendered after the number: "+3.350 $". */
  unit?: string;
  /** Default true. */
  showTotal?: boolean;
  /** Default true. Cumulative sparkline of amounts in row order. */
  showChart?: boolean;
}
export interface LogData {
  /** Order = insertion order; oldest first, newest last. */
  items: LogItem[];
}

// stat -----------------------------------------------------------------------
export interface StatConfig {
  [key: string]: never;
}
export interface StatData {
  value: number | string;
  label?: string;
  /** Change indicator, e.g. +4.2 or -1. Sign decides color/arrow. */
  delta?: number;
  unit?: string;
}

// chart ----------------------------------------------------------------------
export type ChartKind = 'line' | 'bar';
export const CHART_KINDS: readonly ChartKind[] = ['line', 'bar'];
export interface ChartItem {
  id: ItemId;
  /** Category / x-axis label. */
  x: string;
  y: number;
}
export interface ChartConfig {
  /** Default "line". */
  kind?: ChartKind;
  unit?: string;
}
export interface ChartData {
  items: ChartItem[];
}

// note -----------------------------------------------------------------------
export interface NoteConfig {
  [key: string]: never;
}
export interface NoteData {
  /** Plain text / minimal markdown. Must be rendered without raw HTML injection. */
  text: string;
}

// table ----------------------------------------------------------------------
export type TableCell = string | number;
export interface TableItem {
  id: ItemId;
  /** Keyed by column name. Missing keys render empty. Keys not in config.columns are kept but not shown. */
  cells: Record<string, TableCell>;
}
export interface TableConfig {
  columns: string[];
}
export interface TableData {
  items: TableItem[];
}

// custom ---------------------------------------------------------------------
export interface CustomConfig {
  [key: string]: never;
}
export interface CustomData {
  /** Rendered ONLY in <iframe sandbox="allow-scripts" srcdoc=...>. Never allow-same-origin. */
  html: string;
  /**
   * Live JS card: when non-empty the iframe gets the SDK bootstrap (window.adash),
   * then html (or a default full-size <div id="app">), then this code as
   * <script type="module">. Runs only in the browser while the board is open.
   */
  js?: string;
  /** The card's own persisted state (window.adash.state). Plain JSON object, at most CUSTOM_STATE_MAX_BYTES. */
  state?: Record<string, unknown>;
}

/** Max size of custom data.state, measured as UTF-8 bytes of its JSON. */
export const CUSTOM_STATE_MAX_BYTES = 64 * 1024;
/** Live JS cards: at most SDK_WRITE_LIMIT write operations per SDK_WRITE_WINDOW_MS per card. */
export const SDK_WRITE_LIMIT = 30;
export const SDK_WRITE_WINDOW_MS = 10_000;
/** Every window.adash call rejects after this long without an answer. */
export const SDK_TIMEOUT_MS = 10_000;
/** All live cards on one page together: at most this many writes per SDK_WRITE_WINDOW_MS (a card spawning cards cannot multiply its budget). */
export const SDK_PAGE_WRITE_LIMIT = 60;
/** state.set / state.merge are coalesced into one PATCH after this quiet period. */
export const SDK_STATE_DEBOUNCE_MS = 400;
/** ...but a card that keeps writing still gets its state saved at least this often. */
export const SDK_STATE_MAX_WAIT_MS = 2000;
/** State saves made in reaction to the card's own change echo this many times in a row pause state writes (a loop). */
export const SDK_STATE_LOOP_MAX = 10;
/** Console drawer keeps this many lines per card. */
export const SDK_CONSOLE_LINES = 100;

// image ----------------------------------------------------------------------
export type ImageFit = 'cover' | 'contain';
export const IMAGE_FITS: readonly ImageFit[] = ['cover', 'contain'];
export interface ImageConfig {
  [key: string]: never;
}
export interface ImageData {
  /**
   * http(s) URL or a local "/uploads/<name>" path (see UPLOAD_NAME_PATTERN).
   * "" = no image yet (client shows a drop/paste placeholder).
   * Anything else (javascript:, data:, file:, relative paths) is rejected by the server.
   */
  src: string;
  caption?: string;
  /** Default "cover". */
  fit?: ImageFit;
}

// embed ----------------------------------------------------------------------
export interface EmbedConfig {
  [key: string]: never;
}
export interface EmbedData {
  /** http(s) URL. The client maps it with shared/embed.ts toEmbed(); null -> behaves like "web". "" = not set yet. */
  url: string;
}

// web ------------------------------------------------------------------------
export interface WebConfig {
  [key: string]: never;
}
export interface WebData {
  /** http(s) URL shown in a sandboxed iframe (cross-origin only) or as a link card. "" = not set yet. */
  url: string;
}

// link -----------------------------------------------------------------------
export interface LinkConfig {
  [key: string]: never;
}
export interface LinkData {
  /** http(s) URL. "" = not set yet. */
  url: string;
  title?: string;
  description?: string;
  /** http(s) image URL (usually og:image from /api/preview). */
  image?: string;
}

// todo -----------------------------------------------------------------------
export interface TodoItem {
  id: ItemId;
  text: string;
  done: boolean;
}
export interface TodoConfig {
  [key: string]: never;
}
export interface TodoData {
  /** Insertion order. */
  items: TodoItem[];
}

// sticky / frame colors --------------------------------------------------------
/** Named paper colors. Sticky defaults to "yellow". Frames use the same palette (default: no tint = "gray"). */
export const CANVAS_COLORS = ['yellow', 'pink', 'green', 'blue', 'purple', 'gray'] as const;
export type CanvasColor = (typeof CANVAS_COLORS)[number];
export const STICKY_COLORS = CANVAS_COLORS;
export type StickyColor = CanvasColor;
export const DEFAULT_STICKY_COLOR: StickyColor = 'yellow';
export const FRAME_COLORS = CANVAS_COLORS;
export type FrameColor = CanvasColor;
export const DEFAULT_FRAME_COLOR: FrameColor = 'gray';

export function isCanvasColor(v: unknown): v is CanvasColor {
  return typeof v === 'string' && (CANVAS_COLORS as readonly string[]).includes(v);
}

// sticky ---------------------------------------------------------------------
export interface StickyConfig {
  [key: string]: never;
}
export interface StickyData {
  /** Plain text (rendered as text, no markdown/HTML). */
  text: string;
  /** Default "yellow". */
  color?: StickyColor;
}

// frame ----------------------------------------------------------------------
export interface FrameConfig {
  [key: string]: never;
}
export interface FrameData {
  /** Default: DEFAULT_FRAME_COLOR. The frame's label is the widget title. */
  color?: FrameColor;
}

// ---------------------------------------------------------------------------
// Type map + Widget union
// ---------------------------------------------------------------------------

export interface WidgetShapes {
  log: { config: LogConfig; data: LogData; item: LogItem };
  stat: { config: StatConfig; data: StatData; item: never };
  chart: { config: ChartConfig; data: ChartData; item: ChartItem };
  note: { config: NoteConfig; data: NoteData; item: never };
  table: { config: TableConfig; data: TableData; item: TableItem };
  custom: { config: CustomConfig; data: CustomData; item: never };
  image: { config: ImageConfig; data: ImageData; item: never };
  embed: { config: EmbedConfig; data: EmbedData; item: never };
  web: { config: WebConfig; data: WebData; item: never };
  link: { config: LinkConfig; data: LinkData; item: never };
  todo: { config: TodoConfig; data: TodoData; item: TodoItem };
  sticky: { config: StickyConfig; data: StickyData; item: never };
  frame: { config: FrameConfig; data: FrameData; item: never };
}

export type WidgetConfig<T extends WidgetType = WidgetType> = WidgetShapes[T]['config'];
export type WidgetData<T extends WidgetType = WidgetType> = WidgetShapes[T]['data'];
export type WidgetItem<T extends RowWidgetType = RowWidgetType> = WidgetShapes[T]['item'];
export type AnyItem = LogItem | ChartItem | TableItem | TodoItem;

// ---------------------------------------------------------------------------
// Boards: independent canvases. Every widget belongs to exactly one.
// ---------------------------------------------------------------------------

/** Board slug; same shape as a widget id. */
export type BoardId = string;
/** The board every pre-boards database was migrated into; also the fallback when a request names none. */
export const DEFAULT_BOARD_ID = 'main';
export const DEFAULT_BOARD_NAME = 'Ana Pano';
export const BOARD_NAME_MAX = 40;
export const BOARDS_MAX = 50;

export interface Board {
  id: BoardId;
  name: string;
  /** Order in the switcher, 0-based. */
  pos: number;
  /** Number of widgets on it. */
  widgets: number;
  createdAt: ISODateString;
}

/** POST /api/boards -> 201 Board. id is derived from name when omitted (409 if a given id is taken). */
export interface CreateBoardBody {
  id?: BoardId;
  name: string;
}
/** PATCH /api/boards/:id -> 200 Board. */
export interface UpdateBoardBody {
  name?: string;
}

export interface WidgetBase {
  id: WidgetId;
  /** The board this widget lives on. Widget ids stay unique across all boards. */
  board: BoardId;
  title: string;
  /** World-space pixels. Integers; x/y may be negative; w/h >= MIN_SIZES[type]. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Stacking order, integer; higher = in front. Frames are usually lowest. */
  z: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

/** Discriminated union on `type`. `Widget<'log'>` narrows to the log widget. */
export type Widget<T extends WidgetType = WidgetType> = {
  [K in T]: WidgetBase & { type: K; config: WidgetConfig<K>; data: WidgetData<K> };
}[T];

export type LogWidget = Widget<'log'>;
export type StatWidget = Widget<'stat'>;
export type ChartWidget = Widget<'chart'>;
export type NoteWidget = Widget<'note'>;
export type TableWidget = Widget<'table'>;
export type CustomWidget = Widget<'custom'>;
export type ImageWidget = Widget<'image'>;
export type EmbedWidget = Widget<'embed'>;
export type WebWidget = Widget<'web'>;
export type LinkWidget = Widget<'link'>;
export type TodoWidget = Widget<'todo'>;
export type StickyWidget = Widget<'sticky'>;
export type FrameWidget = Widget<'frame'>;
export type RowWidget = Widget<RowWidgetType>;

/**
 * Config/data the server materializes on create, then shallow-merges the
 * request's config/data over it. Treat as read-only; clone before mutating.
 */
export const DEFAULT_CONFIG: { readonly [K in WidgetType]: Readonly<WidgetConfig<K>> } = {
  log: { unit: '$', showTotal: true, showChart: true },
  stat: {},
  chart: { kind: 'line' },
  note: {},
  table: { columns: [] },
  custom: {},
  image: {},
  embed: {},
  web: {},
  link: {},
  todo: {},
  sticky: {},
  frame: {},
};

export const DEFAULT_DATA: { readonly [K in WidgetType]: Readonly<WidgetData<K>> } = {
  log: { items: [] },
  stat: { value: 0 },
  chart: { items: [] },
  note: { text: '' },
  table: { items: [] },
  custom: { html: '' },
  image: { src: '' },
  embed: { url: '' },
  web: { url: '' },
  link: { url: '' },
  todo: { items: [] },
  sticky: { text: '' },
  frame: {},
};

// ---------------------------------------------------------------------------
// HTTP API bodies
// ---------------------------------------------------------------------------

/** Every 4xx/5xx response body. */
export interface ErrorResponse {
  error: string;
}
export interface OkResponse {
  ok: true;
}

/** GET /api/health */
export type HealthResponse = OkResponse;

/** Numeric input field: numbers or numeric strings ("3500", "-150", "3.5") are accepted and coerced. */
export type NumericInput = number | string;
/** Boolean input: true/false, "true"/"false", 1/0, "1"/"0" are accepted and coerced. */
export type BooleanInput = boolean | 'true' | 'false' | 0 | 1 | '0' | '1';

// Item inputs (POST /api/widgets/:id/items). `id` is always server-generated.
export interface LogItemInput {
  label: string;
  /** Optional; server defaults to formatTrDate(today). */
  date?: string;
  amount?: NumericInput;
  note?: string;
}
export interface ChartItemInput {
  x: string;
  y: NumericInput;
}
export interface TableItemInput {
  cells: Record<string, TableCell>;
}
export interface TodoItemInput {
  /** Required on POST; may be "" (a fresh row the user is about to type into). */
  text: string;
  /** Default false. */
  done?: BooleanInput;
}
export interface ItemInputShapes {
  log: LogItemInput;
  chart: ChartItemInput;
  table: TableItemInput;
  todo: TodoItemInput;
}
export type ItemInput<T extends RowWidgetType = RowWidgetType> = ItemInputShapes[T];

/**
 * PATCH /api/widgets/:id/items/:itemId body. Fields are replaced; for table,
 * `cells` is shallow-merged into the existing cells. For log, sending
 * `amount: null` or `note: null` removes that optional field.
 */
export type ItemPatch<T extends RowWidgetType = RowWidgetType> = T extends 'log'
  ? { label?: string; date?: string; amount?: NumericInput | null; note?: string | null }
  : T extends 'chart'
    ? Partial<ChartItemInput>
    : T extends 'todo'
      ? Partial<TodoItemInput>
      : Partial<TableItemInput>;

/** POST /api/widgets/:id/items -> 201 item; PATCH .../items/:itemId -> 200 item. */
export type ItemResponse<T extends RowWidgetType = RowWidgetType> = WidgetItem<T>;

/** Loose input forms of config/data accepted on create/patch (numbers may be strings). */
export interface DataInputShapes {
  log: { items?: Array<LogItemInput & { id?: ItemId }> };
  stat: { value?: NumericInput; label?: string; delta?: NumericInput; unit?: string };
  chart: { items?: Array<ChartItemInput & { id?: ItemId }> };
  note: { text?: string };
  table: { items?: Array<TableItemInput & { id?: ItemId }> };
  custom: { html?: string; js?: string | null; state?: Record<string, unknown> | null };
  image: { src?: string; caption?: string | null; fit?: ImageFit | null };
  embed: { url?: string };
  web: { url?: string };
  link: { url?: string; title?: string | null; description?: string | null; image?: string | null };
  todo: { items?: Array<TodoItemInput & { id?: ItemId }> };
  sticky: { text?: string; color?: StickyColor | null };
  frame: { color?: FrameColor | null };
}
export type DataInput<T extends WidgetType = WidgetType> = DataInputShapes[T];
export type ConfigInput<T extends WidgetType = WidgetType> = Partial<WidgetConfig<T>>;

/**
 * POST /api/widgets -> 201 Widget.
 * - id: optional slug; if given and taken -> 409 {error}; if absent, derived from title.
 * - x/y (pixels): if both absent, placed to the right of the bounding box of all
 *   existing widgets (gap PLACEMENT_GAP), top-aligned with it; first widget at 0,0.
 *   If only one is given the other defaults to the auto-placed value.
 * - w/h: default DEFAULT_SIZES[type] (embed with a Spotify URL: EMBED_DEFAULT_SIZES.spotify);
 *   clamped up to MIN_SIZES[type].
 * - z: default max z + 1 (frame: min z - 1).
 * - items supplied in data.items without ids get server-generated ids.
 */
export type CreateWidgetBody<T extends WidgetType = WidgetType> = {
  [K in T]: {
    id?: WidgetId;
    /** Target board; default: the first board. Auto-placement and default z are per board. */
    board?: BoardId;
    type: K;
    title: string;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    z?: number;
    config?: ConfigInput<K>;
    data?: DataInput<K>;
  };
}[T];

/**
 * PATCH /api/widgets/:id -> 200 Widget. `type` and `id` cannot change.
 * config and data are SHALLOW-merged over the stored objects
 * (so sending data.items replaces the whole items array).
 */
export interface UpdateWidgetBody<T extends WidgetType = WidgetType> {
  /** Moves the widget to another board (x/y kept, z = front of that board unless z is given). */
  board?: BoardId;
  title?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z?: number;
  config?: ConfigInput<T>;
  data?: DataInput<T>;
}

export type ListWidgetsResponse = Widget[];
export type GetWidgetResponse = Widget;
export type CreateWidgetResponse = Widget;
export type UpdateWidgetResponse = Widget;
export type DeleteWidgetResponse = OkResponse;

/**
 * PUT /api/layout body entry (wire form). Only given fields change.
 * Unknown ids -> 400 (whole request rejected, nothing written).
 */
export interface LayoutItemInput {
  id: WidgetId;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z?: number;
}
export type PutLayoutBody = LayoutItemInput[];
export type PutLayoutResponse = OkResponse;

/** A fully resolved geometry row (server side, after merging a LayoutItemInput over the stored widget). */
export interface LayoutEntry {
  id: WidgetId;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export type DeleteItemResponse = OkResponse;

// ---------------------------------------------------------------------------
// Uploads (POST /api/uploads, GET /uploads/<name>)
// ---------------------------------------------------------------------------

export const UPLOAD_MAX_BYTES = 15 * 1024 * 1024;

export const UPLOAD_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'] as const;
export type UploadMimeType = (typeof UPLOAD_MIME_TYPES)[number];

/** Fixed file extension per accepted type. */
export const UPLOAD_EXT: Readonly<Record<UploadMimeType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

export function isUploadMimeType(v: unknown): v is UploadMimeType {
  return typeof v === 'string' && (UPLOAD_MIME_TYPES as readonly string[]).includes(v);
}

/** Public URL prefix of stored uploads. */
export const UPLOADS_URL_PREFIX = '/uploads/';
/** Length of the hex sha256 prefix used as the stored file name. */
export const UPLOAD_HASH_HEX_LENGTH = 32;
/** Stored upload file name: <32 hex sha256 prefix>.<fixed ext>. Anything else -> 404. */
export const UPLOAD_NAME_PATTERN = /^[a-f0-9]{32}\.(png|jpg|webp|gif|avif)$/;
/** Multipart field name accepted by POST /api/uploads. */
export const UPLOAD_FORM_FIELD = 'file';

/** POST /api/uploads -> 201. */
export interface UploadResponse {
  /** "/uploads/<name>", usable directly as image data.src. */
  url: string;
  bytes: number;
  type: UploadMimeType;
}

// ---------------------------------------------------------------------------
// Voice command (GET/POST /api/voice): audio is forwarded to an external
// voice service (ADASH_VOICE_URL) that transcribes it and hands it to a bot.
// ---------------------------------------------------------------------------

/** Max accepted recording (bytes) on POST /api/voice. Larger -> 413. */
export const VOICE_MAX_BYTES = 10 * 1024 * 1024;
/** Max length of a typed message on POST /api/voice (JSON {text}). */
export const VOICE_TEXT_MAX = 2000;
/** How long the server waits for the voice service before answering 502. */
export const VOICE_TIMEOUT_MS = 120_000;
/** Types the web client records in; the server accepts any audio/* type. */
export const VOICE_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg'] as const;

/** True for a bare or parameterised audio/* media type ("audio/webm;codecs=opus"). */
export function isVoiceMimeType(v: unknown): boolean {
  return typeof v === 'string' && /^audio\/[a-z0-9][a-z0-9.+-]*\s*(;|$)/i.test(v.trim());
}

/** GET /api/voice -> 200. */
export interface VoiceInfoResponse {
  /** True when ADASH_VOICE_URL is set. */
  enabled: boolean;
  /** ADASH_HTTPS_URL: where the dashboard is reachable over https (the mic needs a secure context). */
  httpsUrl: string | null;
}

/** POST /api/voice -> 200 (the voice service's answer, passed through). */
export interface VoiceResponse {
  /** Transcript; "" when nothing was understood. */
  text: string;
  /** Whether the agent received the text. */
  delivered: boolean;
  /** Run id the agent will report under (ChangeEvent kind "agent"); absent from older voice services. */
  run?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Agent progress (POST /api/agent/event): the agent that took a voice/typed
// command (Claude Code, Codex as fallback) reports start and finish; the
// server rebroadcasts it as a ChangeEvent of kind "agent".
// ---------------------------------------------------------------------------

export type AgentStatus = 'started' | 'done' | 'failed';
export const AGENT_STATUSES: readonly AgentStatus[] = ['started', 'done', 'failed'];
/** Max length of the agent's reply text. */
export const AGENT_TEXT_MAX = 8000;
/** Run ids: what the agent service mints (letters, digits, - and _). */
export const AGENT_RUN_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface AgentEvent {
  run: string;
  status: AgentStatus;
  /** Which agent is working: "claude", "codex" (same pattern as ACTOR_PATTERN). */
  by: string;
  /** Final answer (done) or the reason (failed). */
  text?: string;
}

// ---------------------------------------------------------------------------
// Link preview (GET /api/preview?url=)
// ---------------------------------------------------------------------------

export const PREVIEW_TIMEOUT_MS = 5_000;
export const PREVIEW_MAX_BYTES = 512 * 1024;
export const PREVIEW_MAX_REDIRECTS = 3;
export const PREVIEW_CACHE_MS = 10 * 60_000;
export const PREVIEW_USER_AGENT = 'adash';

/**
 * Always 200 for a syntactically valid http(s) url (400 for a missing/invalid one).
 * On fetch failure: {url, frameable:false, error}. Never contains the fetched body.
 */
export interface PreviewResponse {
  /** Final URL after redirects (or the requested URL on failure). */
  url: string;
  title?: string;
  description?: string;
  /** Absolute http(s) URL (og:image / twitter:image), resolved against `url`. */
  image?: string;
  /** false when X-Frame-Options is DENY/SAMEORIGIN, CSP frame-ancestors excludes us, or the fetch failed. */
  frameable: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// SSE (GET /api/events)
// ---------------------------------------------------------------------------

export type ChangeKind = 'widget' | 'layout' | 'delete' | 'board' | 'agent';

/**
 * Payload of each `event: change` (JSON in the `data:` line).
 * - widget: widget `id` created or updated (incl. any item add/edit/delete).
 * - delete: widget `id` was deleted.
 * - layout: PUT /api/layout applied; `id` is "*" and `ids` lists moved widgets.
 * - board: board `id` was created, renamed or deleted (re-read GET /api/boards).
 * - agent: progress of a voice/typed command; `id` is "*", details in `agent`.
 * `board` on widget/delete events is the board the widget is on now (was on, for delete).
 * Heartbeat: an SSE comment line ": ping" every SSE_HEARTBEAT_MS.
 */
export interface ChangeEvent {
  kind: ChangeKind;
  id: WidgetId | '*';
  ids?: WidgetId[];
  board?: BoardId;
  /**
   * Who made the change, when the request named itself with the
   * `X-Adash-Actor` header (the agent's CLI sends "claude" or "codex"). Absent for the
   * web UI and plain CLI calls. The voice pill uses it to show agent progress.
   */
  actor?: string;
  /** kind "agent" only. */
  agent?: AgentEvent;
}

/** Request header naming the writer; echoed as ChangeEvent.actor. */
export const ACTOR_HEADER = 'X-Adash-Actor';
export const ACTOR_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
/** Browser-side CustomEvent fired for every SSE change (detail: ChangeEvent). */
export const CHANGE_DOM_EVENT = 'adash:change';

// ---------------------------------------------------------------------------
// GET /api/schema (self-discovery for agents)
// ---------------------------------------------------------------------------

export type FieldValueType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'number|string'
  | 'string[]'
  | 'record<string,string|number>'
  | 'items'
  /** http(s) URL (image src additionally accepts "/uploads/<name>"). */
  | 'url'
  /** Plain JSON object. */
  | 'object';

export interface FieldSpec {
  name: string;
  type: FieldValueType;
  required: boolean;
  default?: unknown;
  /** Allowed values, e.g. ["line","bar"]. */
  enum?: readonly string[];
  description: string;
}

export interface WidgetTypeSpec {
  type: WidgetType;
  nameTr: string;
  group: WidgetGroup;
  description: string;
  rowBased: boolean;
  /** Pixels. */
  defaultSize: PixelSize;
  /** Pixels. */
  minSize: PixelSize;
  config: FieldSpec[];
  data: FieldSpec[];
  /** Fields of one row in data.items (POST /items body, minus id). Only for row-based types. */
  item?: FieldSpec[];
}

export interface EndpointSpec {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  description: string;
  body?: string;
  returns: string;
}

export interface SchemaResponse {
  name: 'adash';
  version: 2;
  /** World-space coordinate model description for agents. */
  canvas: {
    units: 'px';
    /** x/y may be negative; there is no board edge. */
    infinite: true;
    /** Higher z = in front. */
    zOrder: 'higher-in-front';
    placementGap: typeof PLACEMENT_GAP;
    snap: typeof SNAP_PX;
  };
  uploads: {
    maxBytes: typeof UPLOAD_MAX_BYTES;
    types: readonly UploadMimeType[];
  };
  /** True when ADASH_TOKEN is set: non-GET /api requests need "Authorization: Bearer <token>". */
  authRequired: boolean;
  widgetTypes: WidgetTypeSpec[];
  endpoints: EndpointSpec[];
  /** window.adash: the in-browser SDK of live JS custom cards (data.js). */
  sdk: SdkSpec;
}

export interface SdkMethodSpec {
  name: string;
  signature: string;
  description: string;
}

export interface SdkSpec {
  summary: string;
  surface: SdkMethodSpec[];
  limits: {
    writesPerWindow: typeof SDK_WRITE_LIMIT;
    pageWritesPerWindow: typeof SDK_PAGE_WRITE_LIMIT;
    windowMs: typeof SDK_WRITE_WINDOW_MS;
    timeoutMs: typeof SDK_TIMEOUT_MS;
    stateMaxBytes: typeof CUSTOM_STATE_MAX_BYTES;
    stateDebounceMs: typeof SDK_STATE_DEBOUNCE_MS;
    stateMaxWaitMs: typeof SDK_STATE_MAX_WAIT_MS;
    consoleLines: typeof SDK_CONSOLE_LINES;
  };
  notes: string[];
  examples: { title: string; description: string; html?: string; js: string }[];
}
