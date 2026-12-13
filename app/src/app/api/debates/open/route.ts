import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { redis } from "@/lib/redis";
import { rateLimit } from "@/lib/rate-limit";
import { DEBATE_MAX_STAKE } from "@/lib/debates";
import { DK, feedEnabled, openableDebate } from "@/lib/server/debates";
import { readSession, SESSION_COOKIE } from "@/lib/server/x-auth";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * POST { id, side, stake } — a signed-in X user opens a market from a debate
 * card (or joins one already open). Only enqueues: the X bot opens the bet
 * vault with the drafted terms and stakes from the caller's X wallet.
 */
export async function POST(req: NextRequest) {
  if (!feedEnabled() || !redis) return json({ error: "Debates are off." }, 503);
  const s = readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s) return json({ error: "Sign in with X first." }, 401);
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof b?.id === "string" ? b.id : "";
  const side = b?.side === "yes" || b?.side === "no" ? b.side : null;
  const stake = Number(b?.stake ?? 0);
  if (!/^[a-f0-9]{16}$/.test(id) || !side || !Number.isFinite(stake))
    return json({ error: "Invalid request." }, 400);
  if (stake < 0 || stake > DEBATE_MAX_STAKE)
    return json({ error: `Stake between $0 and $${DEBATE_MAX_STAKE}.` }, 400);
  const limit = await rateLimit(`debate-open:${s.uid}`, 10, 3600);
  if (!limit.ok) return json({ error: "Too many requests, try later." }, 429);
  if (!(await openableDebate(id))) return json({ error: "This debate isn't available." }, 404);
  const rid = randomUUID();
  const at = Date.now();
  await redis.set(DK.req(rid), JSON.stringify({ state: "pending", at }), { ex: 86_400 });
  await redis.lpush(
    DK.queue,
    JSON.stringify({ rid, cid: id, uid: s.uid, handle: s.handle, side, stake, at }),
  );
  return json({ rid });
}

/** GET ?rid= → { state: pending | opened | failed | expired, vaultId?, message? } */
export async function GET(req: NextRequest) {
  const rid = req.nextUrl.searchParams.get("rid") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(rid) || !redis) return json({ error: "Invalid request." }, 400);
  const raw = await redis.get(DK.req(rid));
  return json(raw ? JSON.parse(raw) : { state: "expired", message: "Unknown request." });
}
