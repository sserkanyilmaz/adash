#!/usr/bin/env node
// adash CLI: zero-dependency client for the adash HTTP API
// (agent guide: cli/README.md; contract: shared/types.ts).
// Plain ESM, runs with bare `node` (>=22), uses global fetch.
// v2: the board is an infinite free-form canvas; x, y, w, h are PIXELS (x/y may be negative), z = stacking order.

import { readFileSync, existsSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { request as httpRequest } from 'node:http';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Mirrors shared/types.ts (the CLI is plain .mjs and cannot import TS).
const WIDGET_TYPES = ['log', 'stat', 'chart', 'note', 'table', 'custom', 'image', 'embed', 'web', 'link', 'todo', 'sticky', 'frame'];
const ROW_TYPES = ['log', 'chart', 'table', 'todo'];
const TYPE_NAMES = {
  log: 'Log', stat: 'Number', chart: 'Chart', note: 'Note', table: 'Table', custom: 'Custom (HTML)',
  image: 'Photo', embed: 'Video / Music', web: 'Web Page', link: 'Link',
  todo: 'To-Do', sticky: 'Sticky Note', frame: 'Frame',
};
const CANVAS_COLORS = ['yellow', 'pink', 'green', 'blue', 'purple', 'gray'];
const IMAGE_FITS = ['cover', 'contain'];
const PLACEMENT_GAP = 24;
const UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
const DEFAULT_URL = 'http://localhost:4321';
const POS_FLAGS = ['x', 'y', 'w', 'h', 'z'];

// --------------------------------------------------------------------------
// help

const POS_HELP = '[--board board] [--x n --y n --w n --h n --z n]';

/** Per-command usage + examples; `adash <cmd> --help` prints one entry, `adash --help` prints all. */
const CMD_HELP = {
  boards: { usage: 'boards', desc: 'Boards: id, name, widget count. Each board is its own canvas; widget ids are unique across all boards.', ex: ['adash boards', 'adash boards --json'] },
  board: {
    usage: 'board new <name> [--id slug] | board rename <board> <new name> | board rm <board> [--force]',
    desc: 'Create / rename / delete a board. A board with widgets is deleted only with --force (its widgets are deleted too); the last board cannot be deleted.',
    ex: ['adash board new "School" --id school', 'adash board rename school "University"', 'adash board rm school --force'],
  },
  ls: { usage: 'ls [--board board]', desc: 'Widgets board by board: type, id, title, x,y, w×h, content + each board\'s extent and a suggested free spot. --board shows one board.', ex: ['adash ls', 'adash ls --board school', 'adash ls --json'] },
  get: { usage: 'get <widget>', desc: 'Show a widget and its rows (item ids).', ex: ['adash get profits --json'] },
  schema: { usage: 'schema', desc: 'Widget types, fields, canvas model and endpoints (for agent discovery).', ex: ['adash schema --json'] },
  new: {
    usage: `new <type> <title> [--id slug] ${POS_HELP} [--unit $] [--kind line|bar] [--columns a,b,c] [--url u] [--src s] [--caption c] [--fit cover|contain] [--text t] [--color c] [--js file] [--html file]`,
    desc: `New widget. type: ${WIDGET_TYPES.join('|')}. Position/size in pixels; x/y may be negative. If not given, the server places it to the right of the existing widgets.`,
    ex: ['adash new log "Daily Profits" --id profits', 'adash new stat "Balance" --id balance --unit $ --x 0 --y -240', 'adash new todo "Today" --id today --x 900 --y 0', 'adash new custom "Sync" --id sync --js ./card.js'],
  },
  add: {
    usage: 'add <widget> <label> [amount] [--date "Nov 13"] [--note text] [--cell col=val ...]',
    desc: 'Add a row. log: date defaults to today ("Nov 12"). chart: label=x, amount=y. table: repeat --cell. todo: text.',
    ex: ['adash add profits "LP" -150 --date "Nov 12"', 'adash add profits "BTC 50x" 3500 --note "leveraged"', 'adash add weekly "Mon" 42', 'adash add tasks --cell name=Deploy --cell status=done'],
  },
  set: { usage: 'set <widget> <value> [--label l] [--delta n] [--unit u]', desc: 'Set the value of a stat widget.', ex: ['adash set balance 12500 --delta -3.5 --label "total"'] },
  note: { usage: 'note <widget> <text | ->', desc: 'Set the note text ("-" reads stdin).', ex: ['echo "# Notes" | adash note notes -'] },
  html: { usage: 'html <widget> <file | ->', desc: 'Set a custom widget\'s HTML from a file or stdin (sandboxed iframe).', ex: ['adash html clock ./clock.html'] },
  js: {
    usage: 'js <widget> <file | ->',
    desc: 'Set data.js of an existing custom widget: a live JS card (reads and changes the board through window.adash; runs only while the board is open in a browser). html and state are kept; creates no widget. SDK: adash schema --json | .sdk',
    ex: ['adash js sync ./card.js', 'cat card.js | adash js sync -'],
  },
  edit: {
    usage: 'edit <widget> <itemId> [--label ..] [--amount ..] [--date ..] [--note ..] [--cell col=val ...] [--text ..]',
    desc: 'Edit a row. log: --amount "" / --note "" removes the field. todo: --text.',
    ex: ['adash edit profits a1b2c3d4 --amount -200', 'adash edit today k9x2 --text "Buy milk (2 L)"'],
  },
  rm: { usage: 'rm <widget> [itemId]', desc: 'Delete a widget or a single row.', ex: ['adash rm profits a1b2c3d4'] },
  title: { usage: 'title <widget> <new title>', desc: 'Change the title (for a frame this is its label).', ex: ['adash title profits "Profits (November)"'] },
  img: {
    usage: `img <file | url | -> [--title t] [--caption c] [--fit cover|contain] [--id slug] ${POS_HELP}`,
    desc: 'Photo widget. A local file (or stdin with "-") is uploaded first via POST /api/uploads (png/jpeg/webp/gif/avif, max 15 MB); an http(s) URL is used as src as is.',
    ex: ['adash img ~/Desktop/cat.jpg --caption "Mochi" --x 0 --y 600', 'adash img https://example.com/photo.png --title "Landscape"', 'curl -s https://example.com/a.webp | adash img - --title "Screen"'],
  },
  embed: {
    usage: `embed <url> [--title t] [--id slug] ${POS_HELP}`,
    desc: 'YouTube (video, shorts, playlist) or Spotify (track/album/playlist/episode/show/artist) player. Other URLs act like a web card.',
    ex: ['adash embed "https://www.youtube.com/watch?v=dQw4w9WgXcQ" --title "Music"', 'adash embed https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'],
  },
  web: { usage: `web <url> [--title t] [--id slug] ${POS_HELP}`, desc: 'Mini browser card (iframe; a link card if the page refuses framing).', ex: ['adash web https://news.ycombinator.com --w 720 --h 900'] },
  link: { usage: `link <url> [--title t] [--id slug] ${POS_HELP}`, desc: 'Compact preview card (title/description/image filled in by the server).', ex: ['adash link https://github.com/anthropics --title "GitHub"'] },
  sticky: {
    usage: `sticky <text | -> [--color ${CANVAS_COLORS.join('|')}] [--title t] [--id slug] ${POS_HELP}`,
    desc: 'Sticky note (yellow by default). "-" reads the text from stdin.',
    ex: ['adash sticky "Friday: tax deadline" --color pink --x -260 --y 0'],
  },
  frame: {
    usage: `frame <title> [--color ${CANVAS_COLORS.join('|')}] [--id slug] ${POS_HELP}`,
    desc: 'Titled region drawn behind widgets. Widgets whose center is inside it move with the frame (not a container in the DB, just geometry).',
    ex: ['adash frame "Crypto" --color blue --x -40 --y -80 --w 1400 --h 700'],
  },
  todo: { usage: 'todo <widget> <text>', desc: 'Adds a row to a to-do list (creates no widget; first: adash new todo "Today" --id today).', ex: ['adash todo today "Buy milk"'] },
  done: { usage: 'done <widget> <itemId>', desc: 'Mark a row as done.', ex: ['adash done today k9x2a1b3'] },
  undone: { usage: 'undone <widget> <itemId>', desc: 'Clear the done mark.', ex: ['adash undone today k9x2a1b3'] },
  move: {
    usage: 'move <widget> [--board board] [--x n] [--y n] [--w n] [--h n] [--z n]',
    desc: 'Change position/size/layer (pixels) or move the widget to another board (--board). Pass negative values directly: --y -200.',
    ex: ['adash move profits --board school', 'adash move profits --x 480 --y -200', 'adash move crypto --z -1', 'adash move photo --w 640 --h 480'],
  },
  api: { usage: 'api <METHOD> <path> [json-body | -]', desc: 'Raw API call (/api is prefixed if the path lacks it).', ex: ['adash api PUT /api/layout \'[{"id":"profits","x":0,"y":0}]\''] },
};

const COMMAND_ORDER = ['boards', 'board', 'ls', 'get', 'schema', 'new', 'add', 'set', 'note', 'html', 'js', 'edit', 'rm', 'title', 'img', 'embed', 'web', 'link', 'sticky', 'frame', 'todo', 'done', 'undone', 'move', 'api'];

const HELP = `adash — infinite-canvas board CLI (for people and AI agents)

Usage: adash <command> [arguments] [--json]
Details for one command: adash <command> --help

Boards: there are several boards (adash boards); each is its own unbounded canvas. A new widget goes to the
board given with --board <board> (else ADASH_BOARD, else the first board). Widget ids are unique across boards,
so commands like add/set/edit/rm take no board.
Canvas: x, y, w, h are PIXELS (x/y may be negative), z = layer (higher = in front).
To find free space, first run: adash ls --board <board>  (the last lines show that board's extent and a suggested free spot)

Commands:
${COMMAND_ORDER.map((c) => `  ${CMD_HELP[c].usage}\n      ${CMD_HELP[c].desc}`).join('\n')}

Global options:
  --json        Raw JSON output (one line); errors go to stderr as {"error":..,"status":..}
  -h, --help    Help
  --            Everything after it is an argument (never a flag)

Environment variables:
  ADASH_URL     Server address (default ${DEFAULT_URL})
  ADASH_BOARD   Board for new widgets without --board (default: the first board)
  ADASH_TOKEN   If set, every request sends "Authorization: Bearer <token>"
  ADASH_SOCKET  If set, requests go to this unix socket (local proxy for sandboxed agents)
  ADASH_ACTOR   Agent name (claude, codex): sent as X-Adash-Actor; the page shows those writes as agent progress

Negative numbers work both as arguments and as flag values: -150, --y -200, --x=-40.

Examples:
  adash new log "Daily Profits" --id profits
  adash add profits "LP" -150 --date "Nov 12"
  adash add profits "BTC 50x" 3500 --note "leveraged"
  adash new stat "Balance" --id balance --unit $ --x 0 --y -240
  adash set balance 12500 --delta -3.5 --label "total"
  adash img ./cat.jpg --caption "Mochi" --x 900 --y 0
  adash embed "https://youtu.be/dQw4w9WgXcQ"
  adash sticky "Friday: tax deadline" --color pink
  adash new todo "Today" --id today && adash todo today "Buy milk"
  adash frame "Crypto" --x -40 --y -80 --w 1400 --h 700
  adash move profits --x 480 --y -200
`;

function commandHelp(cmd) {
  const h = CMD_HELP[cmd];
  return `Usage: adash ${h.usage} [--json]\n\n${h.desc}\n\nExamples:\n${h.ex.map((e) => '  ' + e).join('\n')}\n\nAll commands: adash --help`;
}

// --------------------------------------------------------------------------
// errors / output

class CliError extends Error {
  constructor(message, { exitCode = 1, status } = {}) {
    super(message);
    this.exitCode = exitCode;
    this.status = status;
  }
}
const usage = (msg) => new CliError(`${msg}\nHelp: adash --help`, { exitCode: 2 });

const out = (s) => process.stdout.write(s.endsWith('\n') ? s : s + '\n');

// --------------------------------------------------------------------------
// argument parsing

const BOOL_FLAGS = new Set(['json', 'help', 'force']);
const MULTI_FLAGS = new Set(['cell']);
const PLACE = ['id', 'board', ...POS_FLAGS];
const CMD_FLAGS = {
  boards: [], board: ['id'],
  ls: ['board'], get: [], schema: [],
  new: [...PLACE, 'unit', 'kind', 'columns', 'url', 'src', 'caption', 'fit', 'text', 'color', 'js', 'html'],
  add: ['date', 'note', 'cell'],
  set: ['label', 'delta', 'unit'],
  note: [], html: [], js: [],
  edit: ['label', 'amount', 'date', 'note', 'cell', 'text'],
  rm: [], title: [], api: [],
  img: [...PLACE, 'title', 'caption', 'fit'],
  embed: [...PLACE, 'title'],
  web: [...PLACE, 'title'],
  link: [...PLACE, 'title'],
  sticky: [...PLACE, 'title', 'color'],
  frame: [...PLACE, 'color'],
  todo: [], done: [], undone: [],
  move: ['board', ...POS_FLAGS],
};

/** A token like -150, -4.2, -.5, -3,5 (or a malformed -1.234.567) is a number value, never a flag; toNumber validates it. */
const isNegativeNumber = (t) => /^-(?=[.,]?\d)[\d.,]+([eE][-+]?\d+)?$/.test(t);

/**
 * A token is a flag only when it looks like one: `-x` / `--name` / `--name=value`
 * (letter first, no whitespace in the name). So text such as "- buy milk" or "-not a number" stays positional.
 */
const looksLikeFlag = (t) => /^--?[a-z][^\s=]*(?:=[\s\S]*)?$/i.test(t);

/**
 * Flags always take the next token as their value (so `--y -200` and `--note -x` work);
 * negative numbers in positional slots stay positional (`adash add profits LP -150`).
 * After `--` every token is positional (POSIX), so put flags before `--`.
 */
function parseArgs(argv) {
  const pos = [];
  const flags = {};
  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (rest || (t !== '--' && !looksLikeFlag(t))) {
      pos.push(t);
      continue;
    }
    if (t === '--') { rest = true; continue; }
    if (t === '-h') { flags.help = true; continue; }
    if (!t.startsWith('--')) throw usage(`unknown option: ${t}`);
    let name = t.slice(2);
    let value;
    const eq = name.indexOf('=');
    if (eq !== -1) { value = name.slice(eq + 1); name = name.slice(0, eq); }
    if (!name) throw usage(`invalid option: ${t}`);
    if (BOOL_FLAGS.has(name)) {
      if (value !== undefined) throw usage(`--${name} takes no value`);
      flags[name] = true;
      continue;
    }
    if (value === undefined) {
      if (i + 1 >= argv.length) throw usage(`--${name} needs a value`);
      value = argv[++i];
    }
    if (MULTI_FLAGS.has(name)) (flags[name] ??= []).push(value);
    else flags[name] = value;
  }
  return { pos, flags };
}

// --------------------------------------------------------------------------
// helpers

function formatShortDate(d) {
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

// "3.500" / "3,500" / "1.234.567" look like thousands separators (the CLI itself
// prints 3500 as "3,500"). Guessing would be off by 1000x, so refuse instead.
const THOUSANDS_RE = /^[-+−]?[1-9]\d{0,2}([.,]\d{3})+$/;

function toNumber(v, what) {
  const raw = String(v).trim();
  if (THOUSANDS_RE.test(raw)) {
    throw usage(
      `${what} is ambiguous: "${v}" looks like it has thousands separators. Do not use thousands separators: write 3500; for decimals use 3.5 or 3,5.`,
    );
  }
  const s = raw.replace(',', '.');
  const n = s === '' ? NaN : Number(s);
  if (!Number.isFinite(n)) throw usage(`${what} must be a number: "${v}"`);
  return n;
}

/** Any integer, negative allowed (x, y, z in pixels / stacking order). */
function toCoord(v, what) {
  const raw = String(v).trim();
  const n = /^[-+]?\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n)) throw usage(`${what} must be a whole number of pixels (may be negative): "${v}"`);
  return n;
}

/** Positive integer (w, h in pixels). */
function toSize(v, what) {
  const n = toCoord(v, what);
  if (n < 1) throw usage(`${what} must be a positive whole number of pixels: "${v}"`);
  return n;
}

/** Copies --x --y --w --h --z into body as validated ints. */
function applyPos(body, f) {
  for (const k of ['x', 'y', 'z']) if (f[k] !== undefined) body[k] = toCoord(f[k], `--${k}`);
  for (const k of ['w', 'h']) if (f[k] !== undefined) body[k] = toSize(f[k], `--${k}`);
  return body;
}

/** "42" -> 42, "-1.5" -> -1.5, but "007", "3.350", "abc" stay strings. */
function smartValue(v) {
  const n = Number(v);
  return v.trim() !== '' && Number.isFinite(n) && String(n) === v ? n : v;
}

function parseCells(list) {
  const cells = {};
  for (const c of list ?? []) {
    const eq = c.indexOf('=');
    if (eq <= 0) throw usage(`--cell must look like "column=value": "${c}"`);
    cells[c.slice(0, eq)] = smartValue(c.slice(eq + 1));
  }
  return cells;
}

async function readStdinBuffer() {
  const chunks = [];
  for await (const ch of process.stdin) chunks.push(ch);
  return Buffer.concat(chunks);
}
const readStdin = async () => (await readStdinBuffer()).toString('utf8');

const stripOneNewline = (s) => s.replace(/\r?\n$/, '');

async function readSource(arg) {
  if (arg === '-') return readStdin();
  try {
    return readFileSync(arg, 'utf8');
  } catch (e) {
    throw new CliError(`cannot read file: ${arg} (${e.code ?? e.message})`);
  }
}

function isHttpUrl(s) {
  try {
    const u = new URL(String(s).trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '';
  } catch {
    return false;
  }
}

function requireHttpUrl(s, what = 'url') {
  if (!isHttpUrl(s)) throw usage(`${what} must be a full address starting with http:// or https://: "${s}"`);
  return String(s).trim();
}

function requireColor(c) {
  if (!CANVAS_COLORS.includes(c)) throw usage(`--color must be one of: ${CANVAS_COLORS.join(', ')} ("${c}")`);
  return c;
}

function requireFit(v) {
  if (!IMAGE_FITS.includes(v)) throw usage(`--fit must be cover or contain: "${v}"`);
  return v;
}

/** Non-empty title of at most 200 chars (server rule), from the first non-blank line. */
function titleFrom(s, fallback) {
  const line = String(s ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  const t = line.length > 60 ? line.slice(0, 59) + '…' : line;
  return t || fallback;
}

/** Human-ish title for a URL: last meaningful path segment, else hostname. */
function urlTitle(raw) {
  try {
    const u = new URL(raw);
    const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).at(-1) ?? '');
    const host = u.hostname.replace(/^www\./, '');
    return seg && /\.[a-z0-9]{2,5}$/i.test(seg) ? seg.replace(/\.[a-z0-9]{2,5}$/i, '') || host : host;
  } catch {
    return 'Link';
  }
}

/**
 * Image type from magic bytes (the server re-checks them). Returns a MIME type of
 * the upload allow-list, 'svg/html' for markup, or null.
 */
function sniffImage(buf) {
  const b = buf;
  const ascii = (start, end) => b.subarray(start, end).toString('latin1');
  if (b.length >= 8 && b[0] === 0x89 && ascii(1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && ascii(4, 8) === 'ftyp') {
    const boxSize = Math.min(b.readUInt32BE(0) || 0, b.length);
    const brands = [ascii(8, 12)];
    for (let o = 16; o + 4 <= boxSize; o += 4) brands.push(ascii(o, o + 4));
    if (brands.includes('avif') || brands.includes('avis')) return 'image/avif';
  }
  const head = b.subarray(0, 512).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase();
  if (head.startsWith('<')) return 'svg/html';
  return null;
}

/** Pixel size from the image header (PNG, JPEG, GIF, WebP), or null. */
function imageDims(buf, type) {
  const b = buf;
  try {
    if (type === 'image/png' && b.length >= 24) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (type === 'image/gif' && b.length >= 10) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (type === 'image/webp' && b.length >= 30) {
      const chunk = b.subarray(12, 16).toString('latin1');
      if (chunk === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (chunk === 'VP8L') {
        const v = b.readUInt32LE(21);
        return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8X') return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
    }
    if (type === 'image/jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        const len = b.readUInt16BE(i + 2);
        // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch {
    /* truncated header */
  }
  return null;
}

/** Same rule as the board (web/src/canvas/geometry.ts imageFitSize): landscape keeps width 320, portrait caps height at 400. */
function imageFitSize(dims) {
  const def = { w: 320, h: 240 };
  if (!dims || !(dims.w > 0) || !(dims.h > 0) || dims.w > 100_000 || dims.h > 100_000) return null;
  const aspect = dims.w / dims.h;
  let w;
  let h;
  if (aspect >= 1) {
    w = def.w;
    h = def.w / aspect;
  } else {
    h = Math.min(400, def.w / aspect);
    w = h * aspect;
  }
  return { w: Math.max(60, Math.round(w)), h: Math.max(60, Math.round(h)) };
}

/** Default title for an embed: the service name for YouTube / Spotify. */
function embedTitle(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') return 'YouTube';
    if (host === 'open.spotify.com' || host === 'spotify.com') return 'Spotify';
  } catch {
    /* fall through */
  }
  return urlTitle(raw);
}

function imageType(buf, name) {
  const sniffed = sniffImage(buf);
  if (sniffed === 'svg/html') throw usage(`${name}: svg/html is not accepted; only png, jpeg, webp, gif, avif`);
  if (sniffed) return sniffed;
  const ext = extname(name).slice(1).toLowerCase();
  if (EXT_MIME[ext]) throw usage(`${name}: extension is .${ext} but the content is not a valid ${ext.toUpperCase()} (corrupt or wrong extension)`);
  throw usage(`${name}: unsupported file; only png, jpeg, webp, gif, avif`);
}

const fmtNum = (n) =>
  typeof n === 'number' ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n) : String(n);
const fmtSigned = (n, unit) => {
  if (typeof n !== 'number') return '';
  const s = (n > 0 ? '+' : n < 0 ? '−' : '') + fmtNum(Math.abs(n));
  return unit ? `${s} ${unit}` : s;
};
const fmtBytes = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const short = (s, n = 40) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

// --------------------------------------------------------------------------
// HTTP

function baseUrl() {
  return (process.env.ADASH_URL || DEFAULT_URL).replace(/\/+$/, '');
}

/** body: object/string -> JSON; Buffer -> raw bytes sent with opts.contentType. */
async function request(method, path, body, { contentType } = {}) {
  const url = baseUrl() + path;
  const headers = { accept: 'application/json' };
  if (process.env.ADASH_TOKEN) headers.authorization = `Bearer ${process.env.ADASH_TOKEN}`;
  // An agent names itself (claude, codex): the web UI shows its writes as agent progress.
  if (/^[a-z0-9][a-z0-9_-]{0,31}$/.test(process.env.ADASH_ACTOR ?? '')) headers['x-adash-actor'] = process.env.ADASH_ACTOR;
  let payload;
  if (Buffer.isBuffer(body)) {
    headers['content-type'] = contentType ?? 'application/octet-stream';
    payload = body;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  let res;
  try {
    res = process.env.ADASH_SOCKET
      ? await socketFetch(process.env.ADASH_SOCKET, path, { method, headers, body: payload })
      : await fetch(url, { method, headers, body: payload });
  } catch (e) {
    const cause = e?.cause?.code ? ` (${e.cause.code})` : '';
    throw new CliError(`server unreachable at ${baseUrl()}${cause} — is the server running? Set the address with ADASH_URL.`);
  }
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : null; } catch { json = undefined; }
  if (!res.ok) {
    const msg = (json && typeof json.error === 'string' && json.error) || text.trim() || res.statusText;
    throw new CliError(`HTTP ${res.status} ${method} ${path}: ${msg}`, { status: res.status });
  }
  return json === undefined ? text : json;
}

/** HTTP over a unix socket (ADASH_SOCKET): for sandboxed agents whose only way out is a local proxy. */
function socketFetch(socketPath, path, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ socketPath, path, method, headers: { ...headers, host: 'adash' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string') h.set(k, v);
        const nullBody = res.statusCode === 204 || res.statusCode === 304;
        resolve(new Response(nullBody ? null : Buffer.concat(chunks), { status: res.statusCode, statusText: res.statusMessage, headers: h }));
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const wpath = (id) => `/api/widgets/${encodeURIComponent(id)}`;
const ipath = (id, itemId) => `${wpath(id)}/items/${encodeURIComponent(itemId)}`;

// --------------------------------------------------------------------------
// human rendering

function itemCount(w) {
  return Array.isArray(w?.data?.items) ? w.data.items.length : null;
}

function summary(w) {
  const d = w.data ?? {};
  switch (w.type) {
    case 'log': {
      const items = d.items ?? [];
      const total = items.reduce((s, i) => s + (typeof i.amount === 'number' ? i.amount : 0), 0);
      return `${items.length} rows, total ${fmtSigned(total, w.config?.unit ?? '$') || '0'}`;
    }
    case 'chart':
    case 'table':
      return `${itemCount(w) ?? 0} rows`;
    case 'todo': {
      const items = d.items ?? [];
      return `${items.filter((i) => i.done).length}/${items.length} done`;
    }
    case 'stat':
      return `${fmtNum(d.value)}${d.unit ? ' ' + d.unit : ''}`;
    case 'note':
      return short(d.text);
    case 'sticky':
      return `${d.color ?? 'yellow'} · ${short(d.text, 32)}`;
    case 'custom':
      return customSizes(d).join(' · ');
    case 'image':
      return short(d.src || '(no image)', 48) + (d.caption ? ` · ${short(d.caption, 24)}` : '');
    case 'embed':
    case 'web':
    case 'link':
      return short(d.url || '(no url)', 56);
    case 'frame':
      return d.color ?? 'gray';
    default:
      return '';
  }
}

const utf8Bytes = (s) => Buffer.byteLength(String(s ?? ''), 'utf8');

/** "1.2 KB HTML", "640 B JS", "38 B state" (only the parts that exist; HTML always). */
function customSizes(d) {
  const parts = [`${fmtBytes(utf8Bytes(d.html))} HTML`];
  if (typeof d.js === 'string') parts.push(`${fmtBytes(utf8Bytes(d.js))} JS`);
  if (d.state && typeof d.state === 'object') parts.push(`${fmtBytes(utf8Bytes(JSON.stringify(d.state)))} state`);
  return parts;
}

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function table(rows) {
  if (!rows.length) return '';
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => String(r[c] ?? '').length)));
  return rows.map((r) => r.map((v, c) => (c === r.length - 1 ? String(v ?? '') : pad(v ?? '', widths[c]))).join('  ').trimEnd()).join('\n');
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Bounding box of all widgets plus two suggested free spots (right of it / below it). */
function canvasExtent(list) {
  const ws = list.filter((w) => w && typeof w === 'object');
  if (!ws.length) return null;
  const minX = Math.min(...ws.map((w) => num(w.x)));
  const minY = Math.min(...ws.map((w) => num(w.y)));
  const maxX = Math.max(...ws.map((w) => num(w.x) + num(w.w)));
  const maxY = Math.max(...ws.map((w) => num(w.y) + num(w.h)));
  return { minX, minY, maxX, maxY, right: { x: maxX + PLACEMENT_GAP, y: minY }, below: { x: minX, y: maxY + PLACEMENT_GAP } };
}

/** Target board of a create/list: --board, else ADASH_BOARD, else undefined (server: first board). */
function boardOf(f) {
  const b = f.board ?? process.env.ADASH_BOARD;
  return b === undefined || b === '' ? undefined : String(b);
}

function renderBoards(boards) {
  return table([['ID', 'NAME', 'WIDGETS'], ...boards.map((b) => [b.id, b.name, b.widgets])]);
}

/** One section per board, each with its own extent (boards are separate canvases). */
function renderBoardLists(boards, list) {
  return boards
    .map((b) => `── ${b.name} (--board ${b.id}) ──\n${renderList(list.filter((w) => w.board === b.id))}`)
    .join('\n\n');
}

function renderList(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return 'The canvas is empty. Example: adash new log "Daily Profits" --id profits  (the first widget lands at 0,0)';
  }
  const rows = table([
    ['TYPE', 'ID', 'TITLE', 'X,Y', 'W×H', 'Z', 'CONTENT'],
    ...list.map((w) => [w.type, w.id, short(w.title, 32), `${w.x},${w.y}`, `${w.w}×${w.h}`, w.z ?? '', summary(w)]),
  ]);
  const e = canvasExtent(list);
  return `${rows}\n\ncanvas: x ${e.minX}…${e.maxX}, y ${e.minY}…${e.maxY} (${list.length} widget${list.length === 1 ? '' : 's'})\nfree space: right --x ${e.right.x} --y ${e.right.y} · below --x ${e.below.x} --y ${e.below.y}`;
}

function renderWidget(w) {
  const head = `${w.id} · ${TYPE_NAMES[w.type] ?? w.type} (${w.type}) · "${w.title}" · ${w.w}×${w.h} @ ${w.x},${w.y}${w.z !== undefined ? ` · z ${w.z}` : ''}`;
  const d = w.data ?? {};
  const lines = [head];
  switch (w.type) {
    case 'log': {
      const unit = w.config?.unit ?? '$';
      const items = d.items ?? [];
      if (!items.length) lines.push('  (no rows)');
      else lines.push(table(items.map((i) => ['  ' + i.id, i.date ?? '', i.label ?? '', fmtSigned(i.amount, unit), i.note ?? ''])));
      lines.push(`  total: ${fmtSigned(items.reduce((s, i) => s + (typeof i.amount === 'number' ? i.amount : 0), 0), unit) || '0'}`);
      break;
    }
    case 'chart': {
      const items = d.items ?? [];
      lines.push(`  kind: ${w.config?.kind ?? 'line'}${w.config?.unit ? ', unit: ' + w.config.unit : ''}`);
      if (!items.length) lines.push('  (no rows)');
      else lines.push(table(items.map((i) => ['  ' + i.id, i.x, fmtNum(i.y)])));
      break;
    }
    case 'table': {
      const cols = w.config?.columns ?? [];
      const items = d.items ?? [];
      if (!items.length) lines.push(`  columns: ${cols.join(', ') || '(none)'}\n  (no rows)`);
      else lines.push(table([['  ID', ...cols], ...items.map((i) => ['  ' + i.id, ...cols.map((c) => i.cells?.[c] ?? '')])]));
      break;
    }
    case 'todo': {
      const items = d.items ?? [];
      lines.push(`  ${items.filter((i) => i.done).length}/${items.length} done`);
      if (!items.length) lines.push('  (no rows) — add: adash todo ' + w.id + ' "text"');
      else lines.push(table(items.map((i) => ['  ' + i.id, i.done ? '[x]' : '[ ]', i.text ?? ''])));
      break;
    }
    case 'stat':
      lines.push(`  ${fmtNum(d.value)}${d.unit ? ' ' + d.unit : ''}${d.label ? '  ' + d.label : ''}${typeof d.delta === 'number' ? '  Δ ' + fmtSigned(d.delta) : ''}`);
      break;
    case 'note':
      lines.push(String(d.text ?? '').split('\n').map((l) => '  ' + l).join('\n'));
      break;
    case 'sticky':
      lines.push(`  color: ${d.color ?? 'yellow'}`);
      lines.push(String(d.text ?? '').split('\n').map((l) => '  ' + l).join('\n'));
      break;
    case 'custom': {
      lines.push(`  ${customSizes(d).join(' · ')}`);
      lines.push(d.js ? '  live JS card: reads and changes the board through window.adash (runs only while the board is open in a browser)' : '  runs in a sandboxed iframe');
      lines.push('  full: adash get ' + w.id + ' --json');
      break;
    }
    case 'image':
      lines.push(`  src: ${d.src || '(none)'}`);
      if (d.caption) lines.push(`  caption: ${d.caption}`);
      lines.push(`  fit: ${d.fit ?? 'cover'}`);
      break;
    case 'embed':
    case 'web':
      lines.push(`  url: ${d.url || '(none)'}`);
      break;
    case 'link':
      lines.push(`  url: ${d.url || '(none)'}`);
      if (d.title) lines.push(`  title: ${d.title}`);
      if (d.description) lines.push(`  description: ${short(d.description, 120)}`);
      if (d.image) lines.push(`  image: ${d.image}`);
      break;
    case 'frame':
      lines.push(`  color: ${d.color ?? 'gray'} · widgets whose center is inside this rectangle move with the frame`);
      break;
  }
  return lines.join('\n');
}

function renderSchema(s) {
  if (!s || !Array.isArray(s.widgetTypes)) return JSON.stringify(s, null, 2);
  const canvas = s.canvas ? ` · canvas: ${s.canvas.units ?? 'px'}, infinite, higher z = in front` : '';
  const uploads = s.uploads ? ` · uploads: max ${fmtBytes(s.uploads.maxBytes)} (${(s.uploads.types ?? []).join(', ')})` : '';
  const lines = [`${s.name ?? 'adash'} v${s.version ?? '?'}${canvas}${uploads} · auth: ${s.authRequired ? 'required (ADASH_TOKEN)' : 'none'}`, ''];
  const field = (f) => `${f.name}${f.required ? '' : '?'}: ${f.type}${f.enum ? ' (' + f.enum.join('|') + ')' : ''}${f.default !== undefined ? ' = ' + JSON.stringify(f.default) : ''}${f.description ? ' — ' + f.description : ''}`;
  for (const t of s.widgetTypes) {
    const size = t.defaultSize ? ` ${t.defaultSize.w}×${t.defaultSize.h}px` : '';
    const min = t.minSize ? ` (min ${t.minSize.w}×${t.minSize.h})` : '';
    lines.push(`${t.type} · ${t.nameTr ?? ''}${t.group ? ' · ' + t.group : ''}${size}${min}${t.rowBased ? ' · row-based' : ''}`);
    if (t.description) lines.push(`  ${t.description}`);
    for (const [k, list] of [['config', t.config], ['data', t.data], ['item', t.item]]) {
      if (Array.isArray(list) && list.length) {
        lines.push(`  ${k}:`);
        for (const f of list) lines.push(`    ${field(f)}`);
      }
    }
    lines.push('');
  }
  if (Array.isArray(s.endpoints) && s.endpoints.length) {
    lines.push('endpoints:');
    for (const e of s.endpoints) lines.push(`  ${pad(e.method, 6)} ${e.path}${e.description ? ' — ' + e.description : ''}`);
  }
  if (s.sdk && Array.isArray(s.sdk.surface)) {
    const l = s.sdk.limits ?? {};
    lines.push('', 'SDK (window.adash inside custom data.js; adash js <widget> <file>):');
    if (s.sdk.summary) lines.push(`  ${s.sdk.summary}`);
    for (const m of s.sdk.surface) lines.push(`  ${m.signature}${m.description ? ' — ' + m.description : ''}`);
    lines.push(`  limits: ${l.writesPerWindow} writes / ${(l.windowMs ?? 0) / 1000} s, call timeout ${(l.timeoutMs ?? 0) / 1000} s, state max ${fmtBytes(l.stateMaxBytes ?? 0)}`);
    for (const n of s.sdk.notes ?? []) lines.push(`  - ${n}`);
    if (Array.isArray(s.sdk.examples)) lines.push(`  examples (${s.sdk.examples.length}): ${s.sdk.examples.map((e) => e.title).join(' · ')} — code: adash schema --json`);
  }
  return lines.join('\n').trimEnd();
}

function renderItem(widget, item, verb) {
  const unit = widget.config?.unit ?? '$';
  let desc;
  if (widget.type === 'log') desc = [item.date, item.label, fmtSigned(item.amount, unit), item.note].filter(Boolean).join('  ');
  else if (widget.type === 'chart') desc = `${item.x}  ${fmtNum(item.y)}`;
  else if (widget.type === 'table') desc = Object.entries(item.cells ?? {}).map(([k, v]) => `${k}=${v}`).join('  ');
  else if (widget.type === 'todo') desc = `${item.done ? '[x]' : '[ ]'} ${item.text ?? ''}`;
  return `${verb}: ${widget.id}/${item?.id ?? '?'}  ${desc ?? ''}`.trimEnd();
}

const created = (w) => `created: ${w.id} (${w.type}) "${w.title}" · ${w.w}×${w.h} @ ${w.x},${w.y}${w.z !== undefined ? ` · z ${w.z}` : ''}`;

// --------------------------------------------------------------------------
// commands

function need(pos, n, msg) {
  if (pos.length < n) throw usage(msg);
}

async function getWidget(id) {
  return request('GET', wpath(id));
}

async function getTodo(id, cmd) {
  const w = await getWidget(id);
  if (w.type !== 'todo') throw new CliError(`"${id}" is a ${w.type} widget; ${cmd} only works on todo (create a list: adash new todo "<title>" --id <slug>)`, { exitCode: 2 });
  return w;
}

/** POST /api/widgets with optional --id and pixel position flags. */
async function createWidget(type, title, f, data) {
  const body = { type, title: title.slice(0, 200) };
  if (f.id !== undefined) body.id = f.id;
  if (boardOf(f)) body.board = boardOf(f);
  applyPos(body, f);
  if (data && Object.keys(data).length) body.data = data;
  return request('POST', '/api/widgets', body);
}

async function urlWidget(type, pos, f) {
  need(pos, 1, `usage: adash ${CMD_HELP[type].usage}`);
  if (pos.length > 1) throw usage(`too many arguments: ${pos.slice(1).join(' ')} (quote the URL)`);
  const url = requireHttpUrl(pos[0]);
  const w = await createWidget(type, f.title ?? (type === 'embed' ? embedTitle(url) : urlTitle(url)), f, { url });
  return { json: w, text: created(w) };
}

async function setTodoDone(pos, done) {
  const cmd = done ? 'done' : 'undone';
  need(pos, 2, `usage: adash ${CMD_HELP[cmd].usage}`);
  if (pos.length > 2) throw usage(`usage: adash ${CMD_HELP[cmd].usage}`);
  const [id, itemId] = pos;
  const w = await getTodo(id, cmd);
  const item = await request('PATCH', ipath(id, itemId), { done });
  return { json: item, text: renderItem(w, item, done ? 'done' : 'undone') };
}

const commands = {
  async boards() {
    const boards = await request('GET', '/api/boards');
    return { json: boards, text: renderBoards(boards) };
  },

  async board(pos, f) {
    const [sub, ...rest] = pos;
    const bpath = (id) => `/api/boards/${encodeURIComponent(id)}`;
    if (sub === 'new') {
      need(rest, 1, 'usage: adash board new <name> [--id slug]');
      const body = { name: rest.join(' ') };
      if (f.id !== undefined) body.id = f.id;
      const b = await request('POST', '/api/boards', body);
      return { json: b, text: `board created: ${b.id} · "${b.name}" (to add widgets: --board ${b.id})` };
    }
    if (sub === 'rename') {
      need(rest, 2, 'usage: adash board rename <board> <new name>');
      const b = await request('PATCH', bpath(rest[0]), { name: rest.slice(1).join(' ') });
      return { json: b, text: `board renamed: ${b.id} · "${b.name}"` };
    }
    if (sub === 'rm') {
      need(rest, 1, 'usage: adash board rm <board> [--force]');
      if (rest.length > 1) throw usage('usage: adash board rm <board> [--force]');
      const res = await request('DELETE', bpath(rest[0]) + (f.force ? '?widgets=delete' : ''));
      return { json: res, text: `board deleted: ${rest[0]}${res.deletedWidgets ? ` (with ${res.deletedWidgets} widget${res.deletedWidgets === 1 ? '' : 's'})` : ''}` };
    }
    throw usage(`usage: adash ${CMD_HELP.board.usage}`);
  },

  async ls(pos, f) {
    const board = f.board ?? undefined; // ADASH_BOARD does not narrow ls: an agent should see every board
    if (board !== undefined) {
      const list = await request('GET', `/api/widgets?board=${encodeURIComponent(board)}`);
      return { json: list, text: renderList(list) };
    }
    const [boards, list] = await Promise.all([request('GET', '/api/boards'), request('GET', '/api/widgets')]);
    return { json: list, text: boards.length > 1 ? renderBoardLists(boards, list) : renderList(list) };
  },

  async get(pos) {
    need(pos, 1, 'usage: adash get <widget>');
    const w = await getWidget(pos[0]);
    return { json: w, text: renderWidget(w) };
  },

  async schema() {
    const s = await request('GET', '/api/schema');
    return { json: s, text: renderSchema(s) };
  },

  async new(pos, f) {
    need(pos, 2, `usage: adash ${CMD_HELP.new.usage}`);
    const [type, ...titleParts] = pos;
    if (!WIDGET_TYPES.includes(type)) throw usage(`unknown type: "${type}" (valid: ${WIDGET_TYPES.join(', ')})`);
    const title = titleParts.join(' ');
    const config = {};
    const data = {};
    const only = (flag, types) => {
      if (f[flag] !== undefined && !types.includes(type)) throw usage(`--${flag} only for ${types.join(', ')}`);
      return f[flag] !== undefined;
    };
    if (only('unit', ['log', 'chart', 'stat'])) {
      if (type === 'stat') data.unit = f.unit;
      else config.unit = f.unit;
    }
    if (only('kind', ['chart'])) {
      if (f.kind !== 'line' && f.kind !== 'bar') throw usage(`--kind must be line or bar: "${f.kind}"`);
      config.kind = f.kind;
    }
    if (only('columns', ['table'])) config.columns = f.columns.split(',').map((c) => c.trim()).filter(Boolean);
    if (only('url', ['embed', 'web', 'link'])) data.url = requireHttpUrl(f.url, '--url');
    if (only('src', ['image'])) {
      if (!isHttpUrl(f.src) && !/^\/uploads\/[a-f0-9]{32}\.(png|jpg|webp|gif|avif)$/.test(f.src)) {
        throw usage(`--src must be an http(s) URL or /uploads/<name> (for a local file: adash img <file>): "${f.src}"`);
      }
      data.src = f.src.trim();
    }
    if (only('caption', ['image'])) data.caption = f.caption;
    if (only('fit', ['image'])) data.fit = requireFit(f.fit);
    if (only('text', ['note', 'sticky'])) data.text = f.text;
    if (only('color', ['sticky', 'frame'])) data.color = requireColor(f.color);
    if (f.js === '-' && f.html === '-') throw usage('--js and --html cannot both be stdin (-)');
    if (only('html', ['custom'])) data.html = await readSource(f.html);
    if (only('js', ['custom'])) data.js = await readSource(f.js);
    const body = { type, title };
    if (f.id !== undefined) body.id = f.id;
    applyPos(body, f);
    if (Object.keys(config).length) body.config = config;
    if (Object.keys(data).length) body.data = data;
    if (boardOf(f)) body.board = boardOf(f);
    const w = await request('POST', '/api/widgets', body);
    return { json: w, text: created(w) };
  },

  async add(pos, f) {
    need(pos, 1, `usage: adash ${CMD_HELP.add.usage}`);
    const [id, label, amount, ...extra] = pos;
    const w = await getWidget(id);
    if (w.type === 'todo') {
      if (f.date !== undefined || f.note !== undefined || f.cell) throw usage('a todo row takes only text: adash todo <widget> <text>');
      const text = pos.slice(1).join(' ');
      if (!text) throw usage('usage: adash todo <widget> <text>');
      const item = await request('POST', `${wpath(id)}/items`, { text });
      return { json: item, text: renderItem(w, item, 'added') };
    }
    if (extra.length) throw usage(`too many arguments: ${extra.join(' ')} (quote a label with spaces)`);
    let body;
    if (w.type === 'log') {
      if (label === undefined) throw usage('usage: adash add <widget> <label> [amount]');
      if (f.cell) throw usage('--cell only for table');
      body = { label, date: f.date ?? formatShortDate(new Date()) };
      if (amount !== undefined) body.amount = toNumber(amount, 'amount');
      if (f.note !== undefined) body.note = f.note;
    } else if (w.type === 'chart') {
      if (label === undefined || amount === undefined) throw usage('for chart: adash add <widget> <x-label> <y-number>');
      if (f.date !== undefined || f.note !== undefined || f.cell) throw usage('a chart row takes only label and amount');
      body = { x: label, y: toNumber(amount, 'amount') };
    } else if (w.type === 'table') {
      if (f.date !== undefined || f.note !== undefined) throw usage('a table row takes only --cell');
      const cells = parseCells(f.cell);
      const cols = w.config?.columns ?? [];
      // Positional shortcut: label/amount fill the first/second column when not given via --cell.
      [label, amount].forEach((v, i) => {
        if (v === undefined) return;
        const col = cols[i];
        if (!col) throw usage(`table has no column ${i + 1}; use --cell column=value`);
        if (!(col in cells)) cells[col] = smartValue(v);
      });
      if (!Object.keys(cells).length) throw usage('table needs at least one --cell column=value');
      body = { cells };
    } else {
      const hint = { stat: 'adash set', note: 'adash note', custom: 'adash html / adash js', sticky: 'adash api PATCH' }[w.type] ?? 'adash api PATCH';
      throw new CliError(`"${id}" is a ${w.type} widget; it cannot take rows (row-based types: ${ROW_TYPES.join(', ')}). Use ${hint}.`, { exitCode: 2 });
    }
    const item = await request('POST', `${wpath(id)}/items`, body);
    return { json: item, text: renderItem(w, item, 'added') };
  },

  async set(pos, f) {
    need(pos, 2, `usage: adash ${CMD_HELP.set.usage}`);
    const [id, ...valueParts] = pos;
    const w = await getWidget(id);
    if (w.type !== 'stat') throw new CliError(`"${id}" is a ${w.type} widget; set only works on stat`, { exitCode: 2 });
    const data = { value: smartValue(valueParts.join(' ')) };
    if (f.label !== undefined) data.label = f.label;
    if (f.delta !== undefined) data.delta = toNumber(f.delta, '--delta');
    if (f.unit !== undefined) data.unit = f.unit;
    const res = await request('PATCH', wpath(id), { data });
    return { json: res, text: `updated: ${res.id} = ${summary(res)}` };
  },

  async note(pos) {
    need(pos, 2, 'usage: adash note <widget> <text | ->');
    const [id, ...parts] = pos;
    const text = parts.length === 1 && parts[0] === '-' ? stripOneNewline(await readStdin()) : parts.join(' ');
    const res = await request('PATCH', wpath(id), { data: { text } });
    return { json: res, text: `updated: ${res.id} (${text.length}-character note)` };
  },

  async html(pos) {
    need(pos, 2, 'usage: adash html <widget> <file | ->');
    if (pos.length > 2) throw usage('usage: adash html <widget> <file | ->');
    const [id, src] = pos;
    const html = await readSource(src);
    const res = await request('PATCH', wpath(id), { data: { html } });
    return { json: res, text: `updated: ${res.id} (${html.length} bytes of HTML)` };
  },

  async js(pos) {
    need(pos, 2, `usage: adash ${CMD_HELP.js.usage}`);
    if (pos.length > 2) throw usage(`usage: adash ${CMD_HELP.js.usage}`);
    const [id, src] = pos;
    const w = await getWidget(id);
    if (w.type !== 'custom') {
      throw new CliError(`"${id}" is a ${w.type} widget; js only works on custom (create one: adash new custom "<title>" --id <slug> --js <file>)`, { exitCode: 2 });
    }
    const js = await readSource(src);
    const res = await request('PATCH', wpath(id), { data: { js } });
    return { json: res, text: `updated: ${res.id} (${fmtBytes(utf8Bytes(js))} JS; html and state kept; open boards reload the card with the new code)` };
  },

  async edit(pos, f) {
    need(pos, 2, `usage: adash ${CMD_HELP.edit.usage}`);
    if (pos.length > 2) throw usage(`too many arguments: ${pos.slice(2).join(' ')}`);
    const [id, itemId] = pos;
    const w = await getWidget(id);
    const body = {};
    const nullable = (v) => (v === '' || v === 'null' ? null : v);
    if (f.text !== undefined && w.type !== 'todo') throw usage('--text only for todo rows');
    if (w.type === 'log') {
      if (f.cell) throw usage('--cell only for table');
      if (f.label !== undefined) body.label = f.label;
      if (f.date !== undefined) body.date = f.date;
      if (f.amount !== undefined) {
        const a = nullable(f.amount);
        body.amount = a === null ? null : toNumber(a, '--amount');
      }
      if (f.note !== undefined) body.note = nullable(f.note);
    } else if (w.type === 'chart') {
      if (f.date !== undefined || f.note !== undefined || f.cell) throw usage('a chart row has only --label (x) and --amount (y)');
      if (f.label !== undefined) body.x = f.label;
      if (f.amount !== undefined) body.y = toNumber(f.amount, '--amount');
    } else if (w.type === 'table') {
      if (f.label !== undefined || f.amount !== undefined || f.date !== undefined || f.note !== undefined) {
        throw usage('edit a table row with --cell column=value');
      }
      if (f.cell) body.cells = parseCells(f.cell);
    } else if (w.type === 'todo') {
      if (f.label !== undefined || f.amount !== undefined || f.date !== undefined || f.note !== undefined || f.cell) {
        throw usage('edit a todo row with --text; to check it use adash done / undone');
      }
      if (f.text !== undefined) body.text = f.text;
    } else {
      throw new CliError(`"${id}" is a ${w.type} widget; it has no rows`, { exitCode: 2 });
    }
    if (!Object.keys(body).length) throw usage('nothing to change (e.g. --amount -200)');
    const item = await request('PATCH', ipath(id, itemId), body);
    return { json: item, text: renderItem(w, item, 'updated') };
  },

  async rm(pos) {
    need(pos, 1, 'usage: adash rm <widget> [itemId]');
    if (pos.length > 2) throw usage('usage: adash rm <widget> [itemId]');
    const [id, itemId] = pos;
    const res = await request('DELETE', itemId === undefined ? wpath(id) : ipath(id, itemId));
    return { json: res, text: `deleted: ${id}${itemId === undefined ? '' : '/' + itemId}` };
  },

  async title(pos) {
    need(pos, 2, 'usage: adash title <widget> <new title>');
    const [id, ...parts] = pos;
    const res = await request('PATCH', wpath(id), { title: parts.join(' ') });
    return { json: res, text: `title: ${res.id} → "${res.title}"` };
  },

  async img(pos, f) {
    need(pos, 1, `usage: adash ${CMD_HELP.img.usage}`);
    if (pos.length > 1) throw usage(`too many arguments: ${pos.slice(1).join(' ')} (quote a file path with spaces)`);
    const arg = pos[0];
    const data = {};
    if (f.caption !== undefined) data.caption = f.caption;
    if (f.fit !== undefined) data.fit = requireFit(f.fit);
    // Validate position flags before any upload so a typo does not leave an orphan file.
    applyPos({}, f);
    let src;
    let title;
    let upload;
    if (/^https?:\/\//i.test(arg)) {
      src = requireHttpUrl(arg);
      title = urlTitle(src);
    } else if (arg !== '-' && !existsSync(arg) && /^[a-z][a-z0-9+.-]*:/i.test(arg)) {
      throw usage(`only an http(s) URL or a local file: "${arg}"`);
    } else {
      let buf;
      if (arg === '-') {
        buf = await readStdinBuffer();
        title = 'Photo';
      } else {
        try {
          if (!statSync(arg).isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
          buf = readFileSync(arg);
        } catch (e) {
          throw new CliError(`cannot read file: ${arg} (${e.code ?? e.message})`);
        }
        title = basename(arg, extname(arg)) || 'Photo';
      }
      if (!buf.length) throw usage(`${arg === '-' ? 'stdin' : arg}: empty file`);
      if (buf.length > UPLOAD_MAX_BYTES) throw usage(`${arg}: ${fmtBytes(buf.length)}, max ${fmtBytes(UPLOAD_MAX_BYTES)}`);
      const type = imageType(buf, arg === '-' ? 'stdin' : arg);
      // Size the widget to the photo's aspect ratio (else the board corrects it on load, a visible jump).
      const fit = f.w === undefined && f.h === undefined ? imageFitSize(imageDims(buf, type)) : null;
      if (fit) f = { ...f, w: String(fit.w), h: String(fit.h) };
      upload = await request('POST', '/api/uploads', buf, { contentType: type });
      if (!upload || typeof upload.url !== 'string') throw new CliError(`unexpected upload response: ${JSON.stringify(upload)}`);
      src = upload.url;
    }
    data.src = src;
    const w = await createWidget('image', f.title ?? title, f, data);
    const up = upload ? ` · uploaded ${upload.url} (${fmtBytes(upload.bytes ?? 0)}, ${upload.type ?? ''})` : '';
    return { json: upload ? { ...w, upload } : w, text: created(w) + up };
  },

  embed: (pos, f) => urlWidget('embed', pos, f),
  web: (pos, f) => urlWidget('web', pos, f),
  link: (pos, f) => urlWidget('link', pos, f),

  async sticky(pos, f) {
    need(pos, 1, `usage: adash ${CMD_HELP.sticky.usage}`);
    const text = pos.length === 1 && pos[0] === '-' ? stripOneNewline(await readStdin()) : pos.join(' ');
    const data = { text };
    if (f.color !== undefined) data.color = requireColor(f.color);
    const w = await createWidget('sticky', f.title ?? titleFrom(text, 'Sticky Note'), f, data);
    return { json: w, text: created(w) };
  },

  async frame(pos, f) {
    need(pos, 1, `usage: adash ${CMD_HELP.frame.usage}`);
    const data = {};
    if (f.color !== undefined) data.color = requireColor(f.color);
    const w = await createWidget('frame', pos.join(' '), f, data);
    return { json: w, text: created(w) };
  },

  async todo(pos) {
    need(pos, 2, `usage: adash ${CMD_HELP.todo.usage}`);
    const [id, ...parts] = pos;
    const w = await getTodo(id, 'todo');
    const item = await request('POST', `${wpath(id)}/items`, { text: parts.join(' ') });
    return { json: item, text: renderItem(w, item, 'added') };
  },

  done: (pos) => setTodoDone(pos, true),
  undone: (pos) => setTodoDone(pos, false),

  async move(pos, f) {
    need(pos, 1, `usage: adash ${CMD_HELP.move.usage}`);
    if (pos.length > 1) throw usage(`too many arguments: ${pos.slice(1).join(' ')} (pass a negative value with a flag: --y -200)`);
    const body = applyPos({}, f);
    if (f.board !== undefined) body.board = f.board;
    if (!Object.keys(body).length) throw usage('need at least one of: --board --x --y --w --h --z');
    const w = await request('PATCH', wpath(pos[0]), body);
    return { json: w, text: `moved: ${w.id}${f.board !== undefined ? ` → board ${w.board}` : ''} · ${w.w}×${w.h} @ ${w.x},${w.y}${w.z !== undefined ? ` · z ${w.z}` : ''}` };
  },

  async api(pos) {
    need(pos, 2, 'usage: adash api <METHOD> <path> [json-body | -]');
    if (pos.length > 3) throw usage('usage: adash api <METHOD> <path> [json-body | -] (quote the JSON body as one argument)');
    const method = pos[0].toUpperCase();
    if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) throw usage(`invalid METHOD: ${pos[0]}`);
    let path = pos[1].startsWith('/') ? pos[1] : '/' + pos[1];
    if (!path.startsWith('/api/') && path !== '/api') path = '/api' + path;
    let body;
    if (pos[2] !== undefined) {
      const raw = pos[2] === '-' ? await readStdin() : pos[2];
      try { JSON.parse(raw); } catch (e) { throw usage(`invalid JSON body: ${e.message}`); }
      body = raw;
    }
    const res = await request(method, path, body);
    return { json: res, text: typeof res === 'string' ? res : JSON.stringify(res, null, 2) };
  },
};

// --------------------------------------------------------------------------
// main

async function main(argv) {
  let jsonMode = argv.includes('--json');
  try {
    const { pos, flags } = parseArgs(argv);
    jsonMode = !!flags.json;
    const [cmd, ...args] = pos;
    if (cmd === 'help') { out(args[0] && Object.hasOwn(CMD_HELP, args[0]) ? commandHelp(args[0]) : HELP); return 0; }
    if (flags.help) { out(cmd && Object.hasOwn(CMD_HELP, cmd) ? commandHelp(cmd) : HELP); return 0; }
    if (!cmd) { process.stderr.write(HELP); return 2; }
    const fn = Object.hasOwn(commands, cmd) ? commands[cmd] : undefined;
    if (!fn) throw usage(`unknown command: ${cmd}`);
    const allowed = new Set(CMD_FLAGS[cmd]);
    for (const k of Object.keys(flags)) {
      if (!BOOL_FLAGS.has(k) && !allowed.has(k)) throw usage(`"${cmd}" does not take --${k}`);
    }
    const res = await fn(args, flags);
    out(jsonMode ? JSON.stringify(res.json) : res.text);
    return 0;
  } catch (e) {
    if (!(e instanceof CliError)) e = new CliError(`unexpected error: ${e?.stack ?? e}`);
    if (jsonMode) {
      const err = { error: e.message };
      if (e.status) err.status = e.status;
      process.stderr.write(JSON.stringify(err) + '\n');
    } else {
      process.stderr.write(`adash: ${e.message}\n`);
    }
    return e.exitCode;
  }
}

process.exitCode = await main(process.argv.slice(2));
