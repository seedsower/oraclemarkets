/** Server-rendered YES price line for the featured market: 0–100% axis, gridlines, filled area. */
export function PriceArea({ points, height = 220 }: { points: number[]; height?: number }) {
  const W = 600;
  const H = height;
  const pad = { l: 0, r: 40, t: 8, b: 8 };
  const n = Math.max(points.length - 1, 1);
  const x = (i: number) => pad.l + (i / n) * (W - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - p) * (H - pad.t - pad.b);
  const line = points
    .map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p).toFixed(1)}`)
    .join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)} ${H - pad.b} L${x(0)} ${H - pad.b} Z`;
  const last = points[points.length - 1] ?? 0.5;
  const tone = last >= 0.5 ? "var(--yes)" : "var(--no)";
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="w-full block"
      style={{ height }}
      role="img"
      aria-label={`YES price over the last week, now ${Math.round(last * 100)}%`}
    >
      {[0.25, 0.5, 0.75].map((g) => (
        <g key={g}>
          <line
            x1={0}
            x2={W - pad.r}
            y1={y(g)}
            y2={y(g)}
            stroke="var(--line)"
            strokeDasharray="2 4"
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={W - pad.r + 6}
            y={y(g) + 4}
            fontSize="11"
            fill="var(--muted)"
            fontFamily="var(--font-mono)"
          >
            {g * 100}%
          </text>
        </g>
      ))}
      <path d={area} fill={tone} opacity={0.08} />
      <path
        d={line}
        fill="none"
        stroke={tone}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
      <circle cx={x(points.length - 1)} cy={y(last)} r={3.5} fill={tone} />
    </svg>
  );
}
