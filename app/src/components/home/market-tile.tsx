import Link from "next/link";
import { cents, closesIn, pct, usd } from "@/lib/format";
import type { HomeMarket } from "@/lib/server/home";
import { buyPath, marketPath } from "@/lib/share";

/** "▲ 4" / "▼ 2" points over 24h; nothing under half a point. */
export function Change({ d }: { d: number | null }) {
  if (d === null || Math.abs(d) < 0.005) return null;
  const up = d > 0;
  return (
    <span className={`font-mono text-[12px] tabular-nums ${up ? "text-yes" : "text-no"}`}>
      {up ? "▲" : "▼"} {Math.round(Math.abs(d) * 100)}
    </span>
  );
}

export function LeverageChip() {
  return (
    <span className="font-mono text-[10px] tracking-[0.05em] uppercase text-accent border border-accent/40 rounded-sm px-[6px] py-[1px]">
      2× leverage
    </span>
  );
}

export function BuyButtons({ m, size = "sm" }: { m: HomeMarket; size?: "sm" | "lg" }) {
  const pad = size === "lg" ? "py-[12px] text-[15px]" : "py-[8px] text-[13px]";
  return (
    <div className="grid grid-cols-2 gap-[8px]">
      <Link
        href={buyPath(m.marketId, "yes")}
        className={`${pad} rounded-md text-center font-medium bg-yes/12 text-yes hover:bg-yes/20 transition-colors`}
      >
        Yes {cents(m.price)}
      </Link>
      <Link
        href={buyPath(m.marketId, "no")}
        className={`${pad} rounded-md text-center font-medium bg-no/12 text-no hover:bg-no/20 transition-colors`}
      >
        No {cents(1 - m.price)}
      </Link>
    </div>
  );
}

/** A market card in the home grid: question, % chance, Yes/No, volume and close. */
export function MarketTile({ m }: { m: HomeMarket }) {
  return (
    <article className="flex flex-col gap-[12px] rounded-xl border border-line bg-surface/40 p-[14px] hover:border-line-2 transition-colors">
      <div className="flex items-center gap-[8px] min-h-[18px]">
        {m.category && (
          <span className="text-[11px] text-muted uppercase tracking-[0.06em]">
            {m.category.label}
          </span>
        )}
        {m.leverage && <LeverageChip />}
      </div>
      <div className="flex items-start gap-[12px]">
        <Link
          href={marketPath(m.marketId)}
          className="flex-1 min-w-0 text-[15px] leading-[1.3] text-text-hi hover:underline underline-offset-2 line-clamp-3"
        >
          {m.name}
        </Link>
        <div className="shrink-0 text-right">
          <div className="font-mono text-[20px] leading-none text-text-hi tabular-nums">
            {pct(m.price)}
          </div>
          <div className="mt-[4px] text-[11px] text-muted">chance</div>
        </div>
      </div>
      <div className="mt-auto">
        <BuyButtons m={m} />
      </div>
      <div className="flex items-center justify-between text-[12px] text-muted tabular-nums">
        <span>{m.volume > 0 ? `${usd(m.volume)} vol` : "New"}</span>
        <span className="flex items-center gap-[8px]">
          <Change d={m.change24h} />
          {closesIn(m.endTs).replace("Closes in ", "")}
        </span>
      </div>
    </article>
  );
}
