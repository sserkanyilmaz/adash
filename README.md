# adash

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.jpg">
  <img alt="An adash board with notes, charts, a photo, players and live JS cards: a self-solving Rubik's cube, Game of Life, flocking, sorting and a self-playing Snake" src="docs/screenshot-light.jpg">
</picture>

A self-hosted, infinite canvas dashboard in the style of Apple Freeform. Drop photos, pan in every
direction, zoom, and put live data widgets, media and planning tools side by side. You edit it in
the browser; AI agents edit it through a zero-dependency CLI or the HTTP API. Every widget is a
database row, and the browser shows every change live over SSE.

Stack: Node 22 + Hono + SQLite (`node:sqlite`, no native deps) on the server, React 18 + Vite in
the browser, a plain Node script as the CLI. Design notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Widgets

13 types:

| group | types |
|---|---|
| Data | `log` (dated rows with signed amounts, total, sparkline), `stat` (one big number), `chart` (line or bar), `table`, `custom` (your HTML in a sandboxed iframe; with JS it becomes a live card) |
| Media | `image` (photo), `embed` (YouTube / Spotify player), `web` (mini browser), `link` (preview card) |
| Plan | `note` (markdown), `todo` (checklist), `sticky` (colored paper note), `frame` (titled area that groups widgets) |

There can be several boards (tabs at the top), each its own canvas. Coordinates are world pixels:
`x` and `y` may be negative and there is no edge; `z` is the stacking order (higher = in front).

## Using the canvas

- **Pan:** drag empty space, scroll with two fingers or the mouse wheel, or hold Space and drag.
- **Zoom:** pinch, Cmd/Ctrl + wheel, the - % + buttons at the bottom right, fit-all, Cmd 0 / Cmd + / Cmd -.
- **Add:** the "+" button or double-click on empty space; drag image files in; paste an image, a YouTube/Spotify link (player), another link (preview card) or plain text (sticky note).
- **Edit:** click to select. Drag by the title strip (sticky, photo and frame: anywhere), resize from the corner, Shift for multi-select, Delete to remove (undo for 5 s), arrow keys move 1 px (Shift: 10 px). Positions snap to an 8 px grid; hold Alt to place freely.

## Run

Needs Node 22.5+ and pnpm 10.

```sh
pnpm install
pnpm build          # builds the web UI into web/dist
pnpm start          # API + UI on http://localhost:4321
```

Development: `pnpm dev:server` and, in a second terminal, `pnpm dev:web` (Vite; `/api` and
`/uploads` are proxied to the server).

Docker:

```sh
docker compose up -d --build   # http://localhost:4321; data in the adash-data volume: /data/adash.db + /data/uploads/
```

Older databases are migrated on first start (`PRAGMA user_version`, one transaction, no rows
lost). Back up `adash.db` before upgrading anyway.

### Environment

Server:

| variable | default | meaning |
|---|---|---|
| `PORT` | `4321` | server port |
| `HOST` | all interfaces | listen address. `HOST=127.0.0.1` for this machine only. Leave it empty in Docker. |
| `ADASH_DB` | `./data/adash.db` | SQLite file. Uploaded photos go to `uploads/` next to it. |
| `ADASH_TOKEN` | none | When set, every non-GET `/api` request and `/api/preview` need `Authorization: Bearer <token>`. Open `http://localhost:4321/?token=<token>` once in each browser; the page stores it. Set a token whenever the server is reachable from other machines. |
| `ADASH_VOICE_URL` | none | Voice service endpoint, e.g. `http://host.docker.internal:4323/voice`. Unset = voice off and the mic button hidden. |
| `ADASH_VOICE_KEY` | none | Sent to the voice service as `X-Voice-Key`. |
| `ADASH_HTTPS_URL` | none | The https address of this dashboard. Browsers allow the mic only on https; when the page is opened over http, the mic button offers to switch to this address. |

CLI:

| variable | default | meaning |
|---|---|---|
| `ADASH_URL` | `http://localhost:4321` | server the CLI talks to |
| `ADASH_TOKEN` | none | sent as `Authorization: Bearer <token>` |
| `ADASH_ACTOR` | none | names the writer (e.g. `claude`); the page shows those writes as agent progress |
| `ADASH_BOARD` | first board | default board for new widgets |
| `ADASH_SOCKET` | none | talk HTTP over this unix socket instead of `ADASH_URL` (used by adash-agent) |

### Security notes

- JSON writes must be sent as `Content-Type: application/json`, which stops other sites from writing through your browser.
- Uploads: PNG, JPEG, WebP, GIF or AVIF only, max 15 MB, checked by their content bytes; SVG and HTML are rejected.
- `custom` widgets run in `<iframe sandbox="allow-scripts">` without same-origin access; they cannot reach the API or cookies.
- `/api/preview` (link cards) fetches only http(s) and never returns the page itself, but it can reach addresses on your LAN. That is why it needs the token when one is set.

### Home Screen (iPhone / iPad)

The UI ships a web app manifest and icons (`web/public`). In Safari, Share > Add to Home Screen
opens adash full screen like an app. The microphone needs the https address (`ADASH_HTTPS_URL`),
so add that one to the Home Screen if you use voice.

## Demo board

`examples/demo-seed.sh` fills a board called "Demo" with one of every widget type and the live
cards in `examples/cards/` (self-solving Rubik's cube, Game of Life, flocking, sorting, a Snake
that plays itself, live weather and Bitcoin price, analog clock, habit tracker), one widget at a
time so you can watch it fill:

```sh
ADASH_URL=http://localhost:4321 bash examples/demo-seed.sh      # DELAY=0 for no pauses
```

It deletes the board "Demo" (`BOARD=...` to pick another) before it starts.

## CLI

`cli/adash.mjs` has no dependencies: run `node cli/adash.mjs ...`, or `adash ...` after
`pnpm link --global`.

```sh
adash img ./holiday.jpg --caption "Beach"         # uploads + creates a photo widget
adash embed "https://youtu.be/dQw4w9WgXcQ"
adash sticky "Buy milk" --color pink
adash new todo "Tasks" --id tasks
adash todo tasks "Pay the bill"                   # adds a row; ids: adash get tasks
adash done tasks <itemId>
adash frame "Week plan" --x -600 --y -400
adash move tasks --x -560 --y -340 --z 10

adash ls                                          # type, id, x,y, w x h, z, plus free spots
adash api GET /api/schema                         # raw API
```

All commands: `adash --help`; one command: `adash <command> --help`. The guide for AI agents
(canvas model, placement rules, live JS cards, every command with examples) is
[cli/README.md](cli/README.md). In short: look first with `adash ls --json` / `adash schema --json`,
reuse existing widgets, place new ones in free space. Types: `shared/types.ts`.

## Optional: voice + agent

The mic button and message box let you tell an agent what to put on the board. Nothing here is
needed for the dashboard itself.

```
browser (mic or message box)
  -> adash POST /api/voice                   (audio or {text}, plus the open board)
  -> adash-voice                             (faster-whisper speech-to-text)
  -> adash-agent POST /run                   (queue, one run at a time)
  -> Claude Code headless (Codex as fallback)
  -> adash CLI -> unix-socket proxy in adash-agent (adds the token) -> adash /api/*
adash-agent -> POST /api/agent/event -> SSE "agent" events -> progress and reply in the browser
```

- [deploy/adash-voice](deploy/adash-voice/README.md): a small Python service. `large-v3-turbo` takes about 0.5 s per command on a GPU and 10-15 s on CPU.
- [deploy/adash-agent](deploy/adash-agent/README.md): a Node service that runs Claude Code / Codex.

The agents read untrusted text (the transcript, and web page titles stored on the board), so
adash-agent contains them:

- its own system user, with its own `HOME` and its own Claude/Codex logins;
- agents never see the adash token: their CLI talks to a unix socket that the service proxies to `/api/*`;
- Claude may only run `adash` through Bash (no web, file or MCP tools); Codex runs in its sandbox with networking off;
- the CLI runs under Node's permission model and can read only the agent's work dir;
- an iptables owner filter blocks every LAN/tailnet address except the adash server (systemd's `IPAddressDeny` does nothing inside LXC);
- a hardened systemd unit hides `/home`, `/root` and the docker socket and keeps the filesystem read-only.

## Checks

```sh
pnpm typecheck && pnpm test && node --test cli/ && pnpm build
pnpm e2e            # real server (port 4341) + real CLI: upload, preview, todo, move, z, migration
bash scripts/check-public.sh   # no hostnames, LAN addresses or secrets in the tree
```

## License

MIT, see [LICENSE](LICENSE).
