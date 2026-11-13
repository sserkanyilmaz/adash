/** Hand-written SVG charts (no chart library). Coordinates are in real pixels, measured with ResizeObserver. */
import { useId, useState, type PointerEvent } from 'react';
import { useSize } from '../useSize';

type Pt = [number, number];

/** Monotone cubic (Fritsch–Carlson) path: smooth, never overshoots the data. */
export function monotonePath(pts: Pt[]): string {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  if (n === 2) return `M${pts[0][0]},${pts[0][1]}L${pts[1][0]},${pts[1][1]}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    slope.push(dx[i] === 0 ? 0 : (pts[i + 1][1] - pts[i][1]) / dx[i]);
  }
  const m: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  }
  m.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${pts[i][0] + h},${pts[i][1] + m[i] * h} ${pts[i + 1][0] - h},${pts[i + 1][1] - m[i + 1] * h} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

function domain(values: number[], includeZero: boolean): [number, number] {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (includeZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  return [lo, hi];
}

export type Tone = 'pos' | 'neg' | 'accent' | 'neutral';

/** Small cumulative line for the log widget. */
export function Sparkline({ values, tone, className }: { values: number[]; tone: Tone; className?: string }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const gid = useId().replace(/:/g, '');
  const pad = 3;
  let body = null;
  if (width > 0 && height > 0 && values.length > 1) {
    const [lo, hi] = domain(values, false);
    const pts: Pt[] = values.map((v, i) => [
      pad + (i / (values.length - 1)) * (width - pad * 2),
      pad + (1 - (v - lo) / (hi - lo)) * (height - pad * 2),
    ]);
    const line = monotonePath(pts);
    const last = pts[pts.length - 1];
    body = (
      <svg width={width} height={height} aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line}L${last[0]},${height}L${pts[0][0]},${height}Z`} fill={`url(#${gid})`} />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={last[0]} cy={last[1]} r="2.6" fill="currentColor" />
      </svg>
    );
  }
  return (
    <div ref={ref} className={`spark tone-${tone} ${className ?? ''}`}>
      {body}
    </div>
  );
}

export interface SeriesPoint {
  id: string;
  label: string;
  value: number;
}

interface ChartProps {
  points: SeriesPoint[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (index: number | null) => void;
}

const LABEL_H = 16;

function useHover(
  count: number,
  xAt: (i: number) => number,
  onHover: (i: number | null) => void,
  onPick: (i: number) => void,
) {
  const [hover, setHover] = useState<number | null>(null);
  const nearest = (e: PointerEvent<SVGSVGElement>): number | null => {
    if (count === 0) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    // rect is in screen px (scaled by the canvas zoom); xAt is in layout px.
    const layoutW = e.currentTarget.clientWidth || rect.width;
    const px = rect.width > 0 ? ((e.clientX - rect.left) * layoutW) / rect.width : 0;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < count; i++) {
      const d = Math.abs(xAt(i) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse') return; // touch/pen: no hover, selection happens on pointer up
    const best = nearest(e);
    if (best !== null && best !== hover) {
      setHover(best);
      onHover(best);
    }
  };
  const leave = () => {
    setHover(null);
    onHover(null);
  };
  // Selection is computed from the pointer position itself, not from hover
  // state: a tap sends no pointermove, so hover would still be null.
  const up = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const best = nearest(e);
    if (best !== null) onPick(best);
  };
  return { hover, move, leave, up };
}

function XLabels({ points, xAt, width }: { points: SeriesPoint[]; xAt: (i: number) => number; width: number }) {
  if (points.length === 0) return null;
  // Show every label when they fit (~44px each), else first / middle / last.
  const fits = points.length * 44 <= width;
  const idx = fits
    ? points.map((_, i) => i)
    : Array.from(new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]));
  return (
    <>
      {idx.map((i) => {
        // Keep each label inside the plot: clamp its centre by half its estimated width
        // (10.5px font, ~6px per character), so the first/last label is never cut at the card edge.
        const half = Math.min(width / 2, (String(points[i].label).length * 6) / 2 + 1);
        const x = Math.max(half, Math.min(width - half, xAt(i)));
        return (
          <text key={points[i].id} x={x} y="100%" dy="-3" textAnchor="middle" className="axis-label">
            {points[i].label}
          </text>
        );
      })}
    </>
  );
}

export function LineChart({ points, selectedId, onSelect, onHover }: ChartProps) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const gid = useId().replace(/:/g, '');
  const padX = 8;
  const padTop = 8;
  const plotH = Math.max(0, height - LABEL_H - padTop);
  const n = points.length;
  const xAt = (i: number) => (n <= 1 ? width / 2 : padX + (i / (n - 1)) * (width - padX * 2));
  const pick = (i: number) => onSelect(points[i].id === selectedId ? null : points[i].id);
  const { hover, move, leave, up } = useHover(n, xAt, onHover, pick);
  let body = null;
  if (width > 0 && height > 0 && n > 0) {
    const [lo0, hi0] = domain(
      points.map((p) => p.value),
      false,
    );
    const span = hi0 - lo0;
    const lo = lo0 - span * 0.08;
    const hi = hi0 + span * 0.08;
    const yAt = (v: number) => padTop + (1 - (v - lo) / (hi - lo)) * plotH;
    const pts: Pt[] = points.map((p, i) => [xAt(i), yAt(p.value)]);
    const line = monotonePath(pts);
    const baseY = padTop + plotH;
    // With values on both sides of zero, draw the zero line and fill towards it,
    // so a balance going -1200 -> +1450 does not look positive the whole way.
    const crossesZero = lo < 0 && hi > 0;
    const zeroY = crossesZero ? yAt(0) : baseY;
    const active = hover ?? (selectedId ? points.findIndex((p) => p.id === selectedId) : -1);
    body = (
      <svg
        width={width}
        height={height}
        role="img"
        aria-label="Çizgi grafik"
        onPointerMove={move}
        onPointerLeave={leave}
        onPointerUp={up}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.24" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2={width} y1={baseY + 0.5} y2={baseY + 0.5} className="gridline" />
        <line x1="0" x2={width} y1={padTop + 0.5} y2={padTop + 0.5} className="gridline dashed" />
        {crossesZero && (
          <line x1="0" x2={width} y1={Math.round(zeroY) + 0.5} y2={Math.round(zeroY) + 0.5} className="gridline zero" />
        )}
        {n > 1 && <path d={`${line}L${pts[n - 1][0]},${zeroY}L${pts[0][0]},${zeroY}Z`} fill={`url(#${gid})`} />}
        {n === 1 && (
          <line x1={padX} x2={width - padX} y1={pts[0][1]} y2={pts[0][1]} className="single-line" />
        )}
        {n > 1 && (
          <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {active >= 0 && active < n && (
          <line x1={pts[active][0]} x2={pts[active][0]} y1={padTop} y2={baseY} className="crosshair" />
        )}
        {pts.map((p, i) =>
          i === active || i === n - 1 || n === 1 ? (
            <circle key={points[i].id} cx={p[0]} cy={p[1]} r={i === active || n === 1 ? 4.5 : 3} className="dot" />
          ) : null,
        )}
        <XLabels points={points} xAt={xAt} width={width} />
      </svg>
    );
  }
  return (
    <div ref={ref} className="chart-area tone-accent">
      {body}
    </div>
  );
}

export function BarChart({ points, selectedId, onSelect, onHover }: ChartProps) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const padTop = 8;
  const plotH = Math.max(0, height - LABEL_H - padTop);
  const n = points.length;
  const slot = n > 0 ? width / n : 0;
  const xAt = (i: number) => slot * i + slot / 2;
  const pick = (i: number) => onSelect(points[i].id === selectedId ? null : points[i].id);
  const { hover, move, leave, up } = useHover(n, xAt, onHover, pick);
  let body = null;
  if (width > 0 && height > 0 && n > 0) {
    const [lo, hi] = domain(
      points.map((p) => p.value),
      true,
    );
    const yAt = (v: number) => padTop + (1 - (v - lo) / (hi - lo)) * plotH;
    const zeroY = yAt(0);
    const bw = Math.max(3, Math.min(28, slot * 0.62));
    const r = Math.min(5, bw / 2);
    const active = hover ?? (selectedId ? points.findIndex((p) => p.id === selectedId) : -1);
    body = (
      <svg
        width={width}
        height={height}
        role="img"
        aria-label="Sütun grafik"
        onPointerMove={move}
        onPointerLeave={leave}
        onPointerUp={up}
      >
        <line x1="0" x2={width} y1={Math.round(zeroY) + 0.5} y2={Math.round(zeroY) + 0.5} className="gridline" />
        {points.map((p, i) => {
          const x = xAt(i) - bw / 2;
          const y = yAt(p.value);
          const top = Math.min(y, zeroY);
          const h = Math.max(1, Math.abs(zeroY - y));
          const rr = Math.min(r, h);
          // Rounded on the end away from zero.
          const d =
            p.value >= 0
              ? `M${x},${top + h}V${top + rr}Q${x},${top} ${x + rr},${top}H${x + bw - rr}Q${x + bw},${top} ${x + bw},${top + rr}V${top + h}Z`
              : `M${x},${top}V${top + h - rr}Q${x},${top + h} ${x + rr},${top + h}H${x + bw - rr}Q${x + bw},${top + h} ${x + bw},${top + h - rr}V${top}Z`;
          const dim = active >= 0 ? i !== active : i !== n - 1;
          return <path key={p.id} d={d} className={`bar ${p.value < 0 ? 'tone-neg' : ''} ${dim ? 'dim' : ''}`} />;
        })}
        <XLabels points={points} xAt={xAt} width={width} />
      </svg>
    );
  }
  return (
    <div ref={ref} className="chart-area tone-accent">
      {body}
    </div>
  );
}
