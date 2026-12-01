import Link from "next/link";
import { closesIn, pct, usd } from "@/lib/format";
import type { HomeMarket } from "@/lib/server/home";
import { marketPath } from "@/lib/share";
import { BuyButtons, Change, LeverageChip } from "./market-tile";
import { PriceArea } from "./price-area";

/** The hero: the hottest market with its week of prices and one-tap Yes/No. */
export function FeaturedMarket({ m }: { m: HomeMarket }) {
  return (
    <section
      aria-labelledby="featured-h"
      className="rounded-xl border border-line bg-surface/40 p-[18px] md:p-[24px] flex flex-col gap-[16px]"
    >
      <div className="flex flex-wrap items-center gap-[8px] text-[11px] uppercase tracking-[0.06em] text-muted">
        <span className="text-accent">Featured</span>
        {m.category && <span>· {m.category.label}</span>}
        {m.leverage && <LeverageChip />}
      </div>
      <Link
        id="featured-h"
        href={marketPath(m.marketId)}
        className="text-[22px] md:text-[28px] leading-[1.15] tracking-[-0.02em] text-text-hi hover:underline underline-offset-4"
      >
        {m.name}
      </Link>
      <div className="flex items-baseline gap-[12px]">
        <span className="font-mono text-[36px] leading-none text-text-hi tabular-nums">
          {pct(m.price)}
        </span>
        <span className="text-[14px] text-muted">chance</span>
        <Change d={m.change24h} />
      </div>
      <PriceArea points={m.history} height={300} />
      <div className="max-w-[420px] w-full">
        <BuyButtons m={m} size="lg" />
      </div>
      <div className="flex flex-wrap gap-x-[18px] gap-y-[4px] text-[12px] text-muted tabular-nums">
        <span>{usd(m.volume)} vol</span>
        {m.volume24h > 0 && <span>{usd(m.volume24h)} today</span>}
        <span>{usd(m.liquidity)} liquidity</span>
        <span>{closesIn(m.endTs)}</span>
      </div>
    </section>
  );
}
