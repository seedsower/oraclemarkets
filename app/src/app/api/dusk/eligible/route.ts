import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import type { DuskAlert, DuskEligibleItem, DuskLaunchRecord } from "@/lib/dusk";

export const dynamic = "force-dynamic";

const parse = <T>(raw: string | null): T | null => {
  try {
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

/**
 * GET → the keeper's launch-eligibility snapshot (dusk:eligible), queued
 * requests and launch records. Read-only; launching is POST /api/admin/dusk/launch.
 */
export async function GET() {
  const empty = {
    snapshot: null,
    pending: [] as string[],
    launches: [] as DuskLaunchRecord[],
    alerts: [] as DuskAlert[],
  };
  if (!redis) return NextResponse.json(empty);
  try {
    const snapshot = parse<{
      at: string;
      seedUsdc: number;
      maxTotalSeedUsdc: number;
      committedSeedUsdc: number;
      items: DuskEligibleItem[];
    }>(await redis.get("dusk:eligible"));
    const pending = Object.keys(await redis.hgetall("dusk:launch-requests"));
    const keys = await redis.smembers("dusk:launches");
    const launches = (await Promise.all(keys.map((k) => redis!.get(k))))
      .map((r) => parse<DuskLaunchRecord>(r))
      .filter((r): r is DuskLaunchRecord => r !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return NextResponse.json(
      { snapshot, pending, launches },
      { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
    );
  } catch {
    return NextResponse.json(empty);
  }
}
