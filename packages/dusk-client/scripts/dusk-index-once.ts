/**
 * One indexing pass (what the keeper runs on a timer), for local checks.
 *
 *   REDIS_URL=redis://127.0.0.1:6379 pnpm --filter @oracle-markets/dusk-client index-once
 *
 * DUSK_LINK=<omMarket>:<yes|no>:<duskMarket> first writes that link, reading
 * its LP mints from chain (Phase 2's admin launch will do this for real).
 */
import IORedis from "ioredis";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { createDuskClient, keypairWallet } from "../src/sdk";
import { loadDuskConfig } from "../src/config";
import { indexAll, sdkDecoder } from "../src/indexer";
import { getLink, saveLink, type OutcomeSide } from "../src/links";
import type { PositionRecord } from "../src/store";

async function linkFromEnv(kv: IORedis, connection: Connection) {
  const spec = process.env.DUSK_LINK;
  if (!spec) return;
  const [omMarket, side, duskMarket] = spec.split(":") as [string, OutcomeSide, string];
  if (await getLink(kv, omMarket, side)) return console.log(`link ${omMarket}:${side} exists`);
  const cfg = loadDuskConfig();
  const { dusk } = await createDuskClient(cfg, connection, await keypairWallet(Keypair.generate()));
  const m = await dusk.get.market(new PublicKey(duskMarket));
  await saveLink(kv, {
    omMarket,
    side,
    duskMarket,
    srlpMint: m.srlpMint.toBase58(),
    baseHlpMint: m.baseSide.hlpMint.toBase58(),
    quoteHlpMint: m.quoteSide.hlpMint.toBase58(),
    createdAt: new Date().toISOString(),
    status: "active",
    params: { source: "dusk-index-once" },
  });
  console.log(`linked ${omMarket}:${side} → ${duskMarket}`);
}

async function main() {
  const cfg = loadDuskConfig();
  const kv = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
    maxRetriesPerRequest: 2,
  });
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  try {
    await linkFromEnv(kv, connection);
    const { decoder, bs58decode } = await sdkDecoder(cfg);
    const r = await indexAll(
      {
        connection,
        kv,
        programId: new PublicKey(cfg.programId),
        decoder,
        bs58decode,
        log: (m, e) => console.log(m, e ?? ""),
      },
      Number(process.env.DUSK_INDEX_MAX_TX ?? 200),
    );
    console.log(
      `indexed ${r.txs} transactions across ${r.markets} linked market(s), ${r.errors} errors`,
    );
    for (const key of await kv.keys("dusk:pos:*")) {
      const p = JSON.parse((await kv.get(key))!) as PositionRecord;
      console.log(
        `  ${p.kind.padEnd(8)} ${p.status.padEnd(10)} ${p.position} owner ${p.owner.slice(0, 8)} collateral ${JSON.stringify(p.collateral)} debt ${JSON.stringify(p.debt)} (${p.lastEvent})`,
      );
    }
    for (const key of await kv.keys("dusk:open:*"))
      console.log(`  ${key}: ${(await kv.smembers(key)).length} open`);
  } finally {
    kv.disconnect();
  }
}

main().catch((e) => {
  console.error("✗", e instanceof Error ? e.message : e);
  process.exit(1);
});
