import { NextResponse } from "next/server";
import { recentTrades, xHandles } from "@/lib/server/market-detail";
import { isAccount } from "@/lib/server/art";

export const dynamic = "force-dynamic";

/**
 * GET /api/market/<account>/activity → the newest 50 trades from the keeper's
 * trade index (up to one keeper tick behind), with X handles for bot wallets.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isAccount(id)) return NextResponse.json({ trades: [] }, { status: 400 });
  const [trades, handles] = await Promise.all([recentTrades(id, 50), xHandles()]);
  return NextResponse.json(
    { trades: trades.map((t) => ({ ...t, handle: handles.get(t.wallet) ?? null })) },
    { headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" } },
  );
}
