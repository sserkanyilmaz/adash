import {
  UPLOAD_FORM_FIELD,
  UPLOAD_MAX_BYTES,
  VOICE_MAX_BYTES,
  isUploadMimeType,
  DEFAULT_BOARD_ID,
  type Board,
  type CreateWidgetBody,
  type ItemInput,
  type ItemPatch,
  type LayoutItemInput,
  type UpdateWidgetBody,
  type Widget,
  type AnyItem,
  type OkResponse,
  type PreviewResponse,
  type UploadResponse,
  type VoiceInfoResponse,
  type VoiceResponse,
} from '../../shared/types';

const TOKEN_KEY = 'adash.token';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked: token lives only for this request cycle */
  }
}

/** Picks up ?token=... once (then strips it from the address bar). */
export function adoptTokenFromUrl(): void {
  const url = new URL(window.location.href);
  const t = url.searchParams.get('token');
  if (!t) return;
  setToken(t);
  url.searchParams.delete('token');
  window.history.replaceState(null, '', url.toString());
}

/**
 * One HTTP call. `body` is JSON-encoded unless `raw` is given; a raw Blob is sent
 * as-is with its own Content-Type, FormData lets the browser set the multipart
 * boundary.
 */
/** Browsers cap the bodies of all in-flight keepalive requests at 64KB together. */
const KEEPALIVE_MAX = 60_000;

async function send<T>(
  method: string,
  path: string,
  opts: { body?: unknown; raw?: Blob | FormData; keepalive?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let payload: BodyInit | undefined;
  if (opts.raw !== undefined) {
    payload = opts.raw;
    if (opts.raw instanceof Blob && opts.raw.type) headers['Content-Type'] = opts.raw.type;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  const token = getToken();
  // /api/preview is a GET but the server asks for the token on it when auth is on.
  if (token && (method !== 'GET' || path.startsWith('/api/preview'))) headers.Authorization = `Bearer ${token}`;
  // keepalive lets the request finish when it is sent from pagehide/visibilitychange
  // (a closed tab still saves the last drag / pending delete).
  const keepalive = !!opts.keepalive && (typeof payload !== 'string' || payload.length <= KEEPALIVE_MAX);
  let res: Response;
  try {
    try {
      res = await fetch(path, { method, headers, body: payload, keepalive });
    } catch (e) {
      // Over the shared keepalive budget the browser throws at once; retry as a normal request.
      if (!keepalive || !(e instanceof TypeError)) throw e;
      res = await fetch(path, { method, headers, body: payload });
    }
  } catch {
    throw new ApiError(0, 'Sunucuya ulaşılamadı');
  }
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const msg =
      json && typeof json === 'object' && 'error' in json && typeof (json as { error: unknown }).error === 'string'
        ? (json as { error: string }).error
        : `HTTP ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return json as T;
}

function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  return send<T>(method, path, { body });
}

/**
 * POST /api/uploads. Allowed image types go up as raw bytes; a blob with an
 * unknown/empty type goes as multipart field "file" so the server's magic-byte
 * check decides. Rejects oversize files locally before sending.
 */
export function uploadImage(file: Blob): Promise<UploadResponse> {
  if (file.size > UPLOAD_MAX_BYTES) {
    return Promise.reject(new ApiError(413, `Dosya çok büyük (en fazla ${Math.round(UPLOAD_MAX_BYTES / 1024 / 1024)} MB)`));
  }
  if (isUploadMimeType(file.type)) return send<UploadResponse>('POST', '/api/uploads', { raw: file });
  const form = new FormData();
  form.append(UPLOAD_FORM_FIELD, file, file instanceof File ? file.name : 'upload');
  return send<UploadResponse>('POST', '/api/uploads', { raw: form });
}

/** GET /api/preview?url=. Always resolves for a valid http(s) url (frameable:false + error on fetch failure). */
export function fetchPreview(url: string): Promise<PreviewResponse> {
  return req<PreviewResponse>('GET', `/api/preview?url=${encodeURIComponent(url)}`);
}

/** PUT /api/layout: only the given fields of each entry change (x/y/w/h/z, pixels). */
export function saveLayout(entries: LayoutItemInput[]): Promise<OkResponse> {
  return send<OkResponse>('PUT', '/api/layout', { body: entries, keepalive: true });
}

/** POST /api/voice: the recording goes up as raw bytes under its own audio/* type. */
export function sendVoice(audio: Blob): Promise<VoiceResponse> {
  if (audio.size > VOICE_MAX_BYTES) {
    return Promise.reject(new ApiError(413, `Kayıt çok uzun (en fazla ${Math.round(VOICE_MAX_BYTES / 1024 / 1024)} MB)`));
  }
  return send<VoiceResponse>('POST', voicePath(), { raw: audio });
}

const w = (id: string) => `/api/widgets/${encodeURIComponent(id)}`;
const b = (id: string) => `/api/boards/${encodeURIComponent(id)}`;

/**
 * The board on screen. `api.list` and `api.create` are scoped to it, so every
 * caller (add menu, paste, live cards' window.adash) works on the open board
 * without knowing about boards.
 */
let activeBoard = DEFAULT_BOARD_ID;
export function setActiveBoard(id: string): void {
  activeBoard = id;
}

/** The bot is told which board the command came from. */
function voicePath(): string {
  return `/api/voice?board=${encodeURIComponent(activeBoard)}`;
}

export const api = {
  list: () => req<Widget[]>('GET', `/api/widgets?board=${encodeURIComponent(activeBoard)}`),
  get: (id: string) => req<Widget>('GET', w(id)),
  create: (body: CreateWidgetBody) => req<Widget>('POST', '/api/widgets', { board: activeBoard, ...body }),
  boards: () => req<Board[]>('GET', '/api/boards'),
  createBoard: (name: string) => req<Board>('POST', '/api/boards', { name }),
  renameBoard: (id: string, name: string) => req<Board>('PATCH', b(id), { name }),
  /** Deletes the board and every widget on it. */
  removeBoard: (id: string) => req<OkResponse>('DELETE', `${b(id)}?widgets=delete`),
  patch: (id: string, body: UpdateWidgetBody, opts?: { keepalive?: boolean }) =>
    send<Widget>('PATCH', w(id), { body, keepalive: !!opts?.keepalive }),
  remove: (id: string) => send<OkResponse>('DELETE', w(id), { keepalive: true }),
  putLayout: saveLayout,
  uploadImage,
  fetchPreview,
  voiceInfo: () => req<VoiceInfoResponse>('GET', '/api/voice'),
  voice: sendVoice,
  /** Typed message to the bot: same endpoint, JSON {text}. */
  voiceText: (text: string) => req<VoiceResponse>('POST', voicePath(), { text }),
  addItem: (id: string, input: ItemInput) => req<AnyItem>('POST', `${w(id)}/items`, input),
  patchItem: (id: string, itemId: string, patch: ItemPatch) =>
    req<AnyItem>('PATCH', `${w(id)}/items/${encodeURIComponent(itemId)}`, patch),
  deleteItem: (id: string, itemId: string) =>
    req<OkResponse>('DELETE', `${w(id)}/items/${encodeURIComponent(itemId)}`),
};
