interface Props {
  values: number[];
  width?: number;
  height?: number;
  /** Number of trailing buckets drawn as "recent" (highlighted). */
  recent?: number;
  label: string;
  className?: string;
}

/**
 * Tiny, dependency-free SVG sparkline. The newest buckets are emphasized
 * because that is what "surging" compares against the rest of the window.
 */
export default function Sparkline({ values, width = 112, height = 28, recent = 4, label, className }: Props) {
  if (!values.length) return null;
  const max = Math.max(1, ...values);
  const stepX = values.length > 1 ? width / (values.length - 1) : width;
  const pad = 2;
  const y = (v: number) => pad + (height - pad * 2) * (1 - v / max);
  const pts = values.map((v, i) => [i * stepX, y(v)] as const);
  const line = pts.map(([x, yy], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${yy.toFixed(1)}`).join('');
  const area = `${line}L${width},${height}L0,${height}Z`;
  const splitIdx = Math.max(0, values.length - recent - 1);
  const recentLine = pts.slice(splitIdx).map(([x, yy], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${yy.toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  return (
    <svg
      className={`sparkline${className ? ` ${className}` : ''}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={label}
    >
      <path className="spark-area" d={area} />
      <path className="spark-line" d={line} />
      <path className="spark-recent" d={recentLine} />
      <circle className="spark-dot" cx={last[0]} cy={last[1]} r={2.2} />
    </svg>
  );
}

export function surgeLabel(surge: number | null | undefined): { text: string; cls: string } | null {
  if (surge == null) return null;
  if (surge >= 1.15) return { text: `↑ ${surge.toFixed(1)}× usual`, cls: 'surge-up' };
  if (surge <= 0.8) return { text: `↓ ${surge.toFixed(1)}× usual`, cls: 'surge-down' };
  return { text: 'steady', cls: 'surge-flat' };
}
