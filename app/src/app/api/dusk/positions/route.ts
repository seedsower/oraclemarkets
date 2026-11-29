import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { positionView } from "@oracle-markets/dusk-client";
import { redis } from "@/lib/redis";
import { isAccount } from "@/lib/server/art";
import { duskConfig, duskContext, readDuskLink } from "@/lib/server/dusk";

export const dynamic = "force-dynamic";

interface Indexed {
  position: string;
  kind: "leverage" | "borrow";
  status: string;
  omMarket: string;
  side: "yes" | "no";
  duskMarket: string;
  openedAt?: string;
}

/**
 * GET ?owner=<wallet> → the wallet's Dusk positions (from the keeper's index,
 * up to a minute behind) with live health for the open ones.
 */
export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? "";
  if (!duskConfig() || !redis || !isAccount(owner)) return NextResponse.json({ positions: [] });
  const keys = await redis.smembers(`dusk:owner:${owner}`).catch(() => [] as string[]);
  const rows = (await Promise.all(keys.slice(0, 50).map((p) => redis!.get(`dusk:pos:${p}`))))
    .flatMap((r) => {
      try {
        return r ? [JSON.parse(r) as Indexed] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => (b.openedAt ?? "").localeCompare(a.openedAt ?? ""));
  const positions = await Promise.all(
    rows.map(async (r) => {
      if (r.status !== "open") return { ...r, live: null };
      const link = await readDuskLink(r.omMarket, r.side);
      if (!link) return { ...r, live: null };
      try {
        const live = await positionView(await duskContext(link), r.kind, new PublicKey(r.position));
        return { ...r, linkStatus: link.status, live };
      } catch {
        return { ...r, linkStatus: link.status, live: null };
      }
    }),
  );
  return NextResponse.json({ positions }, { headers: { "Cache-Control": "no-store" } });
}
