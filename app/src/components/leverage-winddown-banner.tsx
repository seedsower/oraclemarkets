"use client";

import { useQuery } from "@tanstack/react-query";
import type { DuskLinkSummary } from "@/lib/dusk";

const day = (iso: string) =>
  iso
    ? new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
    : "";

/**
 * "Closing only" notice on an OM market whose Dusk market is winding down
 * before expiry. Shares the badge's query (same key), so no extra request.
 */
export function LeverageWinddownBanner({ account }: { account: string }) {
  const { data } = useQuery({
    queryKey: ["dusk-link", account],
    queryFn: async (): Promise<DuskLinkSummary[]> =>
      ((await (await fetch(`/api/dusk/link/${account}`)).json()) as { links: DuskLinkSummary[] })
        .links,
    staleTime: 60_000,
  });
  const wd = (data ?? []).filter((l) => l.status === "winding_down" && l.winddown);
  if (!wd.length) return null;
  const w = wd[0]!.winddown!;
  const sides = wd.map((l) => l.side.toUpperCase()).join(" + ");
  return (
    <div className="border border-no/40 bg-no/5 rounded-xl p-[14px] space-y-[6px] text-[13px]">
      <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-no">
        Leverage ({sides}): closing only
      </p>
      <p className="text-text">
        This market expires {day(w.end)}. New leveraged positions, borrows and collateral deposits
        are off in our app. Close or repay any Dusk position before{" "}
        <strong>{day(w.forceClose)}</strong>; after that, X-wallet positions are closed
        automatically. The pool&apos;s seed liquidity is withdrawn on {day(w.lpExit)}.
      </p>
      <p className="text-[11px] text-muted">
        Outcome tokens jump to $1 or $0 at resolution; any position still open then will very likely
        be liquidated.
      </p>
    </div>
  );
}
