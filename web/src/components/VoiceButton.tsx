import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceInfoResponse, VoiceResponse } from '../../../shared/types';
import { ApiError, api, getToken } from '../api';

/** Recorder formats in order of preference; the first one the browser supports wins. */
const RECORD_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
/** A recording stops and is sent on its own after this long. */
const MAX_RECORD_MS = 90_000;
/** Shorter recordings are treated as a misclick and dropped silently. */
const MIN_RECORD_MS = 400;
/** Transcripts longer than this are cut in the toast. */
const TOAST_TEXT_MAX = 140;
const SUCCESS_TOAST_MS = 6000;

export type VoicePhase = 'idle' | 'recording' | 'sending';

export interface ToastOptions {
  ms?: number;
  action?: { label: string; run: () => void };
}

interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  startedAt: number;
  timer: number;
  /** Set by cancel(): onstop drops the audio instead of sending it. */
  cancelled: boolean;
  /** stop() already ran; a second click before onstop must not stop (or restart) twice. */
  stopping: boolean;
}

function pickRecordType(): string | undefined {
  if (typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
}

function stopTracks(stream: MediaStream): void {
  for (const t of stream.getTracks()) t.stop();
}

function quote(text: string): string {
  const t = text.trim();
  return `“${t.length > TOAST_TEXT_MAX ? `${t.slice(0, TOAST_TEXT_MAX - 1).trimEnd()}…` : t}”`;
}

/**
 * Record -> POST /api/voice -> toast. `info` stays null until GET /api/voice
 * answers (the button renders nothing until it says enabled).
 */
export function useVoiceCommand(
  onToast: (text: string, opts?: ToastOptions) => void,
  onError: (msg: string, status: number) => void,
) {
  const [info, setInfo] = useState<VoiceInfoResponse | null>(null);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const rec = useRef<Recording | null>(null);
  /** getUserMedia is pending (the permission prompt may be open): ignore further clicks. */
  const starting = useRef(false);
  const mounted = useRef(true);
  const cb = useRef({ onToast, onError });
  cb.current = { onToast, onError };

  useEffect(() => {
    mounted.current = true;
    api
      .voiceInfo()
      .then((i) => mounted.current && setInfo(i))
      .catch(() => {
        /* older server or offline: no mic button */
      });
    return () => {
      mounted.current = false;
      const r = rec.current;
      if (r) {
        r.cancelled = true;
        window.clearTimeout(r.timer);
        if (r.recorder.state !== 'inactive') r.recorder.stop();
        stopTracks(r.stream);
        rec.current = null;
      }
    };
  }, []);

  const upload = useCallback(async (audio: Blob) => {
    setPhase('sending');
    try {
      const res: VoiceResponse = await api.voice(audio);
      const { onToast: toast } = cb.current;
      if (!res.text.trim()) toast('Ses anlaşılmadı, tekrar dene');
      else if (!res.delivered) toast(`Yazıya çevrildi ama bota ulaşmadı: ${quote(res.text)}`, { ms: SUCCESS_TOAST_MS });
      else toast(`bota gitti: ${quote(res.text)}`, { ms: SUCCESS_TOAST_MS });
    } catch (e) {
      cb.current.onError(e instanceof Error ? e.message : String(e), e instanceof ApiError ? e.status : 0);
    } finally {
      if (mounted.current) setPhase('idle');
    }
  }, []);

  /** Ends the current recording; `send` false throws the audio away. */
  const stop = useCallback((send: boolean) => {
    const r = rec.current;
    if (!r || r.stopping) return;
    r.stopping = true;
    r.cancelled = !send;
    window.clearTimeout(r.timer);
    if (r.recorder.state !== 'inactive') r.recorder.stop();
    else {
      // Already stopped (recorder error): make sure the mic is released.
      stopTracks(r.stream);
      rec.current = null;
      setPhase('idle');
    }
  }, []);

  const start = useCallback(async () => {
    const { onToast: toast } = cb.current;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const https = info?.httpsUrl;
      const token = getToken();
      toast('Mikrofon yalnız https adreste çalışır', {
        ms: https ? 8000 : 4200,
        action: https
          ? {
              label: 'Aç',
              run: () => {
                window.location.href = `${https}/${token ? `?token=${encodeURIComponent(token)}` : ''}`;
              },
            }
          : undefined,
      });
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      toast('Bu tarayıcı ses kaydını desteklemiyor');
      return;
    }
    starting.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      starting.current = false;
      const name = e instanceof DOMException ? e.name : '';
      toast(name === 'NotAllowedError' || name === 'SecurityError' ? 'Mikrofon izni verilmedi' : 'Mikrofon açılamadı');
      return;
    }
    starting.current = false;
    if (!mounted.current) {
      stopTracks(stream);
      return;
    }

    let recorder: MediaRecorder;
    const type = pickRecordType();
    try {
      recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    } catch {
      stopTracks(stream);
      toast('Bu tarayıcı ses kaydını desteklemiyor');
      return;
    }
    const r: Recording = {
      recorder,
      stream,
      chunks: [],
      startedAt: performance.now(),
      timer: window.setTimeout(() => stop(true), MAX_RECORD_MS),
      cancelled: false,
      stopping: false,
    };
    recorder.ondataavailable = (ev) => {
      if (ev.data.size) r.chunks.push(ev.data);
    };
    recorder.onstop = () => {
      stopTracks(stream);
      window.clearTimeout(r.timer);
      if (rec.current === r) rec.current = null;
      const tooShort = performance.now() - r.startedAt < MIN_RECORD_MS;
      // Some browsers leave Blob.type empty; the server needs an audio/* type.
      const audio = new Blob(r.chunks, { type: recorder.mimeType || type || 'audio/webm' });
      if (r.cancelled || tooShort || !audio.size || !mounted.current) {
        if (mounted.current) setPhase('idle');
        return;
      }
      void upload(audio);
    };
    recorder.onerror = () => stop(false);
    rec.current = r;
    recorder.start();
    setPhase('recording');
  }, [info, stop, upload]);

  const toggle = useCallback(() => {
    if (phase === 'sending' || starting.current) return;
    if (rec.current) stop(true);
    else void start();
  }, [phase, start, stop]);

  // Escape while recording cancels without sending (and does not reach the board).
  useEffect(() => {
    if (phase !== 'recording') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      stop(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [phase, stop]);

  return { enabled: !!info?.enabled, phase, toggle };
}

const LABELS: Record<VoicePhase, string> = {
  idle: "Sesli komut (bota gider)",
  recording: 'Kaydı bitir ve gönder',
  sending: 'Gönderiliyor',
};

export function VoiceButton({
  onToast,
  onError,
}: {
  onToast: (text: string, opts?: ToastOptions) => void;
  onError: (msg: string, status: number) => void;
}) {
  const { enabled, phase, toggle } = useVoiceCommand(onToast, onError);
  if (!enabled) return null;
  const label = LABELS[phase];
  return (
    <button
      type="button"
      className={`btn-material round voice-btn is-${phase}`}
      aria-label={label}
      title={label}
      aria-pressed={phase === 'recording'}
      aria-busy={phase === 'sending'}
      disabled={phase === 'sending'}
      onClick={toggle}
    >
      {phase === 'sending' ? (
        <span className="voice-spinner" aria-hidden="true" />
      ) : (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="5.25" y="1.5" width="5.5" height="8" rx="2.75" stroke="currentColor" strokeWidth="2" />
          <path
            d="M2.75 7.5a5.25 5.25 0 0 0 10.5 0M8 12.75v1.75"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
    </button>
  );
}
