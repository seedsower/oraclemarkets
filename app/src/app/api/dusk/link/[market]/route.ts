import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { isAccount } from "@/lib/server/art";
import type { DuskLinkSummary, DuskSide, DuskWinddown } from "@/lib/dusk";

export const dynamic = "force-dynamic";

const STAGES = new Set(["active", "winding_down", "force_close", "lp_exit", "resolved"]);
const iso = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : "");

async function winddownOf(market: string, side: DuskSide): Promise<DuskWinddown | undefined> {
  const raw = await redis!.get(`dusk:winddown:${market}:${side}`);
  const w = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  if (!w || !STAGES.has(String(w.stage))) return undefined;
  return {
    stage: w.stage as DuskWinddown["stage"],
    windingDown: iso(w.windingDown),
    forceClose: iso(w.forceClose),
    lpExit: iso(w.lpExit),
    end: iso(w.end),
  };
}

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
          links.push({
            side,
            duskMarket: l.duskMarket,
            status: l.status,
            winddown: await winddownOf(market, side),
          });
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
