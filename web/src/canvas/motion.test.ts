import { describe, expect, it } from 'vitest';
import {
  INERTIA_DECAY,
  INERTIA_MAX,
  INERTIA_STOP,
  WHEEL_BURST_GAP_MS,
  classifyWheel,
  gridOffset,
  inertiaDistance,
  inertiaStep,
  pinchZoomFactor,
  pushSample,
  releaseVelocity,
  snapToDevice,
  springDone,
  springProgress,
  tweenStep,
  type PanSample,
  type WheelTween,
} from './motion';

const near = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('classifyWheel', () => {
  it('detects a notched mouse wheel from the first event of a burst', () => {
    expect(classifyWheel({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 0, null).source).toBe('mouse');
    expect(classifyWheel({ deltaX: 0, deltaY: -120, deltaMode: 0 }, 0, null).source).toBe('mouse');
    expect(classifyWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 0, null).source).toBe('mouse');
  });

  it('treats small, fractional or two-axis deltas as a trackpad', () => {
    expect(classifyWheel({ deltaX: 0, deltaY: 4, deltaMode: 0 }, 0, null).source).toBe('trackpad');
    expect(classifyWheel({ deltaX: 0, deltaY: 52.5, deltaMode: 0 }, 0, null).source).toBe('trackpad');
    expect(classifyWheel({ deltaX: 2, deltaY: 100, deltaMode: 0 }, 0, null).source).toBe('trackpad');
  });

  it('keeps the source for the rest of a burst, re-decides after a gap', () => {
    const first = classifyWheel({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 1000, null);
    const mid = classifyWheel({ deltaX: 0, deltaY: 3.2, deltaMode: 0 }, 1000 + WHEEL_BURST_GAP_MS - 1, first);
    expect(mid).toEqual({ source: 'mouse', last: 1000 + WHEEL_BURST_GAP_MS - 1 });
    const later = classifyWheel({ deltaX: 0, deltaY: 3.2, deltaMode: 0 }, mid.last + WHEEL_BURST_GAP_MS, mid);
    expect(later.source).toBe('trackpad');
  });
});

describe('pinchZoomFactor', () => {
  it('zooms in for negative delta, out for positive, symmetric', () => {
    expect(pinchZoomFactor(-4)).toBeGreaterThan(1);
    expect(pinchZoomFactor(4)).toBeLessThan(1);
    expect(pinchZoomFactor(0)).toBe(1);
    near(pinchZoomFactor(6) * pinchZoomFactor(-6), 1);
  });
  it('clamps each event to 10 wheel px', () => {
    expect(pinchZoomFactor(500)).toBe(pinchZoomFactor(10));
    expect(pinchZoomFactor(-500)).toBe(pinchZoomFactor(-10));
  });
});

describe('tweenStep', () => {
  it('applies the whole distance over ~120ms regardless of frame rate', () => {
    for (const dt of [8, 16.7, 33.3]) {
      let t: WheelTween | null = { x: 100, y: -50, lnZoom: 0.2 };
      const sum = { x: 0, y: 0, lnZoom: 0 };
      let elapsed = 0;
      while (t && elapsed < 1000) {
        const s = tweenStep(t, dt);
        sum.x += s.apply.x;
        sum.y += s.apply.y;
        sum.lnZoom += s.apply.lnZoom;
        t = s.rest;
        elapsed += dt;
      }
      expect(t).toBeNull();
      near(sum.x, 100, 1e-9);
      near(sum.y, -50, 1e-9);
      near(sum.lnZoom, 0.2, 1e-9);
      expect(elapsed).toBeLessThan(350);
    }
  });
  it('is mostly done after the tween duration', () => {
    const s = tweenStep({ x: 100, y: 0, lnZoom: 0 }, 120);
    expect(s.apply.x).toBeGreaterThan(97);
  });
});

describe('inertia', () => {
  const samples = (pts: [number, number, number][]): PanSample[] => pts.map(([t, x, y]) => ({ t, x, y }));

  it('measures velocity over the last 80ms only', () => {
    // slow start, then 1 px/ms in x for the last 80 ms
    const s = samples([
      [0, 0, 0],
      [100, 5, 0],
      [120, 25, 0],
      [160, 65, 0],
      [200, 105, 0],
    ]);
    const v = releaseVelocity(s, 200);
    near(v.x, 1, 1e-9);
    near(v.y, 0);
  });

  it('is zero when the pointer rested before release or moved too slowly', () => {
    expect(releaseVelocity(samples([[0, 0, 0], [10, 20, 0]]), 300)).toEqual({ x: 0, y: 0 });
    expect(releaseVelocity(samples([[0, 0, 0], [80, 2, 0]]), 80)).toEqual({ x: 0, y: 0 });
    expect(releaseVelocity(samples([[0, 0, 0]]), 0)).toEqual({ x: 0, y: 0 });
  });

  it('caps a flick', () => {
    const v = releaseVelocity(samples([[0, 0, 0], [20, 1000, 0]]), 20);
    near(Math.hypot(v.x, v.y), INERTIA_MAX, 1e-9);
  });

  it('pushSample keeps a bounded window', () => {
    const s: PanSample[] = [];
    for (let t = 0; t < 2000; t += 8) pushSample(s, { t, x: t, y: 0 });
    expect(s.length).toBeLessThan(30);
    expect(releaseVelocity(s, s[s.length - 1].t).x).toBeCloseTo(1, 9);
  });

  it('glide distance is frame-rate independent and matches the closed form', () => {
    const v0 = { x: 1, y: 0.5 };
    const expected = inertiaDistance(v0);
    for (const dt of [8, 16.7, 33.3]) {
      let v = v0;
      let dx = 0;
      let dy = 0;
      for (let i = 0; i < 10_000; i++) {
        const s = inertiaStep(v, dt);
        dx += s.dx;
        dy += s.dy;
        v = s.v;
        if (s.done) break;
      }
      // stopping at INERTIA_STOP leaves at most stop/-ln(decay) px unglided
      const tail = INERTIA_STOP / -Math.log(INERTIA_DECAY);
      expect(Math.hypot(dx, dy)).toBeGreaterThan(expected - tail - 1e-6);
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(expected + 1e-6);
      near(dy / dx, 0.5, 1e-9);
    }
  });
});

describe('springProgress', () => {
  it('starts at 0, ends at 1, never overshoots (bounce 0)', () => {
    expect(springProgress(0)).toBe(0);
    let prev = 0;
    for (let t = 10; t <= 1000; t += 10) {
      const p = springProgress(t);
      expect(p).toBeGreaterThanOrEqual(prev);
      expect(p).toBeLessThanOrEqual(1);
      prev = p;
    }
    expect(springProgress(1000)).toBeGreaterThan(0.999);
  });
  it('settles at ~1.48x the duration, like the brief says', () => {
    expect(springDone(450 * 1.4)).toBe(false);
    expect(springDone(450 * 1.5)).toBe(true);
  });
  it('zero duration jumps', () => {
    expect(springProgress(0, 0)).toBe(1);
    expect(springProgress(5, 0)).toBe(1);
  });
});

describe('pixels', () => {
  it('snaps to the device pixel grid', () => {
    expect(snapToDevice(10.3, 1)).toBe(10);
    expect(snapToDevice(10.3, 2)).toBe(10.5);
    expect(snapToDevice(10.2, 2)).toBe(10);
    expect(snapToDevice(10.3, 0)).toBe(10);
    expect(snapToDevice(10.3, Number.NaN)).toBe(10);
  });

  it('grid offset places dots where background-position: pan would', () => {
    for (const [pan, s, inset] of [
      [0, 24, 48],
      [37.5, 24, 48],
      [-100, 24, 48],
      [1234.25, 18.6, 56],
      [-0.001, 30, 60],
    ]) {
      const t = gridOffset(pan, s, inset);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(s);
      // first dot center on screen: -inset + t + s/2 must be congruent to pan + s/2 (mod s)
      const diff = (-inset + t - pan) / s;
      near(diff, Math.round(diff), 1e-9);
    }
    expect(gridOffset(10, 0, 48)).toBe(0);
  });
});
