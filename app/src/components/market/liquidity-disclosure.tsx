"use client";

import Link from "next/link";
import { MarketProjections } from "@/components/market-projections";
import { usd } from "@/lib/format";
import { useTrade } from "./trade-context";

/** Collapsed "Liquidity & pool" section: where the LP numbers live now. */
export function LiquidityDisclosure() {
  const { detail } = useTrade();
  const m = detail.market;
  return (
    <details className="group rounded-xl border border-line">
      <summary className="flex items-center justify-between min-h-[52px] px-[16px] cursor-pointer list-none text-[15px] text-text-hi [&::-webkit-details-marker]:hidden">
        Liquidity &amp; pool
        <span className="text-[13px] text-muted tabular-nums">
          {usd(detail.liquidity)} in pool{" "}
          <span aria-hidden className="inline-block transition-transform group-open:rotate-180">
            ▾
          </span>
        </span>
      </summary>
      <div className="px-[16px] pb-[16px] space-y-[12px] text-[13px] text-text-dim">
        <p>
          Prices come from an automated market maker (pm-AMM). Liquidity providers fund it and earn
          fees; its depth shrinks toward the deadline by design.
        </p>
        <MarketProjections market={m} />
        <Link
          href={`/market/${m.marketId}/lp`}
          className="inline-flex items-center min-h-[44px] px-[14px] rounded-lg border border-line-2 text-text hover:border-muted"
        >
          Provide liquidity ↗
        </Link>
      </div>
    </details>
  );
}
