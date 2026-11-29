import { NextRequest, NextResponse } from "next/server";
import { redis } from "@/lib/redis";

export const dynamic = "force-dynamic";

interface PricePoint {
  t: number;
  p: number;
}

// Points are keeper-written and change at most every ~20 s; let the edge cache them.
const CACHE = { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" };

function parsePoint(member: string): PricePoint | null {
  try {
    const v = JSON.parse(member) as Partial<PricePoint>;
    return typeof v.t === "number" && typeof v.p === "number" ? { t: v.t, p: v.p } : null;
  } catch {
    return null;
  }
}

/** Chart ranges (seconds). Long ranges read the keeper's hourly series + recent fine points. */
const RANGES: Record<string, number> = {
  "1h": 3_600,
  "6h": 21_600,
  "1d": 86_400,
  "1w": 604_800,
  "1m": 2_592_000,
  all: Infinity,
};

async function scored(key: string): Promise<PricePoint[]> {
  const raw = await redis!.zrange(key, 0, -1);
  return raw.map(parsePoint).filter((p): p is PricePoint => p !== null);
}

/** `?range=` → points inside the window (fine series, plus hourly for ≥ 1 week). */
async function rangePoints(market: string, range: string): Promise<PricePoint[]> {
  const secs = RANGES[range]!;
  const since = Math.floor(Date.now() / 1000) - secs;
  const fine = await scored(`market:${market}:prices`);
  let pts = fine;
  if (secs >= RANGES["1w"]!) {
    const hourly = await scored(`market:${market}:prices:1h`);
    const firstFine = fine[0]?.t ?? Infinity;
    pts = [...hourly.filter((p) => p.t < firstFine), ...fine];
  }
  return pts.filter((p) => p.t >= since);
}

export async function GET(req: NextRequest) {
  const marketId = req.nextUrl.searchParams.get("market");
  if (!marketId) {
    return NextResponse.json({ points: [] }, { status: 400 });
  }
  if (!redis) {
    return NextResponse.json({ points: [] }, { headers: CACHE });
  }

  const range = req.nextUrl.searchParams.get("range");
  if (range && range in RANGES) {
    try {
      return NextResponse.json({ points: await rangePoints(marketId, range) }, { headers: CACHE });
    } catch {
      return NextResponse.json({ points: [] }, { headers: CACHE });
    }
  }

  const requested = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.floor(requested), 1), 200) : 50;

  let points: PricePoint[] = [];
  try {
    const raw = await redis.zrange(`market:${marketId}:prices`, -limit, -1);
    points = raw.map(parsePoint).filter((p): p is PricePoint => p !== null);
  } catch {
    // Redis down → empty chart rather than a 500.
  }
  return NextResponse.json({ points }, { headers: CACHE });
}
