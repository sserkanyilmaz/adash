# adash-voice

Speech-to-text gateway for the adash microphone and message box. Optional: adash runs fine
without it, and the mic button stays hidden until `ADASH_VOICE_URL` is set.

```
browser mic / message box -> adash POST /api/voice -> adash-voice (faster-whisper) -> adash-agent POST /run
```

- `POST /voice`: body is raw audio (webm, ogg, mp4, wav) or JSON `{text}` (a typed message, no
  transcription). Header `X-Voice-Key`. Answers `{text, delivered, run?, error?}`.
- `GET /health`: `{ok, model, device, agent}`.

adash adds the board open in the browser as `X-Adash-Board` / `X-Adash-Board-Name`
(URL-encoded); the service passes it to the agent as `board: {id, name}`. Transcripts and keys
are not logged, only lengths and timings.

## Files

| file | installed to |
|---|---|
| `adash_voice.py` | `/opt/adash-voice/adash_voice.py` |
| `adash-voice.service` | `/etc/systemd/system/adash-voice.service` |
| your settings | `/etc/adash-voice.env` (`chmod 600`, read by systemd as root) |

## Model

Default `large-v3-turbo`. On a GPU (`VOICE_DEVICE=cuda`, float16) a short command takes about
0.5 s. If CUDA is missing or the GPU is full, the service falls back to CPU int8, which takes
10-15 s per command. Smaller models are faster on CPU but noticeably worse on non-English and
mixed-language sentences. `VOICE_PROMPT` primes the model with an example sentence so terms like
widget, dashboard and todo come out right; set it to an example sentence in your language.

## Environment (`/etc/adash-voice.env`)

| variable | default | meaning |
|---|---|---|
| `VOICE_HOST` | `172.17.0.1` | listen address. The default is the docker bridge, so only containers on this host (and the host) reach it. |
| `VOICE_PORT` | `4323` | listen port |
| `VOICE_KEY` | empty | required `X-Voice-Key`; same value as `ADASH_VOICE_KEY` in adash. Empty = no check (do not leave it empty). |
| `VOICE_MODEL` | `large-v3-turbo` | faster-whisper model name |
| `VOICE_DEVICE` | `cuda` | `cuda` tries the GPU first; anything else = CPU |
| `VOICE_COMPUTE` | `float16` | GPU compute type |
| `VOICE_THREADS` | `10` | CPU threads for the CPU fallback |
| `VOICE_PROMPT` | short English example | initial prompt for the model (whisper `initial_prompt`). Set this to an example sentence in your language, e.g. a typical dashboard command. |
| `VOICE_AGENT_URL` | empty | adash-agent endpoint, e.g. `http://192.0.2.20:4324/run`. Empty = transcripts are not delivered. |
| `VOICE_AGENT_KEY` | empty | sent as `X-Agent-Key`; same value as `AGENT_KEY` in adash-agent |

Example:

```sh
VOICE_KEY=<long random string>
VOICE_AGENT_URL=http://192.0.2.20:4324/run
VOICE_AGENT_KEY=<another long random string>
```

## Install

```sh
# 1. faster-whisper for the user that runs the service (the unit uses the placeholder user `voice`).
sudo useradd --system --create-home voice
sudo -u voice pip install --user faster-whisper

# 2. Service files.
sudo install -d /opt/adash-voice
sudo install -m 644 adash_voice.py /opt/adash-voice/
sudo install -m 600 /dev/null /etc/adash-voice.env   # then fill it in (see above)
sudo install -m 644 adash-voice.service /etc/systemd/system/
# Edit User= and ReadWritePaths= in the unit if you use another user.
sudo systemctl daemon-reload
sudo systemctl enable --now adash-voice
```

The first start downloads the model into the user's `~/.cache/huggingface`.

Update: copy the new `adash_voice.py` to `/opt/adash-voice/` and `sudo systemctl restart adash-voice`.
Change the model: set `VOICE_MODEL=` in `/etc/adash-voice.env`, then restart.

Health and logs:

```sh
curl http://172.17.0.1:4323/health      # {"ok":true,"model":"large-v3-turbo","device":"cuda","agent":true}
journalctl -u adash-voice -f
```

## Connecting adash

When adash runs in Docker on the same host (see `docker-compose.yml`, which maps
`host.docker.internal` to the host gateway), set in adash's environment:

```sh
ADASH_VOICE_URL=http://host.docker.internal:4323/voice
ADASH_VOICE_KEY=<same as VOICE_KEY>
ADASH_HTTPS_URL=https://adash.example   # optional, see below
```

Browsers allow the microphone only on https (or localhost). Put adash behind something that
serves it over https with a certificate the device trusts, for example `tailscale serve` or any
reverse proxy. `ADASH_HTTPS_URL` is that https address; when the page is opened over plain http,
the mic button points the user there. The CLI can keep using plain http.

The agent side is described in [../adash-agent/README.md](../adash-agent/README.md).
