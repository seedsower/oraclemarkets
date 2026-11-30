import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  buildAddLiquidity,
  buildBorrow,
  buildCloseLeverage,
  buildOpenLeverage,
  buildRemoveLiquidity,
  buildRepayAndWithdraw,
  type ActionCtx,
} from "@oracle-markets/dusk-client";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { isAccount } from "@/lib/server/art";
import {
  duskConfig,
  duskContext,
  parseOwner,
  readDuskLink,
  toRaw,
  unsignedTx,
} from "@/lib/server/dusk";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

/** The instruction set for one action; throws a user-facing message when refused. */
async function build(ctx: ActionCtx, owner: PublicKey, b: Body) {
  const need = (v: bigint | null, what: string) => {
    if (!v) throw new Error(`Enter ${what}.`);
    return v;
  };
  const positionId = () => {
    if (typeof b.positionId !== "string" || !isAccount(b.positionId))
      throw new Error("Missing position.");
    return new PublicKey(b.positionId);
  };
  switch (b.action) {
    case "open_leverage": {
      const pid =
        typeof b.positionId === "string" && isAccount(b.positionId)
          ? new PublicKey(b.positionId)
          : undefined;
      const r = await buildOpenLeverage(
        ctx,
        owner,
        need(toRaw(b.margin), "a margin"),
        Math.round(Number(b.leverage) * 10_000),
        { positionId: pid },
      );
      return { ixs: r.ixs, positionId: r.positionId.toBase58() };
    }
    case "close_leverage":
      return buildCloseLeverage(ctx, owner, positionId());
    case "borrow": {
      const r = await buildBorrow(
        ctx,
        owner,
        need(toRaw(b.collateral), "collateral"),
        need(toRaw(b.amount), "an amount to borrow"),
      );
      return { ixs: r.ixs, positionId: r.positionId.toBase58() };
    }
    case "repay_withdraw":
      return buildRepayAndWithdraw(ctx, owner, positionId());
    case "add_liquidity":
      return buildAddLiquidity(ctx, owner, need(toRaw(b.usdc), "an amount"));
    case "remove_liquidity": {
      const shares = typeof b.srlp === "string" && /^\d+$/.test(b.srlp) ? BigInt(b.srlp) : null;
      return buildRemoveLiquidity(ctx, owner, need(shares, "shares to remove"));
    }
  }
  throw new Error("Unknown action.");
}

/**
 * POST { om, side, owner, action, ... } → { tx } — an unsigned transaction the
 * user's wallet signs and sends. Built server-side so the wind-down guard and
 * the leverage cap always apply.
 */
export async function POST(req: Request) {
  if (!duskConfig())
    return NextResponse.json({ error: "Leverage is not enabled." }, { status: 404 });
  const b = (await req.json().catch(() => null)) as Body | null;
  const om = String(b?.om ?? "");
  const side = b?.side === "no" ? "no" : "yes";
  const owner = parseOwner(b?.owner);
  if (!b || !isAccount(om) || !owner)
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const limit = await rateLimit(`dusk-tx:${clientIp(req)}`, 60, 600);
  if (!limit.ok) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const link = await readDuskLink(om, side);
  if (!link)
    return NextResponse.json({ error: "No leverage market for this side." }, { status: 404 });
  try {
    const ctx = await duskContext(link);
    const { ixs, ...rest } = await build(ctx, owner, b);
    return NextResponse.json(
      { tx: await unsignedTx(ctx, owner, ixs), ...rest },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message.slice(0, 300) : "Could not build the transaction." },
      { status: 422 },
    );
  }
}
