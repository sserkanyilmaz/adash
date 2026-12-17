import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANGE_DOM_EVENT, VOICE_TEXT_MAX, type ChangeEvent, type VoiceInfoResponse, type VoiceResponse } from '../../../shared/types';
import { ApiError, api, getToken } from '../api';
import './voice-reply.css';

/** Recorder formats in order of preference; the first one the browser supports wins. */
const RECORD_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
/** A recording stops and is sent on its own after this long. */
const MAX_RECORD_MS = 90_000;
/** Shorter recordings are treated as a misclick and dropped silently. */
const MIN_RECORD_MS = 400;
/** With no word from the agent for this long, the run counts as unanswered (Claude, then Codex, each up to 5 min). */
const BOT_TIMEOUT_MS = 11 * 60_000;
/** Older voice services send no run id: the agent counts as done once its writes have been quiet for this long. */
const BOT_QUIET_MS = 8000;
/** Shown until the agent names itself. */
const DEFAULT_AGENT = 'claude';
/** How long the finished / failed pill stays before it folds back to the mic. */
const DONE_LINGER_MS = 12_000;
const FAIL_LINGER_MS = 15_000;

/**
 * idle -> recording -> sending (upload + speech-to-text) -> working (bot has
 * the text) -> writing (bot is changing the board) -> done. `failed` can
 * follow sending or working.
 */
export type VoicePhase = 'idle' | 'recording' | 'sending' | 'working' | 'writing' | 'done' | 'failed';

export interface ToastOptions {
  ms?: number;
  action?: { label: string; run: () => void };
}

/** Which step broke, for the step list. */
type FailAt = 'send' | 'transcribe' | 'deliver' | 'bot';

interface Run {
  /** Transcript (or the typed message), once known. */
  text: string;
  /** The message was typed, not spoken: no transcription step. */
  typed?: boolean;
  failAt?: FailAt;
  failText?: string;
  /** Board writes seen from the bot. */
  changes: number;
  /** Last widget the bot touched (title resolved when shown). */
  lastId?: string;
  lastDeleted?: boolean;
  /** Run id from the voice service; agent events with this id belong to this run. */
  runId?: string;
  /** Agent working on it ("claude", "codex"). */
  by?: string;
  /** The agent's final answer. */
  reply?: string;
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
  /** Stops the input level meter. */
  stopMeter: () => void;
}

const EMPTY_RUN: Run = { text: '', changes: 0 };

/** "claude" -> "Claude", "codex" -> "Codex". */
export function agentName(by: string | undefined): string {
  const b = by || DEFAULT_AGENT;
  return b.charAt(0).toUpperCase() + b.slice(1);
}

function pickRecordType(): string | undefined {
  if (typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
}

function stopTracks(stream: MediaStream): void {
  for (const t of stream.getTracks()) t.stop();
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Drives `--lvl` (0..1) on `el` from the mic's loudness, so the ring around the
 * button moves with the voice. Returns a stop function. Silent no-op when the
 * browser has no AudioContext or the user prefers reduced motion.
 */
function startMeter(stream: MediaStream, el: HTMLElement | null): () => void {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!el || !Ctx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  let ctx: AudioContext;
  let raf = 0;
  try {
    ctx = new Ctx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let smooth = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      smooth = Math.max(peak / 128, smooth * 0.86);
      el.style.setProperty('--lvl', Math.min(1, smooth * 1.8).toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    tick();
  } catch {
    return () => {};
  }
  return () => {
    cancelAnimationFrame(raf);
    el.style.removeProperty('--lvl');
    void ctx.close().catch(() => {});
  };
}

/**
 * Record -> POST /api/voice -> follow the bot. `info` stays null until
 * GET /api/voice answers (the button renders nothing until it says enabled).
 */
export function useVoiceCommand(
  onToast: (text: string, opts?: ToastOptions) => void,
  onError: (msg: string, status: number) => void,
  meterEl: { current: HTMLElement | null },
) {
  const [info, setInfo] = useState<VoiceInfoResponse | null>(null);
  const [phase, setPhaseState] = useState<VoicePhase>('idle');
  const [run, setRun] = useState<Run>(EMPTY_RUN);
  /** When the current phase began (drives the clock in the pill). */
  const [since, setSince] = useState(0);
  const [now, setNow] = useState(0);
  const phaseRef = useRef<VoicePhase>('idle');
  const rec = useRef<Recording | null>(null);
  /** getUserMedia is pending (the permission prompt may be open): ignore further clicks. */
  const starting = useRef(false);
  const mounted = useRef(true);
  /** One timer at a time: bot timeout, bot quiet, or the linger before folding. */
  const timer = useRef(0);
  /** Bumped on each new recording; late answers of an older run are ignored. */
  const runId = useRef(0);
  /** Agent run id of the run on screen (from the voice service). */
  const agentRun = useRef<string | undefined>(undefined);
  const cb = useRef({ onToast, onError });
  cb.current = { onToast, onError };

  const setPhase = useCallback((p: VoicePhase) => {
    phaseRef.current = p;
    const t = Date.now();
    setSince(t);
    setNow(t);
    setPhaseState(p);
  }, []);

  const after = useCallback((ms: number, fn: () => void) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(fn, ms);
  }, []);

  const finish = useCallback(
    (p: 'done' | 'failed', patch: Partial<Run> = {}) => {
      setRun((r) => ({ ...r, ...patch }));
      setPhase(p);
      // An answer stays until it is closed; a bare "done" folds away.
      if (p === 'done' && patch.reply) window.clearTimeout(timer.current);
      else after(p === 'done' ? DONE_LINGER_MS : FAIL_LINGER_MS, () => setPhase('idle'));
    },
    [after, setPhase],
  );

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
      window.clearTimeout(timer.current);
      const r = rec.current;
      if (r) {
        r.cancelled = true;
        window.clearTimeout(r.timer);
        r.stopMeter();
        if (r.recorder.state !== 'inactive') r.recorder.stop();
        stopTracks(r.stream);
        rec.current = null;
      }
    };
  }, []);

  // The clock in the pill.
  const ticking = phase === 'recording' || phase === 'sending' || phase === 'working';
  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [ticking]);

  // Board writes that name an actor come from the bot gateway: that is the bot working.
  useEffect(() => {
    const onChange = (ev: Event) => {
      const e = (ev as CustomEvent<ChangeEvent>).detail;
      if (phaseRef.current !== 'working' && phaseRef.current !== 'writing') return;
      if (e?.kind === 'agent') {
        const a = e.agent;
        if (!a || !agentRun.current || a.run !== agentRun.current) return;
        if (a.status === 'started') setRun((r) => ({ ...r, by: a.by }));
        else if (a.status === 'done') finish('done', { by: a.by, reply: a.text });
        else finish('failed', { by: a.by, failAt: 'bot', failText: a.text || `${agentName(a.by)} could not do it` });
        return;
      }
      if (!e?.actor) return;
      const id = e.id !== '*' ? e.id : e.ids?.[0];
      setRun((r) => ({ ...r, by: r.by ?? e.actor, changes: r.changes + 1, lastId: id ?? r.lastId, lastDeleted: e.kind === 'delete' }));
      if (phaseRef.current === 'working') setPhase('writing');
      // With a run id the agent says when it is done; without one, quiet means done.
      if (!agentRun.current) after(BOT_QUIET_MS, () => finish('done'));
    };
    window.addEventListener(CHANGE_DOM_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_DOM_EVENT, onChange);
  }, [after, finish, setPhase]);

  const submit = useCallback(
    async (job: () => Promise<VoiceResponse>, typed: string | null) => {
      const id = runId.current;
      agentRun.current = undefined;
      setRun(typed === null ? EMPTY_RUN : { text: typed, typed: true, changes: 0 });
      setPhase('sending');
      try {
        const res = await job();
        if (!mounted.current || id !== runId.current) return;
        const text = res.text.trim();
        if (!text) return finish('failed', { failAt: 'transcribe', failText: "Couldn't understand the audio, try again" });
        if (!res.delivered) return finish('failed', { text, failAt: 'deliver', failText: res.error || "Didn't reach the agent" });
        agentRun.current = res.run;
        setRun({ text, typed: typed !== null, changes: 0, runId: res.run });
        setPhase('working');
        after(BOT_TIMEOUT_MS, () => finish('failed', { failAt: 'bot', failText: 'No reply from the agent' }));
      } catch (e) {
        if (!mounted.current || id !== runId.current) return;
        // 401 opens the token sheet through the app's error path.
        cb.current.onError(e instanceof Error ? e.message : String(e), e instanceof ApiError ? e.status : 0);
        finish('failed', { failAt: 'send', failText: "Couldn't send" });
      }
    },
    [after, finish, setPhase],
  );

  /** Ends the current recording; `send` false throws the audio away. */
  const stop = useCallback(
    (send: boolean) => {
      const r = rec.current;
      if (!r || r.stopping) return;
      r.stopping = true;
      r.cancelled = !send;
      window.clearTimeout(r.timer);
      r.stopMeter();
      if (r.recorder.state !== 'inactive') r.recorder.stop();
      else {
        // Already stopped (recorder error): make sure the mic is released.
        stopTracks(r.stream);
        rec.current = null;
        setPhase('idle');
      }
    },
    [setPhase],
  );

  const start = useCallback(async () => {
    const { onToast: toast } = cb.current;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const https = info?.httpsUrl;
      const token = getToken();
      toast('The microphone only works over https', {
        ms: https ? 8000 : 4200,
        action: https
          ? {
              label: 'Open',
              run: () => {
                window.location.href = `${https}/${token ? `?token=${encodeURIComponent(token)}` : ''}`;
              },
            }
          : undefined,
      });
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      toast("This browser doesn't support audio recording");
      return;
    }
    starting.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      starting.current = false;
      const name = e instanceof DOMException ? e.name : '';
      toast(name === 'NotAllowedError' || name === 'SecurityError' ? 'Microphone permission denied' : "Couldn't open the microphone");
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
      toast("This browser doesn't support audio recording");
      return;
    }
    // A new recording replaces whatever run the pill was still showing.
    runId.current++;
    window.clearTimeout(timer.current);
    const r: Recording = {
      recorder,
      stream,
      chunks: [],
      startedAt: performance.now(),
      timer: window.setTimeout(() => stop(true), MAX_RECORD_MS),
      cancelled: false,
      stopping: false,
      stopMeter: startMeter(stream, meterEl.current),
    };
    recorder.ondataavailable = (ev) => {
      if (ev.data.size) r.chunks.push(ev.data);
    };
    recorder.onstop = () => {
      stopTracks(stream);
      r.stopMeter();
      window.clearTimeout(r.timer);
      if (rec.current === r) rec.current = null;
      const tooShort = performance.now() - r.startedAt < MIN_RECORD_MS;
      // Some browsers leave Blob.type empty; the server needs an audio/* type.
      const audio = new Blob(r.chunks, { type: recorder.mimeType || type || 'audio/webm' });
      if (r.cancelled || tooShort || !audio.size || !mounted.current) {
        if (mounted.current) setPhase('idle');
        return;
      }
      void submit(() => api.voice(audio), null);
    };
    recorder.onerror = () => stop(false);
    rec.current = r;
    recorder.start();
    setRun(EMPTY_RUN);
    setPhase('recording');
  }, [info, meterEl, setPhase, stop, submit]);

  const toggle = useCallback(() => {
    if (phaseRef.current === 'sending' || starting.current) return;
    if (rec.current) stop(true);
    else void start();
  }, [start, stop]);

  /** Sends a typed message down the same path (no recording, no transcription). */
  const sendText = useCallback(
    (raw: string): boolean => {
      const text = raw.trim();
      if (!text || rec.current || starting.current || phaseRef.current === 'sending') return false;
      runId.current++;
      window.clearTimeout(timer.current);
      void submit(() => api.voiceText(text), text);
      return true;
    },
    [submit],
  );

  /** Folds a finished / failed pill back to the mic. */
  const dismiss = useCallback(() => {
    if (phaseRef.current !== 'done' && phaseRef.current !== 'failed') return;
    window.clearTimeout(timer.current);
    setPhase('idle');
  }, [setPhase]);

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

  return { enabled: !!info?.enabled, phase, run, elapsed: Math.max(0, now - since), toggle, dismiss, sendText };
}

type StepState = 'pending' | 'active' | 'done' | 'failed';

interface Step {
  state: StepState;
  label: string;
  detail?: string;
}

const ORDER: VoicePhase[] = ['idle', 'recording', 'sending', 'working', 'writing', 'done'];

/** The five lines of the status panel for the current phase. */
function buildSteps(phase: VoicePhase, run: Run, elapsed: number, lastTitle: string | undefined): Step[] {
  const failIdx = run.failAt ? { send: 0, transcribe: 1, deliver: 2, bot: 3 }[run.failAt] : -1;
  // Index of the step that is in progress (failed runs stop at failIdx).
  const at = phase === 'failed' ? failIdx : ORDER.indexOf(phase) - 1;
  const state = (i: number): StepState => {
    if (phase === 'failed') return i < failIdx ? 'done' : i === failIdx ? 'failed' : 'pending';
    if (phase === 'done') return 'done';
    // While sending, upload and transcription are one request: step 0 is done, step 1 is active.
    const cur = phase === 'sending' ? (run.typed ? 2 : 1) : phase === 'working' ? 3 : phase === 'writing' ? 4 : at;
    return i < cur ? 'done' : i === cur ? 'active' : 'pending';
  };
  const failed = (i: number) => (phase === 'failed' && i === failIdx ? run.failText : undefined);
  const s1 = state(1);
  const s3 = state(3);
  const s4 = state(4);
  const s2 = state(2);
  const who = agentName(run.by);
  const steps: Step[] = [
    run.typed
      ? { state: state(0), label: failed(0) ?? 'Message written', detail: run.text ? `“${run.text}”` : undefined }
      : { state: state(0), label: failed(0) ?? (phase === 'recording' ? 'Listening' : 'Audio received') },
    {
      state: s1,
      label: failed(1) ?? (s1 === 'active' ? 'Transcribing' : s1 === 'pending' ? 'Will transcribe' : 'Transcribed'),
      detail: run.text ? `“${run.text}”` : undefined,
    },
    { state: s2, label: failed(2) ?? (s2 === 'pending' ? 'Will send to agent' : s2 === 'active' ? 'Sending to agent' : 'Sent to agent') },
    {
      state: s3,
      label: failed(3) ?? (s3 === 'done' ? `${who} worked` : s3 === 'pending' ? `${who} will work` : `${who} is working`),
      detail: s3 === 'active' ? clock(elapsed) : undefined,
    },
    {
      state: s4,
      label:
        s4 === 'active'
          ? 'Adding to board'
          : s4 === 'done'
            ? run.changes === 0
              ? 'No changes to board'
              : run.lastDeleted
                ? 'Removed from board'
                : 'Added to board'
            : 'Will add to board',
      detail:
        s4 === 'pending' ? undefined : [lastTitle, run.changes > 1 ? `${run.changes} changes` : ''].filter(Boolean).join(' · ') || undefined,
    },
  ];
  // A typed message has no transcription line.
  return run.typed ? steps.filter((_, i) => i !== 1) : steps;
}

function pillLabel(phase: VoicePhase, run: Run, elapsed: number): string {
  switch (phase) {
    case 'recording':
      return `Listening ${clock(elapsed)}`;
    case 'sending':
      return run.typed ? 'Sending' : `Transcribing ${clock(elapsed)}`;
    case 'working':
      return `${agentName(run.by)} is working ${clock(elapsed)}`;
    case 'writing':
      return `${agentName(run.by)} is adding to board`;
    case 'done':
      return 'Done';
    case 'failed':
      return run.failText ?? "Didn't work";
    default:
      return '';
  }
}

const TITLES: Record<VoicePhase, string> = {
  idle: 'Voice command (Claude Code does it)',
  recording: 'Stop recording and send (Esc: cancel)',
  sending: 'Transcribing',
  working: 'Agent is working; click for a new command',
  writing: 'Agent is adding to board; click for a new command',
  done: 'Done; click for a new command',
  failed: "Didn't work; click to try again",
};

function PhaseIcon({ phase }: { phase: VoicePhase }) {
  if (phase === 'sending' || phase === 'working' || phase === 'writing') return <span className="voice-spinner" aria-hidden="true" />;
  if (phase === 'recording') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="4" y="4" width="8" height="8" rx="2" fill="currentColor" />
      </svg>
    );
  }
  if (phase === 'done') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3 8.5l3.2 3.2L13 4.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (phase === 'failed') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 3v6M8 12.4v.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.25" y="1.5" width="5.5" height="8" rx="2.75" stroke="currentColor" strokeWidth="2" />
      <path d="M2.75 7.5a5.25 5.25 0 0 0 10.5 0M8 12.75v1.75" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function StepMark({ state }: { state: StepState }) {
  if (state === 'active') return <span className="voice-spinner small" aria-hidden="true" />;
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      {state === 'done' && <path d="M3 7.4l2.6 2.6L11 4.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
      {state === 'failed' && <path d="M4 4l6 6M10 4l-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
      {state === 'pending' && <circle cx="7" cy="7" r="2" fill="currentColor" />}
    </svg>
  );
}

export function VoiceButton({
  onToast,
  onError,
  titleOf,
}: {
  onToast: (text: string, opts?: ToastOptions) => void;
  onError: (msg: string, status: number) => void;
  /** Current title of a widget (to name what the bot put on the board). */
  titleOf: (id: string) => string | undefined;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const { enabled, phase, run, elapsed, toggle, dismiss, sendText } = useVoiceCommand(onToast, onError, btn);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  if (!enabled) return null;
  const busy = phase === 'recording' || phase === 'sending';
  const send = () => {
    if (!sendText(draft)) return;
    setDraft('');
    setComposing(false);
  };
  const label = pillLabel(phase, run, elapsed);
  const lastTitle = run.lastId ? titleOf(run.lastId) || run.lastId : undefined;
  return (
    <div className="voice">
      {composing ? (
        <form
          className="voice-compose"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input
            autoFocus
            className="voice-input"
            value={draft}
            maxLength={VOICE_TEXT_MAX}
            placeholder="Tell Claude: what should go on the board?"
            aria-label="Message to agent"
            enterKeyHint="send"
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Keys typed here must not reach the board's shortcuts.
              e.stopPropagation();
              if (e.key === 'Escape') setComposing(false);
            }}
          />
          <button type="submit" className="voice-send" aria-label="Send" title="Send (Enter)" disabled={!draft.trim() || busy}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="voice-close" aria-label="Close" title="Close (Esc)" onClick={() => setComposing(false)}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="btn-material round voice-text"
          aria-label="Text message to agent"
          title="Write to Claude"
          disabled={busy}
          onClick={() => setComposing(true)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2H7.2L4.5 13.5V11a2 2 0 0 1-2-2V4.5z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
      <button
        ref={btn}
        type="button"
        className={`btn-material voice-btn is-${phase} ${label ? 'has-label' : ''}`}
        aria-label={label || TITLES.idle}
        title={TITLES[phase]}
        aria-pressed={phase === 'recording'}
        aria-busy={phase === 'sending'}
        disabled={phase === 'sending'}
        onClick={toggle}
      >
        <span className="voice-icon">
          <PhaseIcon phase={phase} />
        </span>
        <span className="voice-label-wrap" aria-hidden="true">
          <span className="voice-label">{label}</span>
        </span>
      </button>
      {phase !== 'idle' && (
        <div className={`voice-panel is-${phase}`} role="status" aria-live="polite">
          <ol className="voice-steps">
            {buildSteps(phase, run, elapsed, lastTitle).map((s, i) => (
              <li key={i} className={`voice-step is-${s.state}`}>
                <span className="voice-mark">
                  <StepMark state={s.state} />
                </span>
                <span className="voice-step-text">
                  <span className="voice-step-label">{s.label}</span>
                  {s.detail && <span className="voice-step-detail">{s.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
          {phase === 'done' && run.reply && (
            <div className="voice-reply">
              <span className="voice-reply-by">{agentName(run.by)}</span>
              <p className="voice-reply-text">{run.reply}</p>
            </div>
          )}
          <div className="voice-foot">
            {phase === 'recording' && <span>Press the button to finish · Esc to cancel</span>}
            {(phase === 'working' || phase === 'writing') && <span>{agentName(run.by)} keeps going even if you close the page</span>}
            {(phase === 'done' || phase === 'failed') && (
              <button type="button" className="btn-text" onClick={dismiss}>
                Close
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
