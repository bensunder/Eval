import { useState } from 'react';
import type { GateCheck } from '../../backend/src/contracts';

const W = 520;
const LINE_W = 360;
const H = 190;
const PAD = { left: 44, right: 16, top: 14, bottom: 30 };

export function LimitLine(props: {
  title: string;
  values: number[];
  limit: number;
  format: (value: number) => string;
}) {
  const { values, limit, format } = props;
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...values, limit) * 1.12;
  const x = (i: number) => PAD.left + (i / (values.length - 1)) * (LINE_W - PAD.left - PAD.right);
  const y = (value: number) => H - PAD.bottom - (value / max) * (H - PAD.top - PAD.bottom);
  const shown = active === null ? null : { i: active, value: values[active] as number };
  return (
    <figure className="chart">
      <figcaption>{props.title}</figcaption>
      <svg
        viewBox={`0 0 ${LINE_W} ${H}`}
        role="img"
        aria-label={`${props.title}, by hour: ${values.map(format).join(', ')}`}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const position = ((event.clientX - box.left) / box.width) * LINE_W;
          const nearest = Math.round(((position - PAD.left) / (LINE_W - PAD.left - PAD.right)) * (values.length - 1));
          setActive(Math.max(0, Math.min(values.length - 1, nearest)));
        }}
        onPointerLeave={() => setActive(null)}
      >
        <line x1={PAD.left} x2={LINE_W - PAD.right} y1={y(0)} y2={y(0)} className="axis" />
        <text x={PAD.left - 8} y={y(0) + 4} textAnchor="end">
          {format(0)}
        </text>
        <line x1={PAD.left} x2={LINE_W - PAD.right} y1={y(limit)} y2={y(limit)} className="limit" />
        <text x={PAD.left} y={y(limit) - 6}>
          Limit {format(limit)}
        </text>
        <polyline className="series" points={values.map((value, i) => `${x(i)},${y(value)}`).join(' ')} />
        {values.map((value, i) =>
          i === 0 || (i + 1) % 3 === 0 ? (
            <text key={`${i}-${value}`} x={x(i)} y={H - 8} textAnchor="middle">
              {i === 0 ? 'Hour 1' : i + 1}
            </text>
          ) : null,
        )}
        {shown && (
          <g>
            <line x1={x(shown.i)} x2={x(shown.i)} y1={PAD.top} y2={y(0)} className="crosshair" />
            <circle cx={x(shown.i)} cy={y(shown.value)} r="5" className="dot" />
          </g>
        )}
      </svg>
      <p className="readout">
        {shown ? `Hour ${shown.i + 1}: ${format(shown.value)}` : `Latest hour: ${format(values.at(-1) ?? 0)}`}
      </p>
    </figure>
  );
}

/** Change against production with its 95% interval. Left of zero is worse. */
export function ChangePlot({ checks }: { checks: GateCheck[] }) {
  const rows = checks.filter((check) => check.change !== null);
  const reach = Math.max(0.1, ...rows.flatMap((row) => [Math.abs(row.change?.low ?? 0), Math.abs(row.change?.high ?? 0)]));
  const x = (value: number) => 330 + (value / reach) * 150;
  const height = rows.length * 34 + 30;
  const points = (value: number) => `${value > 0 ? '+' : ''}${Math.round(value * 100)} pts`;
  return (
    <figure className="chart">
      <figcaption>Change from the release in production, with 95% interval</figcaption>
      <p className="readout">Same-case comparison: only cases scored in both releases count here.</p>
      <svg className="wide" viewBox={`0 0 580 ${height}`} role="img" aria-label="Change in each score. The table above has the numbers.">
        <line x1={x(0)} x2={x(0)} y1="0" y2={height - 24} className="axis" />
        <text x={x(-reach)} y={height - 6}>
          Worse
        </text>
        <text x={x(0)} y={height - 6} textAnchor="middle">
          No change
        </text>
        <text x={x(reach)} y={height - 6} textAnchor="end">
          Better
        </text>
        {rows.map((row, i) => {
          const change = row.change as NonNullable<GateCheck['change']>;
          const y = i * 34 + 17;
          return (
            <g key={row.id}>
              <title>{`${row.label}: ${points(change.mean)} (from ${points(change.low)} to ${points(change.high)})`}</title>
              <rect x="0" y={y - 17} width="580" height="34" fill="transparent" />
              <text x="0" y={y + 4} className="label">
                {row.label}
              </text>
              <line x1={x(change.low)} x2={x(change.high)} y1={y} y2={y} className="series" />
              <circle cx={x(change.mean)} cy={y} r="5" className="dot" />
              <text x="580" y={y + 4} textAnchor="end">
                {points(change.mean)}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

const BIN = 40;
const BINS = 15;
const shares = (totals: number[]) =>
  Array.from({ length: BINS }, (_, bin) => {
    const inside = totals.filter((total) => Math.min(BINS - 1, Math.floor(total / BIN)) === bin).length;
    return inside / totals.length;
  });

export function SpendCompare({ source, synthetic }: { source: number[]; synthetic: number[] }) {
  const before = shares(source);
  const after = shares(synthetic);
  const max = Math.max(...before, ...after) * 1.1;
  const step = (W - PAD.left - PAD.right) / BINS;
  const y = (value: number) => H - PAD.bottom - (value / max) * (H - PAD.top - PAD.bottom);
  const label = (bin: number) => (bin === BINS - 1 ? `$${bin * BIN} and up` : `$${bin * BIN} to $${(bin + 1) * BIN}`);
  return (
    <figure className="chart">
      <figcaption>Order value: share of orders in each $40 band</figcaption>
      <div className="legend">
        <span className="one">Source</span>
        <span className="two">Synthetic</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Order values in the source and synthetic data follow the same shape.">
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} className="axis" />
        <text x={PAD.left - 8} y={y(0) + 4} textAnchor="end">
          0%
        </text>
        {before.map((share, bin) => {
          const left = PAD.left + bin * step;
          const other = after[bin] ?? 0;
          return (
            <g key={label(bin)}>
              <title>{`${label(bin)}: source ${(share * 100).toFixed(1)}%, synthetic ${(other * 100).toFixed(1)}%`}</title>
              <rect x={left} y={PAD.top} width={step} height={H - PAD.top - PAD.bottom} fill="transparent" />
              <rect x={left + 3} y={y(share)} width={step / 2 - 4} height={y(0) - y(share)} className="bar-one" />
              <rect x={left + step / 2 + 1} y={y(other)} width={step / 2 - 4} height={y(0) - y(other)} className="bar-two" />
              {bin % 5 === 0 && (
                <text x={left} y={H - 8}>
                  ${bin * BIN}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
