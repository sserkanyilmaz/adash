/**
 * Pure motion math for the board: wheel source detection, wheel tweens, pan
 * inertia, the camera spring, pixel snapping and the dot-grid offset.
 * No DOM here; Board.tsx feeds it numbers (unit-tested in motion.test.ts).
 */
import type { Point } from './geometry';

// ---------------------------------------------------------------------------
// Wheel: mouse vs trackpad
// ---------------------------------------------------------------------------

export type WheelSource = 'mouse' | 'trackpad';

export interface WheelBurst {
  source: WheelSource;
  /** performance.now() of the last event in this burst. */
  last: number;
}

/** Events closer than this belong to the same burst and keep its source. */
export const WHEEL_BURST_GAP_MS = 200;

/**
 * Decide whether a wheel burst comes from a notched mouse wheel or a trackpad
 * (design brief §3.5 heuristic [est]). Only the first event of a burst decides:
 * a mouse sends lines (Firefox), or whole-number vertical steps of >= 50 px.
 * A trackpad sends small, often fractional deltas on both axes, already
 * smoothed and with momentum by the OS.
 */
export function classifyWheel(
  e: { deltaX: number; deltaY: number; deltaMode: number },
  now: number,
  prev: WheelBurst | null,
): WheelBurst {
  if (prev && now - prev.last < WHEEL_BURST_GAP_MS) return { source: prev.source, last: now };
  const mouse = e.deltaMode === 1 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
  return { source: mouse ? 'mouse' : 'trackpad', last: now };
}

/** Largest pinch step per event, in wheel px (tldraw's MAX_ZOOM_STEP = 10). */
export const PINCH_MAX_STEP = 10;

/**
 * Zoom factor for one trackpad pinch event (ctrl+wheel with small deltas).
 * Clamped per event so a single spiky event cannot jump the zoom.
 */
export function pinchZoomFactor(deltaY: number): number {
  const d = Math.max(-PINCH_MAX_STEP, Math.min(PINCH_MAX_STEP, deltaY));
  return Math.exp(-d * 0.01);
}

// ---------------------------------------------------------------------------
// Wheel tween (mouse wheel only; a trackpad is applied 1:1)
// ---------------------------------------------------------------------------

/** What is still to be applied: pan in screen px and zoom as ln(factor). */
export interface WheelTween {
  x: number;
  y: number;
  lnZoom: number;
}

/** Mouse-wheel tween length; the exponential approach is ~98% done after this. */
export const WHEEL_TWEEN_MS = 120;

/**
 * One frame of the wheel tween: exponential approach with tau = WHEEL_TWEEN_MS / 4.
 * Returns the part to apply now and what is left; `rest` is null when done.
 */
export function tweenStep(t: WheelTween, dtMs: number, durationMs = WHEEL_TWEEN_MS): { apply: WheelTween; rest: WheelTween | null } {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / (durationMs / 4));
  const apply = { x: t.x * k, y: t.y * k, lnZoom: t.lnZoom * k };
  const rest = { x: t.x - apply.x, y: t.y - apply.y, lnZoom: t.lnZoom - apply.lnZoom };
  if (Math.abs(rest.x) < 0.25 && Math.abs(rest.y) < 0.25 && Math.abs(rest.lnZoom) < 1e-4) return { apply: t, rest: null };
  return { apply, rest };
}

// ---------------------------------------------------------------------------
// Drag-pan inertia (never on wheel input: macOS already adds momentum there)
// ---------------------------------------------------------------------------

export interface PanSample {
  t: number;
  x: number;
  y: number;
}

/** Velocity is measured over the last 80 ms of pointer movement (brief §3.6). */
export const INERTIA_WINDOW_MS = 80;
/** Per-millisecond velocity decay (UIScrollView .normal = 0.998 [unverified]). */
export const INERTIA_DECAY = 0.998;
/** Glide stops below this speed (px/ms). */
export const INERTIA_STOP = 0.02;
/** A release slower than this does not glide at all (px/ms) [est]: avoids drift after a careful drop. */
export const INERTIA_MIN_START = 0.08;
/** Cap for a flick (px/ms) [est]. */
export const INERTIA_MAX = 6;

/** Keep only what releaseVelocity can use (bounded memory during long pans). */
export function pushSample(samples: PanSample[], s: PanSample, windowMs = INERTIA_WINDOW_MS): PanSample[] {
  samples.push(s);
  while (samples.length > 2 && samples[0].t < s.t - windowMs * 2) samples.shift();
  return samples;
}

/**
 * Release velocity in px/ms from the samples of the last `windowMs`
 * (include the pointerup position as the newest sample). Zero when the
 * pointer rested, when there are too few samples, or below INERTIA_MIN_START.
 */
export function releaseVelocity(samples: readonly PanSample[], now: number, windowMs = INERTIA_WINDOW_MS): Point {
  const recent = samples.filter((s) => s.t >= now - windowMs && s.t <= now);
  if (recent.length < 2) return { x: 0, y: 0 };
  const a = recent[0];
  const b = recent[recent.length - 1];
  const dt = b.t - a.t;
  if (dt < 8) return { x: 0, y: 0 };
  let vx = (b.x - a.x) / dt;
  let vy = (b.y - a.y) / dt;
  const speed = Math.hypot(vx, vy);
  if (speed < INERTIA_MIN_START) return { x: 0, y: 0 };
  if (speed > INERTIA_MAX) {
    vx = (vx / speed) * INERTIA_MAX;
    vy = (vy / speed) * INERTIA_MAX;
  }
  return { x: vx, y: vy };
}

/**
 * Advance the glide by dt ms: exact integral of v * decay^t, so the travelled
 * distance does not depend on the frame rate. `done` once below INERTIA_STOP.
 */
export function inertiaStep(v: Point, dtMs: number, decay = INERTIA_DECAY): { dx: number; dy: number; v: Point; done: boolean } {
  const dt = Math.max(0, dtMs);
  const k = Math.pow(decay, dt);
  const f = (k - 1) / Math.log(decay);
  const next = { x: v.x * k, y: v.y * k };
  return { dx: v.x * f, dy: v.y * f, v: next, done: Math.hypot(next.x, next.y) < INERTIA_STOP };
}

/** Total glide distance for a release velocity (for tests and tuning). */
export function inertiaDistance(v: Point, decay = INERTIA_DECAY): number {
  return Math.hypot(v.x, v.y) / -Math.log(decay);
}

// ---------------------------------------------------------------------------
// Camera spring (zoom buttons, fit, reset)
// ---------------------------------------------------------------------------

/** SwiftUI .smooth spring duration for camera moves (brief §4.2: d = 0.45 s, bounce 0). */
export const CAMERA_SPRING_MS = 450;

/**
 * Progress 0..1 of a critically damped spring (SwiftUI `Spring(duration:, bounce: 0)`):
 * x(t) = 1 - (1 + w t) e^(-w t), w = 2 pi / duration. Same formula as the brief's spring-linear.mjs.
 */
export function springProgress(tMs: number, durationMs = CAMERA_SPRING_MS): number {
  if (durationMs <= 0 || tMs <= 0) return tMs > 0 || durationMs <= 0 ? 1 : 0;
  const w = (2 * Math.PI) / (durationMs / 1000);
  const t = tMs / 1000;
  return 1 - (1 + w * t) * Math.exp(-w * t);
}

/** The spring counts as settled once it is within 0.1% of the target. */
export function springDone(tMs: number, durationMs = CAMERA_SPRING_MS): boolean {
  return 1 - springProgress(tMs, durationMs) < 0.001;
}

// ---------------------------------------------------------------------------
// Pixels
// ---------------------------------------------------------------------------

/** Round a screen coordinate to the device pixel grid (crisp text at zoom 1). */
export function snapToDevice(v: number, dpr = 1): number {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  return Math.round(v * d) / d;
}

/**
 * Translate for the dot-grid layer. The layer starts `inset` px above/left of
 * the board and is moved by this offset, so dot centers land at
 * `pan + k * spacing` like a background-position of `pan` would put them.
 * Result is in [0, spacing).
 */
export function gridOffset(pan: number, spacing: number, inset: number): number {
  if (!(spacing > 0)) return 0;
  const m = (pan + inset) % spacing;
  return m < 0 ? m + spacing : m;
}
