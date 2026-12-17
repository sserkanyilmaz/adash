#!/usr/bin/env python3
"""adash-voice: speech -> text -> agent gateway for the adash microphone and message box.

Flow: the adash server POSTs audio here -> faster-whisper (GPU, CPU fallback) transcribes it ->
the text goes to adash-agent (agent/adash-agent.mjs), which runs Claude Code (Codex as fallback)
and reports progress back to adash.

- POST /voice   body = raw audio (webm/ogg/mp4/wav) or JSON {text} (typed message), header X-Voice-Key.
                Answer {text, delivered, run?, error?}.
- GET  /health  {ok, model, device, agent}
"""

from __future__ import annotations

import hmac
import io
import json
import os
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from faster_whisper import WhisperModel

LISTEN = (os.environ.get("VOICE_HOST", "172.17.0.1"), int(os.environ.get("VOICE_PORT", "4323")))
KEY = os.environ.get("VOICE_KEY", "")
MODEL_NAME = os.environ.get("VOICE_MODEL", "large-v3-turbo")
# adash-agent: POST {text, typed, lang, board} with X-Agent-Key -> {run}.
AGENT_URL = os.environ.get("VOICE_AGENT_URL", "")
AGENT_KEY = os.environ.get("VOICE_AGENT_KEY", "")
MAX_BODY = 10 * 1024 * 1024
# Whisper initial prompt: an example sentence in the speaker's language that primes vocabulary
# (widget, dashboard, todo). Owners set their own via VOICE_PROMPT.
PROMPT = os.environ.get(
    "VOICE_PROMPT",
    "Add a timer to the board. Put a web widget with Hacker News on the dashboard, add a todo item and a sticky note.",
)

DEVICE = os.environ.get("VOICE_DEVICE", "cuda")


def load_model() -> tuple[WhisperModel, str]:
    """GPU first (under 1 s per command); CPU int8 if the GPU is missing or full (10-15 s)."""
    if DEVICE == "cuda":
        try:
            m = WhisperModel(MODEL_NAME, device="cuda", compute_type=os.environ.get("VOICE_COMPUTE", "float16"))
            return m, "cuda"
        except Exception as exc:
            print(f"cuda unavailable ({type(exc).__name__}), falling back to cpu", flush=True)
    return WhisperModel(MODEL_NAME, device="cpu", compute_type="int8", cpu_threads=int(os.environ.get("VOICE_THREADS", "10"))), "cpu"


model, RUNS_ON = load_model()
lock = threading.Lock()


def transcribe(audio: bytes) -> tuple[str, str]:
    with lock:
        segments, info = model.transcribe(io.BytesIO(audio), beam_size=5, vad_filter=True, initial_prompt=PROMPT)
        text = " ".join(s.text.strip() for s in segments).strip()
    return text, info.language


def board_of(headers) -> dict | None:
    """The board open in the browser (adash sends X-Adash-Board / X-Adash-Board-Name, name URL-encoded)."""
    bid = (headers.get("X-Adash-Board") or "").strip()
    if not bid or len(bid) > 64 or not all(c.isascii() and (c.isalnum() or c == "-") for c in bid):
        return None
    name = urllib.parse.unquote(headers.get("X-Adash-Board-Name") or "").strip()[:80]
    return {"id": bid, "name": name or bid}


def deliver(text: str, lang: str, typed: bool = False, board: dict | None = None) -> str:
    """Hands the text to adash-agent; returns its run id."""
    if not AGENT_URL:
        raise RuntimeError("VOICE_AGENT_URL is not set")
    body = json.dumps(
        {"text": text, "typed": typed, "lang": lang, **({"board": {"id": board["id"], "name": board["name"]}} if board else {})},
        ensure_ascii=False,
    ).encode()
    req = urllib.request.Request(
        AGENT_URL, data=body, headers={"Content-Type": "application/json", "X-Agent-Key": AGENT_KEY}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        if r.status >= 300:
            raise RuntimeError(f"agent HTTP {r.status}")
        return str(json.loads(r.read() or b"{}").get("run") or "")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args) -> None:
        pass

    def reply(self, status: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/health":
            return self.reply(200, {"ok": True, "model": MODEL_NAME, "device": RUNS_ON, "agent": bool(AGENT_URL)})
        self.reply(404, {"error": "not found"})

    def do_POST(self) -> None:
        if self.path != "/voice":
            return self.reply(404, {"error": "not found"})
        if KEY and not hmac.compare_digest(self.headers.get("X-Voice-Key", ""), KEY):
            return self.reply(401, {"error": "unauthorized"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.reply(413 if length > MAX_BODY else 400, {"error": "bad body size"})
        audio = self.rfile.read(length)
        # Typed message from the dashboard: same delivery, no transcription.
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() == "application/json":
            try:
                text = str(json.loads(audio)["text"]).strip()[:4000]
            except Exception:
                return self.reply(400, {"error": "bad json"})
            if not text:
                return self.reply(200, {"text": "", "delivered": False})
            try:
                run = deliver(text, "", typed=True, board=board_of(self.headers))
            except Exception as exc:
                print(f"deliver failed: {type(exc).__name__} chars={len(text)} typed", flush=True)
                return self.reply(200, {"text": text, "delivered": False, "error": "Could not reach the agent"})
            print(f"ok typed chars={len(text)} run={run}", flush=True)
            return self.reply(200, {"text": text, "delivered": True, **({"run": run} if run else {})})
        t0 = time.monotonic()
        try:
            text, lang = transcribe(audio)
        except Exception as exc:
            print(f"transcribe failed: {type(exc).__name__}: {exc}", flush=True)
            return self.reply(500, {"error": f"transcription failed: {type(exc).__name__}"})
        took = time.monotonic() - t0
        if not text:
            print(f"empty transcript bytes={length} stt={took:.1f}s", flush=True)
            return self.reply(200, {"text": "", "delivered": False})
        try:
            run = deliver(text, lang, board=board_of(self.headers))
        except Exception as exc:
            print(f"deliver failed: {type(exc).__name__} chars={len(text)} stt={took:.1f}s", flush=True)
            return self.reply(200, {"text": text, "delivered": False, "error": "Could not reach the agent"})
        print(f"ok lang={lang} chars={len(text)} bytes={length} stt={took:.1f}s run={run}", flush=True)
        self.reply(200, {"text": text, "delivered": True, **({"run": run} if run else {})})


if __name__ == "__main__":
    print(f"adash-voice on {LISTEN[0]}:{LISTEN[1]} model={MODEL_NAME} agent={'set' if AGENT_URL else 'missing'}", flush=True)
    ThreadingHTTPServer(LISTEN, Handler).serve_forever()
