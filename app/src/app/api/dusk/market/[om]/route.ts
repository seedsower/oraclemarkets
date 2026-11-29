import { NextResponse } from "next/server";
import { marketInfo } from "@oracle-markets/dusk-client";
import { redis } from "@/lib/redis";
import { isAccount } from "@/lib/server/art";
import { duskConfig, duskContext, maxLeverage, readDuskLink } from "@/lib/server/dusk";

export const dynamic = "force-dynamic";

/** GET → the Leverage panel's data for an OM market: linked sides, wind-down dates, pool info. */
export async function GET(_req: Request, { params }: { params: Promise<{ om: string }> }) {
  const { om } = await params;
  if (!duskConfig() || !isAccount(om)) return NextResponse.json({ enabled: false, sides: [] });
  const sides = [];
  for (const side of ["yes", "no"] as const) {
    const link = await readDuskLink(om, side);
    if (!link || link.status === "closed") continue;
    const wdRaw = redis ? await redis.get(`dusk:winddown:${om}:${side}`).catch(() => null) : null;
    let info = null;
    try {
      info = await marketInfo(await duskContext(link));
    } catch {
      // pool preview unavailable (RPC): the panel shows what it can
    }
    sides.push({
      side,
      duskMarket: link.duskMarket,
      srlpMint: link.srlpMint,
      status: link.status,
      winddown: wdRaw ? JSON.parse(wdRaw) : null,
      info,
    });
  }
  return NextResponse.json(
    { enabled: true, maxLeverage: maxLeverage(), sides },
    { headers: { "Cache-Control": "no-store" } },
  );
}
