"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { IPriceLine, UTCTimestamp } from "lightweight-charts";
import { dateTime, pct } from "@/lib/format";
import { useTrade } from "./trade-context";
import { useOwnTrades, type ActivityRow } from "./activity-data";
import { RANGES, enabledRanges, inRange, toSeries, type Point, type RangeKey } from "./chart-data";

/** Canvas-resolved rgba() for a CSS custom property (the chart can't parse oklch()). */
function cssColor(name: string, alpha = 1): string {
  const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!c || !raw) return `rgba(128,128,128,${alpha})`;
  c.fillStyle = raw;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Current `data-theme` on <html> (the chart is rebuilt when it changes). */
function useTheme(): string {
  const [theme, setTheme] = useState("dark");
  useEffect(() => {
    const read = () => setTheme(document.documentElement.dataset.theme ?? "dark");
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return theme;
}

function usePoints(account: string) {
  return useQuery<Point[]>({
    queryKey: ["price-history", account, "all"],
    queryFn: async () => {
      const res = await fetch(`/api/price-history?market=${account}&range=all`);
      return res.ok ? (((await res.json()) as { points?: Point[] }).points ?? []) : [];
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

interface Readout {
  p: number;
  t: number | null;
}

async function buildChart(el: HTMLDivElement, onHover: (r: Readout | null) => void) {
  const lc = await import("lightweight-charts");
  const chart = lc.createChart(el, {
    autoSize: true,
    layout: {
      background: { color: "transparent" },
      textColor: cssColor("--muted"),
      attributionLogo: false,
      fontFamily: getComputedStyle(document.body).getPropertyValue("--font-mono") || "monospace",
    },
    grid: { vertLines: { visible: false }, horzLines: { visible: false } },
    // No scale labels: the 25/50/75 gridlines carry their own, the readout shows the value.
    rightPriceScale: { visible: false, scaleMargins: { top: 0.06, bottom: 0.06 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
    crosshair: { mode: lc.CrosshairMode.Magnet, horzLine: { visible: false, labelVisible: false } },
    handleScroll: false,
    handleScale: false,
    localization: {
      priceFormatter: (v: number) => `${Math.round(v)}%`,
      timeFormatter: (t: number) => dateTime(t),
    },
  });
  const series = chart.addSeries(lc.AreaSeries, {
    lineColor: cssColor("--yes"),
    topColor: cssColor("--yes", 0.28),
    bottomColor: cssColor("--yes", 0.02),
    lineWidth: 2,
    priceLineVisible: false,
    autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
  });
  const grid = cssColor("--line-2", 0.7);
  for (const price of [25, 50, 75])
    series.createPriceLine({
      price,
      color: grid,
      lineWidth: 1,
      lineStyle: lc.LineStyle.Dotted,
      axisLabelVisible: false,
      title: "",
    });
  chart.subscribeCrosshairMove((param) => {
    const d = param.seriesData.get(series) as { value?: number } | undefined;
    onHover(
      d?.value !== undefined && param.time ? { p: d.value / 100, t: param.time as number } : null,
    );
  });
  const markers = lc.createSeriesMarkers(series, []);
  return { lc, chart, series, markers };
}

type Built = Awaited<ReturnType<typeof buildChart>>;

/** Creates the chart (lazily loading the library) and rebuilds it on theme change. */
function useChart(
  el: React.RefObject<HTMLDivElement | null>,
  onHover: (r: Readout | null) => void,
) {
  const theme = useTheme();
  const [built, setBuilt] = useState<Built | null>(null);
  useEffect(() => {
    let dead = false;
    let mine: Built | null = null;
    if (el.current)
      buildChart(el.current, onHover).then((b) => {
        if (dead) return b.chart.remove();
        mine = b;
        setBuilt(b);
      });
    return () => {
      dead = true;
      mine?.chart.remove();
      setBuilt(null);
    };
  }, [theme, el, onHover]);
  return built;
}

interface Overlay {
  ai: number | null;
  own: ActivityRow[];
  resolved: { winner: number; t: number } | null;
}

/** Pushes the series, AI line and markers whenever data or the chart change. */
function useChartData(b: Built | null, data: Point[], o: Overlay) {
  const aiLine = useRef<IPriceLine | null>(null);
  useEffect(() => {
    if (!b) return;
    b.series.setData(data.map((d) => ({ time: d.t as UTCTimestamp, value: d.p * 100 })));
    b.chart.timeScale().fitContent();
    aiLine.current =
      o.ai === null
        ? null
        : b.series.createPriceLine({
            price: o.ai * 100,
            color: cssColor("--accent"),
            lineWidth: 1,
            lineStyle: b.lc.LineStyle.Dashed,
            axisLabelVisible: false,
            title: `AI ${Math.round(o.ai * 100)}%`,
          });
    const first = data[0]?.t ?? 0;
    const ms = o.own
      .filter((t) => t.t >= first)
      .map((t) => ({
        time: t.t as UTCTimestamp,
        position: t.kind === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
        shape: t.kind === "buy" ? ("arrowUp" as const) : ("arrowDown" as const),
        color: cssColor(t.side === "yes" ? "--yes" : "--no"),
        text: "",
      }));
    if (o.resolved)
      ms.push({
        time: o.resolved.t as UTCTimestamp,
        position: "aboveBar",
        shape: "arrowDown",
        color: cssColor("--accent"),
        text: `Resolved ${o.resolved.winner === 1 ? "YES" : "NO"}`,
      });
    b.markers.setMarkers(ms.sort((x, y) => x.time - y.time));
    return () => {
      if (aiLine.current) b.series.removePriceLine(aiLine.current);
      aiLine.current = null;
    };
  }, [b, data, o.ai, o.own, o.resolved]);
}

function RangeBar({
  value,
  enabled,
  onChange,
}: {
  value: RangeKey;
  enabled: Set<RangeKey>;
  onChange: (r: RangeKey) => void;
}) {
  return (
    <div role="group" aria-label="Time range" className="flex gap-[2px]">
      {RANGES.map((r) => (
        <button
          key={r.key}
          type="button"
          disabled={!enabled.has(r.key)}
          aria-pressed={value === r.key}
          onClick={() => onChange(r.key)}
          className={`min-w-[40px] h-[36px] px-[8px] rounded-md font-mono text-[12px] transition-colors disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-accent ${value === r.key ? "bg-surface-2 text-text-hi" : "text-muted hover:text-text-hi"}`}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

function Legend({
  ai,
  showAi,
  onToggle,
  mine,
}: {
  ai: number | null;
  showAi: boolean;
  onToggle: () => void;
  /** The viewer has trades marked on the chart. */
  mine: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-[8px] text-[11px] text-muted">
      <div className="flex items-center gap-[14px]">
        <span className="inline-flex items-center gap-[6px]">
          <span className="w-[14px] h-[2px] bg-yes" aria-hidden />
          Yes price
        </span>
        {mine && <span>▲▼ your trades</span>}
        {ai !== null && (
          <button
            type="button"
            aria-pressed={showAi}
            onClick={onToggle}
            className={`inline-flex items-center gap-[6px] min-h-[32px] ${showAi ? "" : "line-through opacity-60"}`}
          >
            <span className="w-[14px] border-t-2 border-dashed border-accent" aria-hidden />
            AI forecast {pct(ai)} (latest)
          </button>
        )}
      </div>
      <a
        href="https://www.tradingview.com/"
        target="_blank"
        rel="noopener noreferrer"
        className="hover:text-text-hi"
      >
        Chart by TradingView
      </a>
    </div>
  );
}

/** Y positions of the 25/50/75% gridlines (HTML labels: the price scale is hidden). */
function useGridLabels(b: Built | null, el: React.RefObject<HTMLDivElement | null>) {
  const [ys, setYs] = useState<{ v: number; y: number }[]>([]);
  useEffect(() => {
    if (!b || !el.current) return;
    const read = () =>
      setYs(
        [25, 50, 75].flatMap((v) => {
          const y = b.series.priceToCoordinate(v);
          return y === null ? [] : [{ v, y }];
        }),
      );
    const ro = new ResizeObserver(() => requestAnimationFrame(read));
    ro.observe(el.current);
    requestAnimationFrame(read);
    return () => ro.disconnect();
  }, [b, el]);
  return ys;
}

/** Probability chart: 0–100%, time ranges, hover readout, AI line, resolution + own-trade markers. */
export function PriceChart() {
  const { detail } = useTrade();
  const m = detail.market;
  const el = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Readout | null>(null);
  const built = useChart(el, setHover);
  const { data: points = [] } = usePoints(m.publicKey);
  const own = useOwnTrades(m.publicKey);
  const [range, setRange] = useState<RangeKey>("all");
  const [showAi, setShowAi] = useState(true);
  const enabled = useMemo(() => enabledRanges(points), [points]);
  const shown = useMemo(
    () =>
      toSeries(inRange(points, range), m.price, Math.min(Math.floor(Date.now() / 1000), m.endTs)),
    [points, range, m.price, m.endTs],
  );
  const ai = detail.meta?.aiNow ?? null;
  const lastT = shown.data.at(-1)?.t ?? m.endTs;
  const resolved = useMemo(
    () => (m.resolved ? { winner: m.winningSide, t: lastT } : null),
    [m.resolved, m.winningSide, lastT],
  );
  useChartData(built, shown.data, { ai: showAi ? ai : null, own, resolved });
  const grid = useGridLabels(built, el);
  const readout = hover ?? { p: m.price, t: null };
  return (
    <section aria-label="Price history" className="space-y-[10px]">
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <p className="text-[13px] text-muted tabular-nums min-h-[20px]">
          <span className="text-text-hi font-mono">{pct(readout.p)}</span>{" "}
          {readout.t ? dateTime(readout.t) : m.endTs * 1000 > Date.now() ? "now" : "at close"}
        </p>
        <RangeBar
          value={enabled.has(range) ? range : "all"}
          enabled={enabled}
          onChange={setRange}
        />
      </div>
      <div className="relative h-[220px] md:h-[300px]">
        <div ref={el} className="absolute inset-0" />
        {grid.map((g) => (
          <span
            key={g.v}
            aria-hidden
            style={{ top: g.y - 16 }}
            className="absolute right-[2px] font-mono text-[11px] text-muted pointer-events-none"
          >
            {g.v}%
          </span>
        ))}
        {shown.empty && (
          <p className="absolute inset-x-0 top-[38%] text-center text-[13px] text-muted pointer-events-none">
            Price history starts with the first trade
          </p>
        )}
      </div>
      <Legend ai={ai} showAi={showAi} onToggle={() => setShowAi(!showAi)} mine={own.length > 0} />
    </section>
  );
}
