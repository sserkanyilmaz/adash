#!/usr/bin/env python3
"""adash-voice: adash.example mikrofonu için konuşma → yazı → bot geçidi (host servisi).

Akış: adash sunucusu (docker) sesi buraya POST eder → faster-whisper (GPU, yoksa CPU) yazıya çevirir →
metin bot kutusundaki botun webhook'una gider (LXD proxy device üzerinden) → bot `adash` ile panoya koyar.

- POST /voice   gövde = ham ses (webm/ogg/mp4/wav) ya da JSON {text} (yazılı mesaj), başlık X-Voice-Key. Cevap {text, delivered, error?}.
- GET  /health  {ok, model, hook}
Webhook adresi gizlidir (whsec içerir); ortam değişkeninde ya da VOICE_HOOK_FILE dosyasında durur, loglanmaz.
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
HOOK = os.environ.get("VOICE_HOOK", "")
HOOK_FILE = os.environ.get("VOICE_HOOK_FILE", "")
# Kutudaki adres 127.0.0.1:8800; host'tan LXD proxy device ile bu adrese çevrilir.
HOOK_REWRITE = os.environ.get("VOICE_HOOK_REWRITE", "127.0.0.1:8800=127.0.0.1:18800")
MAX_BODY = 10 * 1024 * 1024
# Karışık Türkçe/İngilizce cümle örneği: model İngilizce terimleri Türkçe cümle içinde olduğu gibi yazar.
PROMPT = os.environ.get(
    "VOICE_PROMPT",
    "Panoya bir timer koy. Dashboard'a website widget ekle, Hacker News olsun. Todo listesine yeni madde yaz, sticky note bırak, countdown sayacı kur.",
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


def hook_url() -> str:
    url = HOOK
    if not url and HOOK_FILE:
        try:
            with open(HOOK_FILE, encoding="utf-8") as f:
                url = f.read().strip()
        except OSError:
            url = ""
    if url and "=" in HOOK_REWRITE:
        src, dst = HOOK_REWRITE.split("=", 1)
        url = url.replace(src, dst, 1)
    return url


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
    return {"id": bid, "ad": name or bid}


def deliver(text: str, lang: str, typed: bool = False, board: dict | None = None) -> None:
    url = hook_url()
    if not url:
        raise RuntimeError("webhook tanımlı değil")
    pano = (
        f" kullanıcı şu an \"{board['ad']}\" panosuna bakıyor (id: {board['id']}). Mesajda başka bir pano adı geçmiyorsa bu panoda çalış:"
        f" yeni widget'ları `--board {board['id']}` ile ekle, mevcutları `adash ls --board {board['id']}` ile bul. Tüm panolar: `adash boards`."
        if board
        else ""
    )
    body = json.dumps(
        {
            **({"pano": board} if board else {}),
            "olay": "yazili_komut" if typed else "sesli_komut",
            "kaynak": "adash.example mesaj kutusu" if typed else "adash.example mikrofonu",
            "dil": lang,
            "metin": text,
            "ne_yap": (
                "Bu, kullanıcının adash.example'daki mesaj kutusuna kendi yazdığı istektir. İsteği `adash` komutuyla panoda yap." + pano
                if typed
                else "Bu, kullanıcının adash.example'da mikrofona söylediği istektir (konuşmadan yazıya çevrildi; yazım hatası olabilir). İsteği `adash` komutuyla panoda yap." + pano
            ),
        },
        ensure_ascii=False,
    ).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=15) as r:
        if r.status >= 300:
            raise RuntimeError(f"webhook HTTP {r.status}")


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
            return self.reply(200, {"ok": True, "model": MODEL_NAME, "device": RUNS_ON, "hook": bool(hook_url())})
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
                deliver(text, "", typed=True, board=board_of(self.headers))
            except Exception as exc:
                print(f"deliver failed: {type(exc).__name__} chars={len(text)} typed", flush=True)
                return self.reply(200, {"text": text, "delivered": False, "error": "bota ulaşılamadı"})
            print(f"ok typed chars={len(text)}", flush=True)
            return self.reply(200, {"text": text, "delivered": True})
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
            deliver(text, lang, board=board_of(self.headers))
        except Exception as exc:
            # Never print the hook URL (it carries the secret).
            print(f"deliver failed: {type(exc).__name__} chars={len(text)} stt={took:.1f}s", flush=True)
            return self.reply(200, {"text": text, "delivered": False, "error": "bota ulaşılamadı"})
        print(f"ok lang={lang} chars={len(text)} bytes={length} stt={took:.1f}s", flush=True)
        self.reply(200, {"text": text, "delivered": True})


if __name__ == "__main__":
    print(f"adash-voice on {LISTEN[0]}:{LISTEN[1]} model={MODEL_NAME} hook={'set' if hook_url() else 'missing'}", flush=True)
    ThreadingHTTPServer(LISTEN, Handler).serve_forever()
