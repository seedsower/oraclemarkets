"use client";

import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import type { DuskLinkSummary } from "@/lib/dusk";

/** "Leverage available" on OM markets that have a Dusk market (Phase 5 adds the panel). */
export function LeverageBadge({ account }: { account: string }) {
  const { data } = useQuery({
    queryKey: ["dusk-link", account],
    queryFn: async (): Promise<DuskLinkSummary[]> =>
      ((await (await fetch(`/api/dusk/link/${account}`)).json()) as { links: DuskLinkSummary[] })
        .links,
    staleTime: 60_000,
  });
  const live = (data ?? []).filter((l) => l.status !== "closed");
  if (!live.length) return null;
  const closing = live.every((l) => l.status === "winding_down");
  const sides = live.map((l) => l.side.toUpperCase()).join(" + ");
  return (
    <Badge variant={closing ? "no" : "yes"}>
      {closing ? `Leverage closing only (${sides})` : `Leverage available (${sides})`}
    </Badge>
  );
}
