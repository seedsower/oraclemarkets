import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { redis } from "@/lib/redis";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { DEBATE_MOD_ACTIONS, debateModMessage } from "@/lib/debates";
import { adminWallets } from "@/lib/server/admin-wallets";
import { CATEGORY_MAX_SKEW_SECS, verifyWalletSignature } from "@/lib/server/categories";
import { DK, adminDebates, debateStats, feedEnabled } from "@/lib/server/debates";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** GET → the moderation queue, 7 days of finder stats and cost, and the feed flags. */
export async function GET() {
  const [items, stats] = await Promise.all([
    adminDebates().catch(() => []),
    debateStats(7).catch(() => []),
  ]);
  return json({
    items,
    stats,
    feedEnabled: feedEnabled(),
    autoPublish: process.env.DEBATE_AUTO_PUBLISH === "true",
  });
}

function isPubkey(v: unknown): v is string {
  try {
    return typeof v === "string" && new PublicKey(v).toBase58() === v;
  } catch {
    return false;
  }
}

const MOD_STATE = { approve: "approved", hide: "hidden", pin: "pinned" } as const;

/** POST { signer, ts, signature, id, action } — an admin wallet signs debateModMessage. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const { signer, ts, signature, id, action } = b ?? {};
  const act = DEBATE_MOD_ACTIONS.find((a) => a === action);
  if (!isPubkey(signer) || typeof ts !== "number" || typeof signature !== "string" || !act)
    return json({ error: "Invalid request." }, 400);
  if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id))
    return json({ error: "Invalid request." }, 400);
  if (Math.abs(ts - Math.floor(Date.now() / 1000)) > CATEGORY_MAX_SKEW_SECS)
    return json({ error: "Signature expired — try again." }, 400);
  const limit = await rateLimit(`debate-mod:${clientIp(req)}`, 300, 3600);
  if (!limit.ok) return json({ error: "Too many requests." }, 429);
  if (!verifyWalletSignature(debateModMessage(act, id, ts), signature, signer))
    return json({ error: "Bad signature." }, 401);
  if (!adminWallets().has(signer)) return json({ error: "Not an admin wallet." }, 403);
  if (!redis) return json({ error: "Unavailable." }, 503);
  if (act === "clear") await redis.hdel(DK.mod, id);
  else await redis.hset(DK.mod, id, MOD_STATE[act]);
  return json({ ok: true });
}
