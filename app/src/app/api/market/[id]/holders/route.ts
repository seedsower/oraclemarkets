import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { deriveNoMint, deriveYesMint } from "@pm-amm/sdk";
import { PROGRAM_ID } from "@/lib/constants";
import { redis } from "@/lib/redis";
import { isAccount } from "@/lib/server/art";
import { serverClient } from "@/lib/server/chain";
import { xHandles } from "@/lib/server/market-detail";

export const dynamic = "force-dynamic";

interface Holder {
  wallet: string;
  shares: number;
  handle: string | null;
}

const TTL_SECS = 60;

/** Largest token accounts of a mint → owners (2 RPC calls). */
async function top(mint: PublicKey, handles: Map<string, string>): Promise<Holder[]> {
  const conn = serverClient().connection;
  const largest = (await conn.getTokenLargestAccounts(mint)).value.filter(
    (a) => Number(a.amount) > 0,
  );
  const infos = await conn.getMultipleParsedAccounts(largest.slice(0, 10).map((a) => a.address));
  return infos.value.flatMap((info, i) => {
    const data = info?.data as { parsed?: { info?: { owner?: string } } } | undefined;
    const owner = data?.parsed?.info?.owner;
    if (!owner) return [];
    return [
      { wallet: owner, shares: Number(largest[i]!.amount), handle: handles.get(owner) ?? null },
    ];
  });
}

/** GET /api/market/<account>/holders → top 10 YES and NO holders (cached 60 s). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isAccount(id)) return NextResponse.json({ yes: [], no: [] }, { status: 400 });
  const key = `market:${id}:holders`;
  const headers = { "Cache-Control": `public, s-maxage=${TTL_SECS}, stale-while-revalidate=120` };
  try {
    const cached = redis ? await redis.get(key) : null;
    if (cached) return NextResponse.json(JSON.parse(cached), { headers });
  } catch {
    // fall through to RPC
  }
  try {
    const market = new PublicKey(id);
    const handles = await xHandles();
    const [yes, no] = await Promise.all([
      top(deriveYesMint(PROGRAM_ID, market), handles),
      top(deriveNoMint(PROGRAM_ID, market), handles),
    ]);
    const body = { yes, no };
    await redis?.set(key, JSON.stringify(body), { ex: TTL_SECS }).catch(() => {});
    return NextResponse.json(body, { headers });
  } catch {
    return NextResponse.json({ yes: [], no: [], error: "unavailable" }, { status: 503 });
  }
}
