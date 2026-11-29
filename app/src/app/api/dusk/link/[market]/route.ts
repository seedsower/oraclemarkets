import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { isAccount } from "@/lib/server/art";
import type { DuskLinkSummary } from "@/lib/dusk";

export const dynamic = "force-dynamic";

/** GET → this OM market's Dusk links (for the "Leverage available" badge). */
export async function GET(_req: Request, { params }: { params: Promise<{ market: string }> }) {
  const { market } = await params;
  const links: DuskLinkSummary[] = [];
  if (redis && isAccount(market)) {
    for (const side of ["yes", "no"] as const) {
      try {
        const raw = await redis.get(`dusk:link:${market}:${side}`);
        const l = raw ? (JSON.parse(raw) as { duskMarket?: unknown; status?: unknown }) : null;
        if (
          l &&
          typeof l.duskMarket === "string" &&
          isAccount(l.duskMarket) &&
          (l.status === "active" || l.status === "winding_down" || l.status === "closed")
        )
          links.push({ side, duskMarket: l.duskMarket, status: l.status });
      } catch {
        // malformed or Redis down: no badge
      }
    }
  }
  return NextResponse.json(
    { links },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
  );
}
