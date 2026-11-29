import { NextResponse } from "next/server";
import { getMarketDetail } from "@/lib/server/market-detail";
import { parseId } from "@/lib/server/snapshots";

export const dynamic = "force-dynamic";

/** GET /api/market/<marketId> → MarketDetail (keeper cache first, one RPC read as the fallback). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const marketId = parseId(id);
  const detail = marketId === null ? null : await getMarketDetail(marketId);
  if (!detail) {
    return NextResponse.json(
      { error: "not found" },
      { status: 404, headers: { "Cache-Control": "public, s-maxage=10" } },
    );
  }
  return NextResponse.json(detail, {
    headers: { "Cache-Control": "public, s-maxage=5, stale-while-revalidate=10" },
  });
}
