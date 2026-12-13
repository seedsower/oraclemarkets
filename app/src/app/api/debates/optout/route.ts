import { NextResponse, type NextRequest } from "next/server";
import { redis } from "@/lib/redis";
import { DK } from "@/lib/server/debates";
import { readSession, SESSION_COOKIE } from "@/lib/server/x-auth";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** GET → { signedIn, handle?, optedOut } */
export async function GET(req: NextRequest) {
  const s = readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s) return json({ signedIn: false, optedOut: false });
  const optedOut = redis ? await redis.sismember(DK.optout, s.uid) : false;
  return json({ signedIn: true, handle: s.handle, optedOut });
}

/**
 * POST → exclude the signed-in X account from the debate finder: its posts
 * are never collected again and existing cards are hidden at once.
 */
export async function POST(req: NextRequest) {
  const s = readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s) return json({ error: "Sign in with X first." }, 401);
  if (!redis) return json({ error: "Unavailable, try later." }, 503);
  await redis.sadd(DK.optout, s.uid);
  return json({ ok: true, optedOut: true });
}
