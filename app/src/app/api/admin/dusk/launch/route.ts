import { NextResponse } from "next/server";
import { duskLaunchMessage } from "@/lib/dusk";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { redis } from "@/lib/redis";
import { adminWallets } from "@/lib/server/admin-wallets";
import { isAccount } from "@/lib/server/art";
import { CATEGORY_MAX_SKEW_SECS, verifyWalletSignature } from "@/lib/server/categories";

export const dynamic = "force-dynamic";

/**
 * POST { omMarket, side, signer, ts, signature } — an admin wallet signs
 * duskLaunchMessage(...). Only queues the request (dusk:launch-requests): the
 * keeper re-checks eligibility and budgets, then launches with its own keys.
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const { omMarket, side, signer, ts, signature } = b ?? {};
  if (
    typeof omMarket !== "string" ||
    !isAccount(omMarket) ||
    (side !== "yes" && side !== "no") ||
    typeof signer !== "string" ||
    !isAccount(signer)
  )
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  if (
    typeof ts !== "number" ||
    typeof signature !== "string" ||
    Math.abs(ts - Date.now() / 1000) > CATEGORY_MAX_SKEW_SECS
  )
    return NextResponse.json({ error: "Signature expired — try again." }, { status: 400 });
  const limit = await rateLimit(`dusk-launch:${clientIp(req)}`, 10, 3600);
  if (!limit.ok) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  if (!verifyWalletSignature(duskLaunchMessage(omMarket, side, ts), signature, signer))
    return NextResponse.json({ error: "Bad signature." }, { status: 401 });
  if (!adminWallets().has(signer))
    return NextResponse.json(
      { error: "Only an admin wallet can enable leverage." },
      { status: 403 },
    );
  if (!redis) return NextResponse.json({ error: "Storage not configured." }, { status: 503 });
  try {
    if (await redis.get(`dusk:link:${omMarket}:${side}`))
      return NextResponse.json(
        { error: "Leverage is already enabled for this side." },
        { status: 409 },
      );
    const field = `${omMarket}:${side}`;
    if ((await redis.hget("dusk:launch-requests", field)) !== null)
      return NextResponse.json({ error: "Already queued." }, { status: 409 });
    await redis.hset(
      "dusk:launch-requests",
      field,
      JSON.stringify({ by: signer, at: new Date().toISOString() }),
    );
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Storage unavailable — try again." }, { status: 503 });
  }
}
