import { NextResponse } from "next/server";
import { feedEnabled, publicDebates } from "@/lib/server/debates";

export const dynamic = "force-dynamic";

/** GET → { enabled, items } — approved debate cards for /debates and the home page. */
export async function GET(req: Request) {
  const asked = Number(new URL(req.url).searchParams.get("limit"));
  const limit = Math.min(30, Math.max(1, asked || 30));
  if (!feedEnabled()) return NextResponse.json({ enabled: false, items: [] });
  const items = await publicDebates(limit).catch(() => []);
  return NextResponse.json(
    { enabled: true, items },
    { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=60" } },
  );
}
