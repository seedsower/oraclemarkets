import Link from "next/link";
import { Sparkline } from "@/components/ui/sparkline";
import { pct, usd } from "@/lib/format";
import type { RelatedMarket } from "@/lib/server/market-detail";
import { marketPath } from "@/lib/share";

/** 4–6 related open markets (same category first), server-rendered from the keeper cache. */
export function MoreMarkets({
  related,
  emphasized = false,
}: {
  related: RelatedMarket[];
  emphasized?: boolean;
}) {
  if (related.length === 0) return null;
  return (
    <section
      aria-labelledby="more-h"
      className={emphasized ? "rounded-xl border border-accent/40 p-[16px]" : ""}
    >
      <div className="flex items-baseline justify-between mb-[10px]">
        <h2 id="more-h" className="text-[16px] text-text-hi font-medium">
          More markets
        </h2>
        <Link href="/markets" className="text-[13px] text-muted hover:text-text-hi">
          See all
        </Link>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-[10px]">
        {related.map((r) => (
          <li key={r.publicKey}>
            <Link
              href={marketPath(r.marketId)}
              className="flex items-center gap-[12px] h-full rounded-xl border border-line bg-surface/40 p-[12px] hover:border-line-2 transition-colors"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] leading-[1.3] text-text line-clamp-2">
                  {r.name}
                </span>
                <span className="block mt-[4px] text-[12px] text-muted tabular-nums">
                  {r.volume !== null ? `${usd(r.volume)} vol` : "New"}
                </span>
              </span>
              <span className="flex flex-col items-end gap-[4px] shrink-0">
                <span className="font-mono text-[16px] text-text-hi tabular-nums">
                  {pct(r.price)}
                </span>
                <Sparkline
                  points={r.history.length > 1 ? r.history : [r.price, r.price]}
                  color={r.price >= 0.5 ? "var(--yes)" : "var(--no)"}
                  width={64}
                  height={20}
                  midline={false}
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
