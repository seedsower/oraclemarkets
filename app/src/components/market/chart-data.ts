/** Pure helpers for the market chart (unit-tested in chart-data.test.ts). */

export interface Point {
  t: number;
  p: number;
}

export type RangeKey = "1h" | "6h" | "1d" | "1w" | "1m" | "all";

export const RANGES: { key: RangeKey; label: string; secs: number }[] = [
  { key: "1h", label: "1H", secs: 3_600 },
  { key: "6h", label: "6H", secs: 21_600 },
  { key: "1d", label: "1D", secs: 86_400 },
  { key: "1w", label: "1W", secs: 604_800 },
  { key: "1m", label: "1M", secs: 2_592_000 },
  { key: "all", label: "ALL", secs: Infinity },
];

const nowSecs = () => Math.floor(Date.now() / 1000);

export function inRange(points: Point[], key: RangeKey, now = nowSecs()): Point[] {
  const r = RANGES.find((x) => x.key === key)!;
  return points.filter((p) => p.t >= now - r.secs);
}

/**
 * Ranges worth offering: at least two points inside, and not wider than the
 * data needs (the first range that covers all history stays; wider ones would
 * draw the same picture). ALL is always on.
 */
export function enabledRanges(points: Point[], now = nowSecs()): Set<RangeKey> {
  const out = new Set<RangeKey>(["all"]);
  const first = points[0]?.t;
  if (first === undefined) return out;
  for (const r of RANGES) {
    if (r.key === "all") continue;
    if (inRange(points, r.key, now).length < 2) continue;
    out.add(r.key);
    if (now - r.secs <= first) break; // covers everything: stop here
  }
  return out;
}

/**
 * Chart series: sorted, one value per second (the chart needs strictly
 * increasing times), ending at the live price. Fewer than two points → a flat
 * line at the current price over the last hour, flagged `empty`.
 */
export function toSeries(
  points: Point[],
  live: number,
  now = nowSecs(),
): { data: Point[]; empty: boolean } {
  const byT = new Map<number, number>();
  for (const p of [...points].sort((a, b) => a.t - b.t)) byT.set(p.t, p.p);
  const data = [...byT].map(([t, p]) => ({ t, p }));
  if (data.length < 2)
    return {
      data: [
        { t: now - 3_600, p: live },
        { t: now, p: live },
      ],
      empty: true,
    };
  const last = data[data.length - 1]!;
  if (now > last.t) data.push({ t: now, p: live });
  return { data, empty: false };
}
