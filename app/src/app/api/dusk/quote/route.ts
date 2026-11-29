import { NextResponse } from "next/server";
import { buildAddLiquidity, quoteBorrow, quoteOpenLeverage } from "@oracle-markets/dusk-client";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { isAccount } from "@/lib/server/art";
import { duskConfig, duskContext, parseOwner, readDuskLink, toRaw } from "@/lib/server/dusk";

export const dynamic = "force-dynamic";

/**
 * POST { om, side, kind, owner, ... } → a simulated quote.
 *   leverage:      { margin (USDC), leverage (×) }   needs the owner's wallet funded
 *   borrow:        { collateral (outcome tokens) }
 *   add_liquidity: { usdc }
 */
export async function POST(req: Request) {
  if (!duskConfig())
    return NextResponse.json({ error: "Leverage is not enabled." }, { status: 404 });
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const om = String(b?.om ?? "");
  const side = b?.side === "no" ? "no" : "yes";
  const owner = parseOwner(b?.owner);
  if (!isAccount(om) || !owner)
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const limit = await rateLimit(`dusk-quote:${clientIp(req)}`, 120, 600);
  if (!limit.ok) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const link = await readDuskLink(om, side);
  if (!link)
    return NextResponse.json({ error: "No leverage market for this side." }, { status: 404 });
  try {
    const ctx = await duskContext(link);
    if (b?.kind === "leverage") {
      const margin = toRaw(b.margin);
      const lev = Number(b.leverage);
      if (!margin || !Number.isFinite(lev))
        return NextResponse.json({ error: "Enter a margin and leverage." }, { status: 400 });
      return NextResponse.json({
        quote: await quoteOpenLeverage(ctx, owner, margin, Math.round(lev * 10_000)),
      });
    }
    if (b?.kind === "borrow") {
      const coll = toRaw(b.collateral);
      if (!coll) return NextResponse.json({ error: "Enter collateral." }, { status: 400 });
      return NextResponse.json({ quote: await quoteBorrow(ctx, coll) });
    }
    if (b?.kind === "add_liquidity") {
      const usdc = toRaw(b.usdc);
      if (!usdc) return NextResponse.json({ error: "Enter an amount." }, { status: 400 });
      const r = await buildAddLiquidity(ctx, owner, usdc);
      return NextResponse.json({
        quote: { outcomeNeeded: r.outcomeNeeded, usdcNeeded: r.usdcNeeded, srlp: r.srlp },
      });
    }
    return NextResponse.json({ error: "Unknown quote." }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message.slice(0, 300) : "Quote failed." },
      { status: 422 },
    );
  }
}
