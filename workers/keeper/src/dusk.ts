/**
 * Dusk event indexing (Phase 1), only when DUSK_ENABLED=true. Indexes every
 * linked Dusk market into Redis (dusk:pos:*, dusk:open:*, dusk:liq:*) at most
 * every DUSK_INDEX_EVERY_SECS (default 60). A bad Dusk config is logged and
 * disables this job; it never stops the keeper.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import type IORedis from "ioredis";
import { indexAll, loadDuskConfig, sdkDecoder } from "@oracle-markets/dusk-client";
import { log, errMsg } from "./log";

export type DuskJob = () => Promise<void>;

export async function makeDuskJob(redis: IORedis, keeperRpcUrl: string): Promise<DuskJob | null> {
  let cfg;
  try {
    cfg = loadDuskConfig({ ...process.env, RPC_URL: process.env.DUSK_RPC_URL || keeperRpcUrl });
  } catch (e) {
    log.error("dusk config invalid; dusk indexing off", { error: errMsg(e) });
    return null;
  }
  if (!cfg.enabled) return null;
  const { decoder, bs58decode } = await sdkDecoder(cfg);
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const programId = new PublicKey(cfg.programId);
  const everyMs = Math.max(10, Number(process.env.DUSK_INDEX_EVERY_SECS) || 60) * 1000;
  const maxTx = Math.max(1, Number(process.env.DUSK_INDEX_MAX_TX) || 200);
  let last = 0;
  log.info("dusk indexing on", {
    cluster: cfg.cluster,
    programId: cfg.programId,
    everySecs: everyMs / 1000,
  });
  return async () => {
    if (Date.now() - last < everyMs) return;
    last = Date.now();
    const r = await indexAll(
      {
        connection,
        kv: redis,
        programId,
        decoder,
        bs58decode,
        log: (m, extra) => log.info(m, (extra ?? {}) as Record<string, unknown>),
      },
      maxTx,
    );
    if (r.txs || r.errors) log.info("dusk index pass", r);
  };
}
