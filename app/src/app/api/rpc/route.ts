import { NextResponse } from "next/server";
import { SERVER_RPC_URL } from "@/lib/server/chain";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Largest JSON-RPC body forwarded (a signed tx is ~1.6 KB; batches stay small). */
const MAX_BODY = 256 * 1024;
/** Per-IP requests per minute — well above what one open tab polls. */
const PER_MINUTE = Number(process.env.RPC_PROXY_PER_MINUTE || 1200);

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetches may omit it
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Browser JSON-RPC proxy: the page talks to /api/rpc and the server forwards
 * to SERVER_RPC_URL (Helius), so the browser never hits the rate-limited
 * public endpoint and the API key never reaches the client bundle.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const limit = await rateLimit(`rpc:${clientIp(req)}`, PER_MINUTE, 60);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "rate limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }
  const body = await req.text();
  if (body.length > MAX_BODY) return NextResponse.json({ error: "too large" }, { status: 413 });
  const upstream = await fetch(SERVER_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    cache: "no-store",
  });
  return new NextResponse(await upstream.text(), {
    status: upstream.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
