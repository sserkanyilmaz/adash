#!/usr/bin/env node
// adash-agent: runs the dashboard's voice/typed commands with Claude Code (headless),
// falling back to Codex when Claude fails. No dependencies; Node 22+.
//
//   POST /run     {text, typed?, lang?, board?: {id, name}}  header X-Agent-Key  -> 202 {run}
//   GET  /health  {ok, busy, queued, order}
//
// Each run reports progress to adash (POST /api/agent/event: started -> done|failed); the
// agent itself changes the board with the `adash` CLI, which names it via ADASH_ACTOR.
// Runs are queued and executed one at a time. Claude keeps one conversation (--resume)
// that is restarted after AGENT_SESSION_IDLE_MIN minutes of quiet.
//
// Containment (the agents read text from the user and from the web, so treat them as untrusted):
// - Agents run with HOME=<state>/home: their own claude/codex logins, none of the user's files.
// - Agents never get the adash token. Their `adash` CLI talks to a unix socket (<state>/sock/adash.sock)
//   that this service proxies to ADASH_URL, adding the token. Only /api/* is proxied.
// - Claude: Bash limited to `adash ...` (no web tools, no file tools). Codex: workspace-write sandbox
//   with networking off (the socket is its only way to the board).
// - The `adash` wrapper runs Node's permission model: the CLI reads files only from the work dir.
// The systemd unit (deploy/adash-agent) adds the rest: home dirs hidden, no LAN except adash.

import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
const HERE = dirname(fileURLToPath(import.meta.url));
const HOST = env.AGENT_HOST || '127.0.0.1';
const PORT = Number(env.AGENT_PORT || 4324);
const KEY = env.AGENT_KEY || '';
const ADASH_URL = (env.ADASH_URL || 'http://localhost:4321').replace(/\/+$/, '');
const ADASH_TOKEN = env.ADASH_TOKEN || '';
const ADASH_CLI = resolve(env.ADASH_CLI || join(HERE, '..', 'cli', 'adash.mjs'));
const STATE = resolve(env.AGENT_WORKDIR || join(HERE, 'state'));
/** cwd of the agents; the only folder the adash CLI may read files from. */
const WORKDIR = join(STATE, 'work');
/** HOME of the agents: holds their own claude / codex logins. */
const AGENT_HOME = join(STATE, 'home');
const SOCK_DIR = join(STATE, 'sock');
const SOCKET = join(SOCK_DIR, 'adash.sock');
const STATE_FILE = join(STATE, 'agent-state.json');
/**
 * Optional: run claude/codex as this other user (via setpriv, all capabilities dropped), so they
 * cannot read this service's /proc/<pid>/environ (ADASH_TOKEN, AGENT_KEY). Needs CAP_SETUID,
 * CAP_SETGID, CAP_SETPCAP and CAP_KILL (see the systemd unit). Its group must be this service's group.
 */
const RUN_AS = env.AGENT_RUN_AS || '';
const CLAUDE_BIN = env.CLAUDE_BIN || 'claude';
const CLAUDE_MODEL = env.CLAUDE_MODEL || '';
const CODEX_BIN = env.CODEX_BIN || 'codex';
const CODEX_MODEL = env.CODEX_MODEL || '';
/** "claude,codex" = Claude first, Codex if Claude fails. */
const ORDER = (env.AGENT_ORDER || 'claude,codex').split(',').map((s) => s.trim()).filter(Boolean);
const TURN_TIMEOUT_MS = Number(env.AGENT_TURN_TIMEOUT || 300) * 1000;
const SESSION_IDLE_MS = Number(env.AGENT_SESSION_IDLE_MIN || 120) * 60_000;
const TEXT_MAX = 4000;
const REPLY_MAX = 8000;

if (!KEY) {
  console.error('AGENT_KEY is required (shared with the voice service)');
  process.exit(1);
}
// Shared with the agents' user through the group: work dir and HOME writable, socket dir reachable.
for (const d of [WORKDIR, AGENT_HOME, SOCK_DIR]) {
  mkdirSync(d, { recursive: true });
  chmodSync(d, RUN_AS ? (d === SOCK_DIR ? 0o750 : 0o770) : 0o700);
}
if (RUN_AS) chmodSync(STATE, 0o750);

// `adash` on PATH for the agent: the repo's CLI under Node's permission model (reads: CLI + work dir only).
const BIN_DIR = mkdtempSync(join(tmpdir(), 'adash-agent-bin-'));
writeFileSync(
  join(BIN_DIR, 'adash'),
  `#!/bin/sh\nexec "${process.execPath}" --permission --allow-fs-read="${ADASH_CLI}" --allow-fs-read="${WORKDIR}" --allow-fs-read="${SOCK_DIR}" "${ADASH_CLI}" "$@"\n`,
  { mode: 0o755 },
);
// The agents' user (AGENT_RUN_AS) must reach the wrapper; it holds no secrets.
chmodSync(BIN_DIR, 0o755);
process.on('exit', () => rmSync(BIN_DIR, { recursive: true, force: true }));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
const PATH = [BIN_DIR, dirname(resolve(env.CLAUDE_BIN || '/usr/bin/x')), dirname(resolve(env.CODEX_BIN || '/usr/bin/x')), '/usr/local/bin:/usr/bin:/bin'].join(':');
/** The agents' whole environment: nothing inherited (no ADASH_TOKEN, no AGENT_KEY). */
const BASE_ENV = { PATH, HOME: AGENT_HOME, LANG: env.LANG || 'C.UTF-8', USER: env.USER || 'agent', DISABLE_AUTOUPDATER: '1' };

const SYSTEM = `You are the agent of an adash board. adash is a Freeform-style infinite canvas dashboard.
The user writes to you from the board's microphone or message box.
- Change the board only with the \`adash\` command. For a command you don't know, run \`adash <command> --help\` first; for an overview, \`adash help\`.
- Run every command on its own: no pipes (|), &&, ;, redirects or subshells; they are not allowed.
- Before placing a new widget, find free space with \`adash ls --board <board>\`. Unless the user names another board, work on the open board (ADASH_BOARD is already set to it).
- Voice commands were transcribed from speech and may contain mistakes; pick the most likely meaning.
- When done, reply in the language the user wrote in, in 1-3 short sentences: what you did (or the answer to the question). Do not use markdown headings.`;

// ---------------------------------------------------------------------------

const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);

function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}
function writeState(s) {
  writeFileSync(STATE_FILE, JSON.stringify(s), { mode: 0o600 });
}

async function report(run, status, by, text) {
  const body = { run, status, by, ...(text ? { text: String(text).slice(0, REPLY_MAX) } : {}) };
  try {
    const res = await fetch(`${ADASH_URL}/api/agent/event`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ADASH_TOKEN ? { authorization: `Bearer ${ADASH_TOKEN}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) log(`report ${run} ${status}: HTTP ${res.status}`);
  } catch (e) {
    log(`report ${run} ${status}: ${e?.name ?? e} ${e?.cause?.code ?? ""}`);
  }
}

/** Runs a command; resolves {code, stdout, stderr, timedOut}. Never rejects. */
function exec(cmd, args, extraEnv) {
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      const [c, a] = RUN_AS
        ? [
            'setpriv',
            [`--reuid=${RUN_AS}`, `--regid=${process.getgid()}`, '--clear-groups', '--inh-caps=-all', '--ambient-caps=-all', '--bounding-set=-all', '--no-new-privs', '--', cmd, ...args],
          ]
        : [cmd, args];
      child = spawn(c, a, { cwd: WORKDIR, env: { ...BASE_ENV, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (e) {
      return done({ code: -1, stdout, stderr: String(e), timedOut });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* gone */
      }
    }, TURN_TIMEOUT_MS);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: stderr + String(e), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr, timedOut });
    });
  });
}

function agentEnv(by, board) {
  return {
    ADASH_SOCKET: SOCKET,
    ADASH_ACTOR: by,
    ...(board ? { ADASH_BOARD: board.id } : {}),
  };
}

function promptOf(job) {
  const where = job.board ? `Open board: "${job.board.name}" (id: ${job.board.id}).` : 'Open board unknown; check with `adash boards`.';
  const how = job.typed ? 'Typed in the message box' : 'Spoken into the microphone (transcribed)';
  return `${how}. ${where}\n\nMessage: ${job.text}`;
}

/** Claude Code, headless. Only `adash ...` shell commands are allowed (no web, file or MCP tools). */
async function runClaude(job) {
  const st = readState();
  const fresh = !st.sid || Date.now() - (st.at || 0) > SESSION_IDLE_MS;
  const args = [
    '-p',
    promptOf(job),
    '--output-format',
    'json',
    '--tools',
    'Bash',
    '--allowedTools',
    'Bash(adash:*)',
    '--permission-mode',
    'dontAsk',
    '--strict-mcp-config',
    // Only this folder's settings: no user hooks or plugins in the agent's turns.
    '--setting-sources',
    'project',
    '--append-system-prompt',
    SYSTEM,
  ];
  if (CLAUDE_MODEL) args.push('--model', CLAUDE_MODEL);
  if (!fresh) args.push('--resume', st.sid);
  const r = await exec(CLAUDE_BIN, args, agentEnv('claude', job.board));
  let out;
  try {
    out = JSON.parse(r.stdout.trim().split('\n').pop() || '');
  } catch {
    out = undefined;
  }
  if (r.timedOut) throw new Error('claude: timed out');
  if (!out || r.code !== 0 || out.is_error) {
    // A stale session id: forget it so the next try starts clean.
    if (!fresh) writeState({});
    const why = (out && typeof out.result === 'string' && out.result) || r.stderr.trim().split('\n').pop() || `exit ${r.code}`;
    throw new Error(`claude: ${why.slice(0, 300)}`);
  }
  writeState({ sid: out.session_id, at: Date.now() });
  log(`claude ok run=${job.run} turns=${out.num_turns} ${Math.round((out.duration_ms || 0) / 1000)}s resumed=${!fresh}`);
  return String(out.result || '').trim() || 'Done.';
}

/** Codex fallback: workspace-write sandbox, network off (adash via the unix socket). No conversation memory. */
async function runCodex(job) {
  const outFile = join(WORKDIR, `.codex-last-${job.run}.txt`);
  const args = [
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '-s',
    'workspace-write',
    '-c',
    'sandbox_workspace_write.network_access=false',
    '-c',
    `sandbox_workspace_write.writable_roots=["${SOCK_DIR}"]`,
    '-o',
    outFile,
  ];
  if (CODEX_MODEL) args.push('-m', CODEX_MODEL);
  args.push(`${SYSTEM}\n\n${promptOf(job)}`);
  const r = await exec(CODEX_BIN, args, agentEnv('codex', job.board));
  let text = '';
  try {
    text = readFileSync(outFile, 'utf8').trim();
  } catch {
    /* no answer file */
  }
  rmSync(outFile, { force: true });
  if (r.timedOut) throw new Error('codex: timed out');
  if (r.code !== 0) throw new Error(`codex: ${(r.stderr.trim().split('\n').pop() || `exit ${r.code}`).slice(0, 300)}`);
  log(`codex ok run=${job.run}`);
  return text || 'Done.';
}

const RUNNERS = { claude: runClaude, codex: runCodex };

// ---------------------------------------------------------------------------

const queue = [];
let busy = false;

async function pump() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  const errors = [];
  let ok = false;
  for (const by of ORDER) {
    const runner = RUNNERS[by];
    if (!runner) continue;
    await report(job.run, 'started', by);
    try {
      const reply = await runner(job);
      await report(job.run, 'done', by, reply);
      ok = true;
      break;
    } catch (e) {
      log(`run=${job.run} ${e.message}`);
      errors.push(e.message);
    }
  }
  if (!ok) await report(job.run, 'failed', ORDER[ORDER.length - 1] || 'claude', errors.join(' · ') || 'no agent');
  busy = false;
  void pump();
}

function keyOk(got) {
  const a = Buffer.from(String(got || ''));
  const b = Buffer.from(KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

// ---------------------------------------------------------------------------
// adash proxy on a unix socket: the agents' only way to the board.

const PROXY_BODY_MAX = 20 * 1024 * 1024;
const PASS_HEADERS = ['content-type', 'accept', 'x-adash-actor'];

const proxy = createServer((req, res) => {
  const path = req.url || '/';
  if (!/^\/api\//.test(path) || path.startsWith('/api/agent/')) return send(res, 403, { error: 'not allowed through the agent proxy' });
  const target = new URL(ADASH_URL + path);
  const headers = {};
  for (const h of PASS_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];
  if (ADASH_TOKEN) headers.authorization = `Bearer ${ADASH_TOKEN}`;
  if (req.headers['content-length']) {
    if (Number(req.headers['content-length']) > PROXY_BODY_MAX) return send(res, 413, { error: 'too large' });
    headers['content-length'] = req.headers['content-length'];
  }
  const up = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, { method: req.method, headers, timeout: 60_000 }, (r) => {
    const out = {};
    for (const h of ['content-type', 'content-length']) if (r.headers[h]) out[h] = r.headers[h];
    res.writeHead(r.statusCode || 502, out);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', () => {
    if (!res.headersSent) send(res, 502, { error: 'adash unreachable' });
    else res.destroy();
  });
  let seen = 0;
  req.on('data', (d) => {
    seen += d.length;
    if (seen > PROXY_BODY_MAX) {
      up.destroy();
      req.destroy();
    }
  });
  req.pipe(up);
});
rmSync(SOCKET, { force: true });
proxy.listen(SOCKET, () => {
  // The agents' user reaches the socket through the group.
  if (RUN_AS) chmodSync(SOCKET, 0o660);
  log(`adash proxy on ${SOCKET}${RUN_AS ? ` · agents run as ${RUN_AS}` : ''}`);
});

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, { ok: true, busy, queued: queue.length, order: ORDER });
  }
  if (req.method !== 'POST' || req.url !== '/run') return send(res, 404, { error: 'not found' });
  if (!keyOk(req.headers['x-agent-key'])) return send(res, 401, { error: 'unauthorized' });
  let raw = '';
  req.on('data', (d) => {
    raw += d;
    if (raw.length > 64 * 1024) req.destroy();
  });
  req.on('end', () => {
    let b;
    try {
      b = JSON.parse(raw);
    } catch {
      return send(res, 400, { error: 'bad json' });
    }
    const text = typeof b?.text === 'string' ? b.text.trim().slice(0, TEXT_MAX) : '';
    if (!text) return send(res, 400, { error: 'text is required' });
    const bd = b.board;
    const board =
      bd && typeof bd.id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(bd.id)
        ? { id: bd.id, name: typeof bd.name === 'string' && bd.name.trim() ? bd.name.trim().slice(0, 80) : bd.id }
        : undefined;
    const run = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    queue.push({ run, text, typed: Boolean(b.typed), board });
    log(`queued run=${run} typed=${Boolean(b.typed)} chars=${text.length} board=${board?.id ?? '-'}`);
    send(res, 202, { run, queued: queue.length - 1 + (busy ? 1 : 0) });
    void pump();
  });
});

server.listen(PORT, HOST, () => log(`adash-agent on ${HOST}:${PORT} · adash=${ADASH_URL} · order=${ORDER.join('>')} · workdir=${WORKDIR}`));
