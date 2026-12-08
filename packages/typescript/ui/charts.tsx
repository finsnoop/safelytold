'use client';

/* Dependency-free SVG charting kit for the safelytold design system.
 *
 * Everything reads the theme variables (--accent, --surface-2, --muted,
 * --danger ...) so light/dark follow automatically. No chart library is
 * needed: line, area, sparkline and breakdown bars are drawn directly.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

/* ------------------------------------------------------------------ */
/* Measurement hook                                                    */
/* ------------------------------------------------------------------ */

function useMeasure<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.getBoundingClientRect().width);
    update();
    const ro = new ResizeObserver(() => {
      setWidth(el.getBoundingClientRect().width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function niceCeil(value: number): number {
  if (value <= 1) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) {
    const nice = step * magnitude;
    if (nice >= value) return nice;
  }
  return 10 * magnitude;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function btn(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/* ------------------------------------------------------------------ */
/* Delta                                                               */
/* ------------------------------------------------------------------ */

export function Delta({ value, pct, label }: { value?: number | null; pct?: number | null; label?: string }) {
  if (value == null) return <span className="delta delta-flat">—</span>;
  const tone = value > 0 ? 'delta-up' : value < 0 ? 'delta-down' : 'delta-flat';
  const arrow = value > 0 ? '↑' : value < 0 ? '↓' : '→';
  const pctText = pct == null ? '' : ` · ${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
  return (
    <span className={`delta ${tone}`}>
      {arrow} {Math.abs(value)}{pctText}
      {label && <span className="delta-label">{label}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Sparkline                                                           */
/* ------------------------------------------------------------------ */

export interface SparklineProps {
  points: (number | null)[];
  width?: number;
  height?: number;
  tone?: 'accent' | 'ok' | 'warn' | 'danger';
}

export function Sparkline({ points, width = 96, height = 28, tone = 'accent' }: SparklineProps) {
  const values = points.map((p) => (p == null ? null : Math.max(p, 0)));
  const present = values.filter((v): v is number => v != null);
  const max = present.length ? Math.max(...present, 1) : 1;
  const min = present.length ? Math.min(...present, 0) : 0;
  const span = Math.max(max - min, 1);
  const n = values.length || 1;

  const x = (i: number) => (n <= 1 ? width / 2 : (i / (n - 1)) * width);
  const y = (v: number) => height - 3 - ((v - min) / span) * (height - 6);

  const segment: string[] = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const px = x(i).toFixed(1);
    const py = y(v).toFixed(1);
    segment.push(`${segment.length ? 'L' : 'M'}${px},${py}`);
  });
  const line = segment.join(' ');
  const areaPath = line
    ? `${line} L${x(lastIndex(values)).toFixed(1)},${height} L${x(firstIndex(values)).toFixed(1)},${height} Z`
    : '';

  return (
    <svg
      className={`sparkline sparkline-${tone}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      aria-hidden="true"
      focusable="false"
    >
      {areaPath && <path d={areaPath} className="sparkline-area" />}
      {line && <path d={line} className="sparkline-path" />}
    </svg>
  );

  function firstIndex(list: (number | null)[]) {
    for (let i = 0; i < list.length; i++) if (list[i] != null) return i;
    return 0;
  }
  function lastIndex(list: (number | null)[]) {
    for (let i = list.length - 1; i >= 0; i--) if (list[i] != null) return i;
    return 0;
  }
}

/* ------------------------------------------------------------------ */
/* Line / area chart                                                   */
/* ------------------------------------------------------------------ */

export interface LinePoint {
  /** ISO date of the period. */
  period: string;
  /** Published total, or null when the period is suppressed below the floor. */
  value: number | null;
  suppressed?: boolean;
  spike?: boolean;
  spikeReasons?: string[];
  deltaPct?: number | null;
  deltaAbs?: number | null;
}

export interface LineChartProps {
  points: LinePoint[];
  height?: number;
  valueSuffix?: string;
  ariaLabel?: string;
  /** Drill-down callback fired when a data point is selected. */
  onSelect?: (point: LinePoint, index: number) => void;
}

function pickAxisLabels(n: number, max = 6): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const step = Math.ceil(n / (max - 1));
  const idx: number[] = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  return idx;
}

export function LineChart({ points, height = 240, valueSuffix = '', ariaLabel = 'Trend chart', onSelect }: LineChartProps) {
  const [wrapRef, width] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const w = Math.max(width, 280);
  const pad = { l: 44, r: 14, t: 14, b: 28 };
  const cw = w - pad.l - pad.r;
  const ch = Math.max(height - pad.t - pad.b, 60);
  const n = points.length || 1;

  const present = points.filter((p) => p.value != null);
  const maxValue = present.length ? niceCeil(Math.max(...present.map((p) => p.value as number), 1)) : 1;

  const x = (i: number) => pad.l + (n <= 1 ? cw / 2 : (i / (n - 1)) * cw);
  const y = (v: number) => pad.t + ch - (v / maxValue) * ch;

  const segments: string[] = [];
  let current: string[] = [];
  points.forEach((p, i) => {
    if (p.value == null) {
      if (current.length) {
        segments.push(current.join(' '));
        current = [];
      }
      return;
    }
    current.push(`${current.length ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`);
  });
  if (current.length) segments.push(current.join(' '));
  const linePath = segments.join(' ');
  const areaPath = segments
    .map((seg) => {
      const parts = seg.split(' ');
      const m = parts[0].slice(1);
      const l = parts[parts.length - 1].slice(1);
      return `M${m} L${l} L${l.split(',')[0]},${pad.t + ch} L${m.split(',')[0]},${pad.t + ch} Z`;
    })
    .join(' ');

  const gridLines = [0, 0.25, 0.5, 0.75, 1];
  const axisLabels = pickAxisLabels(n, 6);
  const stepW = cw / Math.max(n - 1, 1);

  const active = hover != null ? points[hover] : null;
  const tooltipX = hover != null ? clamp(x(hover), 70, w - 70) : 0;

  return (
    <div ref={wrapRef} className="chart-wrap" style={{ height }}>
      {width > 0 && (
        <svg
          className="chart"
          role="img"
          aria-label={ariaLabel}
          width={w}
          height={height}
          viewBox={`0 0 ${w} ${height}`}
        >
          <title>{ariaLabel}</title>
          {gridLines.map((g) => {
            const gy = pad.t + (1 - g) * ch;
            const label = Math.round(maxValue * g);
            return (
              <g key={g}>
                <line x1={pad.l} y1={gy} x2={w - pad.r} y2={gy} className="chart-grid-line" />
                <text x={pad.l - 6} y={gy + 3} textAnchor="end" className="chart-axis-label">
                  {label}
                </text>
              </g>
            );
          })}
          {axisLabels.map((i) => (
            <text key={i} x={x(i)} y={height - 8} textAnchor="middle" className="chart-axis-label">
              {btn(points[i].period)}
            </text>
          ))}
          {areaPath && <path d={areaPath} className="chart-area" />}
          {linePath && <path d={linePath} className="chart-line" />}
          {points.map((p, i) =>
            p.value == null ? null : (
              <circle
                key={i}
                cx={x(i)}
                cy={y(p.value)}
                r={p.spike ? 5 : 3.5}
                className={`chart-point${p.spike ? ' chart-point-spike' : ''}${hover === i ? ' chart-point-hover' : ''}`}
              />
            ),
          )}
          {points.map((_, i) => (
            <rect
              key={`hit-${i}`}
              x={i === 0 ? pad.l : x(i) - stepW / 2}
              y={pad.t}
              width={i === 0 || i === n - 1 ? stepW / 2 : stepW}
              height={ch}
              className="chart-hit"
              onMouseEnter={() => setHover(i)}
              onMouseMove={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(points[i], i)}
            />
          ))}
        </svg>
      )}
      {active && (
        <div className="chart-tooltip" style={{ left: tooltipX, top: height - ch - 8 }}>
          <div className="chart-tooltip-row">
            <span className="chart-tooltip-label">{btn(active.period)}</span>
            {active.spike && <span className="chart-tooltip-spike">spike</span>}
          </div>
          <div className="chart-tooltip-value">
            {active.suppressed && active.value == null
              ? 'below privacy threshold'
              : `${active.value}${valueSuffix}`}
          </div>
          {active.deltaPct != null && (
            <div className="chart-tooltip-row">
              <span>versus previous</span>
              <span>{active.deltaAbs != null && active.deltaAbs > 0 ? '+' : ''}{active.deltaAbs} ({active.deltaPct > 0 ? '+' : ''}{active.deltaPct.toFixed(1)}%)</span>
            </div>
          )}
          {active.spikeReasons && active.spikeReasons[0] && (
            <div className="chart-tooltip-row tone-danger">{active.spikeReasons[0]}</div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Breakdown bars                                                      */
/* ------------------------------------------------------------------ */

export interface BreakdownItem {
  label: string;
  value: number | null;
  suppressed?: boolean;
  share?: number | null;
}

export function BreakdownList({ items, valueSuffix = '', note }: { items: BreakdownItem[]; valueSuffix?: string; note?: ReactNode }) {
  const max = Math.max(...items.map((i) => (i.value ?? 0)), 1);
  if (!items.length) return <p className="muted">No cohorts reached the privacy floor in this window.</p>;
  return (
    <div className="stack">
      {items.map((item, i) => (
        <div key={i} className="breakdown-row">
          <div className="breakdown-head">
            <span className="breakdown-label">{item.label}</span>
            <span className="breakdown-meta">
              {item.suppressed || item.value == null ? (
                <span className="pill tone-neutral">suppressed</span>
              ) : (
                <>
                  <strong>{item.value}{valueSuffix}</strong>
                  <span className="muted">{item.share != null ? `${item.share.toFixed(1)}%` : ''}</span>
                </>
              )}
            </span>
          </div>
          <div className="chart-bar" aria-hidden="true">
            <div className="chart-bar-fill" style={{ width: `${((item.value ?? 0) / max) * 100}%` }} />
          </div>
        </div>
      ))}
      {note && <p className="field-hint">{note}</p>}
    </div>
  );
}