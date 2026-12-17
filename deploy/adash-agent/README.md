# adash-agent

Runs the dashboard's voice and typed commands with Claude Code in headless mode, falling back to
Codex when Claude fails. The agent changes the board only through the `adash` CLI. Optional:
adash works without it. Code: [`agent/adash-agent.mjs`](../../agent/adash-agent.mjs) (Node, no
dependencies).

```
adash-voice --POST /run--> adash-agent --spawns--> claude -p ... (or codex exec ...)
                                |                        |
                                |                        +-- adash CLI --> unix socket --> adash-agent proxy --> adash /api/*
                                +-- POST /api/agent/event (started, done, failed) --> adash --> SSE "agent" event --> browser
```

- `POST /run` `{text, typed?, lang?, board?: {id, name}}` with header `X-Agent-Key` answers
  `202 {run, queued}`. Runs are queued and executed one at a time.
- `GET /health` answers `{ok, busy, queued, order}`.
- Claude keeps one conversation (`--resume`) that restarts after `AGENT_SESSION_IDLE_MIN`
  minutes of quiet. Codex runs are ephemeral.
- Each agent's board writes carry `ADASH_ACTOR=claude` or `codex`, and `ADASH_BOARD` is set to
  the board open in the browser, so the page can show who is working and where.

## Threat model

The agents read text nobody vetted: the voice transcript (whatever was said near the mic, or sent
to `/api/voice`) and the board itself, which holds page titles and descriptions that
`/api/preview` fetched from arbitrary websites for link and web widgets. Any of it can carry a
prompt injection. So the agent is treated as untrusted: it should be able to change the board and
nothing else, and must not reach the adash token, the user's files, logins or LAN.

## Containment layers

| layer | where | what it stops |
|---|---|---|
| Own system user `adash-agent` | `useradd`, unit `User=` | no access to the user's files, processes or sockets |
| Agents as a second user `adash-run` | unit `AGENT_RUN_AS`, `setpriv` in `adash-agent.mjs` | claude/codex run with every capability dropped and a uid other than the service's, so they cannot read the service's `/proc/<pid>/environ` (`ADASH_TOKEN`, `AGENT_KEY`) or signal it |
| Own `HOME` (`/var/lib/adash-agent/home`) | `adash-agent.mjs`, unit | the agents use their own Claude/Codex logins, never yours |
| Clean environment | `adash-agent.mjs` (`BASE_ENV`) | agents inherit only `PATH`, `HOME`, `LANG`, `USER`; never `ADASH_TOKEN` or `AGENT_KEY` |
| Unix-socket proxy | `adash-agent.mjs` | the CLI talks to `<state>/sock/adash.sock`; the service adds the token. Only `/api/*` passes, `/api/agent/*` is refused (agents cannot fake progress events), bodies are capped at 20 MB |
| Claude tool limits | `--tools Bash --allowedTools 'Bash(adash:*)' --permission-mode dontAsk --strict-mcp-config --setting-sources project` | only `adash ...` commands run; no web, file or MCP tools; no user hooks or plugins |
| Codex sandbox | `exec -s workspace-write`, `sandbox_workspace_write.network_access=false` | no network; the socket dir is added as a writable root so the unix socket, its only way to the board, works |
| Node permission model on the CLI | the `adash` wrapper on the agents' `PATH` runs `node --permission --allow-fs-read=<cli> --allow-fs-read=<work dir> --allow-fs-read=<socket dir>` | the CLI (e.g. `adash img <file>`) can read only the work dir; no file writes, no child processes |
| systemd sandbox | `adash-agent.service` | `ProtectHome=tmpfs` (every `/home` and `/root` hidden), `ProtectSystem=strict` (read-only except the state dir), `PrivateTmp`, `NoNewPrivileges`, docker/containerd sockets and `/etc/adash-agent.env` made inaccessible |
| Egress filter | `firewall.sh` (iptables/ip6tables `owner` match on the user) | no new connections to private, CGNAT/tailnet or link-local ranges except `ADASH_HOST:ADASH_PORT`; the internet stays open for the model APIs |

### Why iptables and not `IPAddressDeny`

systemd's `IPAddressDeny=` uses cgroup BPF, which inside an LXC container can silently do nothing:
the unit starts and nothing is filtered. `firewall.sh` uses an iptables `owner` match instead,
which works in the container's own network namespace. The unit runs it as root before start
(`ExecStartPre=+`) and removes it after stop.

The chain's first rule accepts `ESTABLISHED,RELATED` traffic. The voice service connects to
`/run` from a LAN address; without that rule the replies to it would hit the private-range
`REJECT` rules. Only new outgoing connections are filtered.

`ADASH_URL` must point straight at `ADASH_HOST:ADASH_PORT` (not at a reverse proxy on another
host), because that is the only LAN address the filter lets through.

### Known limits

- Codex can run shell commands inside its sandbox and read files that `adash-run` can read,
  including its own Codex login in `<state>/home/.codex`. It has no network, so anything it reads
  could only end up on the board.
- The agents can change or delete anything on the board. Keep backups of `adash.db`.

## Install

Needs Linux with systemd and iptables, Node 22 with `--permission` support at `/usr/bin/node`,
and Claude Code and/or Codex installed with npm (`npm install -g @anthropic-ai/claude-code
@openai/codex`). From the repo root:

```sh
# 1. Users and files. adash-run (the agents) shares adash-agent's group.
sudo useradd --system adash-agent
sudo useradd --system -g adash-agent --no-create-home --shell /usr/sbin/nologin adash-run
sudo install -d /opt/adash-agent/deploy
sudo cp -r agent cli /opt/adash-agent/
sudo install -m 755 deploy/adash-agent/firewall.sh deploy/adash-agent/login.sh /opt/adash-agent/deploy/

# 2. Settings: AGENT_KEY (same as VOICE_AGENT_KEY in adash-voice), ADASH_URL, ADASH_TOKEN.
sudo install -m 600 deploy/adash-agent/adash-agent.env.example /etc/adash-agent.env
sudo nano /etc/adash-agent.env

# 3. Unit. Edit CLAUDE_BIN, CODEX_BIN and BindReadOnlyPaths (your npm install path) first.
#    Put your adash server address in a drop-in, so updating the unit does not reset it:
sudo install -m 644 deploy/adash-agent/adash-agent.service /etc/systemd/system/
sudo mkdir -p /etc/systemd/system/adash-agent.service.d
printf '[Service]\nEnvironment=ADASH_HOST=<adash server IP>\n' | sudo tee /etc/systemd/system/adash-agent.service.d/local.conf
sudo systemctl daemon-reload
sudo systemctl enable --now adash-agent      # creates /var/lib/adash-agent/{work,home,sock}

# 4. The agent's own logins (run after the first start, which creates the state dirs).
#    NPM=/your/npm/prefix overrides the default path in login.sh.
sudo sh /opt/adash-agent/deploy/login.sh claude
sudo sh /opt/adash-agent/deploy/login.sh codex
sudo sh /opt/adash-agent/deploy/login.sh status
```

`login.sh` runs the CLIs as `adash-run` with the same `HOME` and `ProtectHome` as the service,
so the credentials land in `/var/lib/adash-agent/home`, not in your home directory.

Then point adash-voice at it: `VOICE_AGENT_URL=http://<agent host>:4324/run`,
`VOICE_AGENT_KEY=<AGENT_KEY>` (see [../adash-voice/README.md](../adash-voice/README.md)).
The example env listens on `0.0.0.0` so the voice service can reach it; `/run` requires
`X-Agent-Key`.

Check it:

```sh
curl http://127.0.0.1:4324/health
journalctl -u adash-agent -f        # run ids, lengths, timings and error messages
sudo iptables -S ADASH_AGENT_OUT
```

## Environment

| variable | default | meaning |
|---|---|---|
| `AGENT_KEY` | required | shared secret, checked against `X-Agent-Key` |
| `AGENT_HOST` / `AGENT_PORT` | `127.0.0.1` / `4324` | listen address |
| `ADASH_URL` | `http://localhost:4321` | adash server, reached directly |
| `ADASH_TOKEN` | empty | adash token; used only by the service (proxy and progress events) |
| `ADASH_CLI` | `../cli/adash.mjs` | the CLI the wrapper runs |
| `AGENT_WORKDIR` | `agent/state` | state dir (`work/`, `home/`, `sock/`, `agent-state.json`) |
| `CLAUDE_BIN` / `CODEX_BIN` | `claude` / `codex` | binaries |
| `CLAUDE_MODEL` / `CODEX_MODEL` | CLI default | model override |
| `AGENT_ORDER` | `claude,codex` | runners to try, in order |
| `AGENT_TURN_TIMEOUT` | `300` | seconds per run before the process group is killed |
| `AGENT_SESSION_IDLE_MIN` | `120` | minutes of quiet before Claude starts a new conversation |

`firewall.sh` reads `ADASH_HOST` (required), `ADASH_PORT` (default `4321`) and `AGENT_USER`
(default `adash-agent`).
