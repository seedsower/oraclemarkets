/**
 * Omnipair Dusk jobs, only when DUSK_ENABLED=true (see packages/dusk-client):
 *   - index linked Dusk markets (dusk:pos:*, dusk:open:*, dusk:liq:*)
 *   - snapshot launch eligibility for /admin (dusk:eligible)
 *   - run one queued "Enable leverage" request (dusk:launch-requests), when
 *     DUSK_OPERATOR_KEYPAIR (market operator) and DUSK_TREASURY_KEYPAIR (seed
 *     funder: the curator wallet) are set
 *   - price alignment (Phase 3) every DUSK_ARB_EVERY_SECS (120) with the treasury,
 *     unless DUSK_ARB_ENABLED=false
 *   - expiry wind-down (Phase 4) every pass: link status, banner state, alerts,
 *     custodial force-close queue (executed by the xbot), operator LP exit at T − 3
 *   - liquidation backstop (Phase 6) every DUSK_LIQ_EVERY_SECS (60) with the
 *     treasury, unless DUSK_LIQ_ENABLED=false: near-margin alerts, flash
 *     liquidation when profitable and within caps, USDC utilization alerts
 * At most every DUSK_INDEX_EVERY_SECS (default 60). A bad Dusk config is logged
 * and disables these jobs; it never stops the keeper.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import type IORedis from "ioredis";
import { marketView, type PmAmmClient } from "@pm-amm/sdk";
import {
  arbPass,
  liquidationPass,
  loadLiquidationConfig,
  loadWinddownConfig,
  winddownPass,
  loadArbConfig,
  indexAll,
  loadDuskConfig,
  loadLaunchConfig,
  parseKeypair,
  processLaunchRequests,
  sdkDecoder,
  writeEligibility,
  type DuskConfig,
  type LaunchDeps,
  type OmMarketRow,
} from "@oracle-markets/dusk-client";
import { LIST_KEYS } from "./cache";
import { log, errMsg } from "./log";

export type DuskJob = () => Promise<void>;
const info = (m: string, extra?: object) => log.info(m, (extra ?? {}) as Record<string, unknown>);

/** Launch deps, or null (with a log line) when the keys aren't configured. */
function launchDeps(
  cfg: DuskConfig,
  connection: Connection,
  redis: IORedis,
  reader: PmAmmClient,
  omProgramId: PublicKey,
  usdcMint: PublicKey,
): LaunchDeps | null {
  const op = process.env.DUSK_OPERATOR_KEYPAIR;
  const tr = process.env.DUSK_TREASURY_KEYPAIR;
  if (!op || !tr) {
    log.info("dusk launches off (DUSK_OPERATOR_KEYPAIR / DUSK_TREASURY_KEYPAIR not set)");
    return null;
  }
  const operator = parseKeypair(op);
  const treasury = parseKeypair(tr);
  info("dusk launches on", {
    operator: operator.publicKey.toBase58(),
    treasury: treasury.publicKey.toBase58(),
  });
  return {
    connection,
    kv: redis as never,
    dusk: cfg,
    cfg: loadLaunchConfig(),
    operator,
    treasury,
    omProgramId,
    usdcMint,
    log: info,
    readMarket: async (om) => {
      const acct = await reader.fetchMarket(new PublicKey(om));
      if (!acct) throw new Error(`OM market ${om} not found`);
      return marketView(om, acct, Math.floor(Date.now() / 1000)) as unknown as OmMarketRow;
    },
  };
}

async function cachedMarkets(redis: IORedis): Promise<OmMarketRow[]> {
  const raw = await redis.get(LIST_KEYS.markets);
  return raw ? ((JSON.parse(raw) as { items: OmMarketRow[] }).items ?? []) : [];
}

export async function makeDuskJob(
  redis: IORedis,
  keeperRpcUrl: string,
  reader: PmAmmClient,
  omProgramId: PublicKey,
  usdcMint: PublicKey,
): Promise<DuskJob | null> {
  let cfg: DuskConfig;
  try {
    cfg = loadDuskConfig({ ...process.env, RPC_URL: process.env.DUSK_RPC_URL || keeperRpcUrl });
  } catch (e) {
    log.error("dusk config invalid; dusk jobs off", { error: errMsg(e) });
    return null;
  }
  if (!cfg.enabled) return null;
  const { decoder, bs58decode } = await sdkDecoder(cfg);
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const programId = new PublicKey(cfg.programId);
  const everyMs = Math.max(10, Number(process.env.DUSK_INDEX_EVERY_SECS) || 60) * 1000;
  const maxTx = Math.max(1, Number(process.env.DUSK_INDEX_MAX_TX) || 200);
  const launches = launchDeps(cfg, connection, redis, reader, omProgramId, usdcMint);
  let last = 0;
  let lastArb = 0;
  let lastLiq = 0;
  const liqEveryMs = Math.max(20, Number(process.env.DUSK_LIQ_EVERY_SECS) || 60) * 1000;
  const arbEveryMs = Math.max(30, Number(process.env.DUSK_ARB_EVERY_SECS) || 120) * 1000;
  const arb =
    launches && process.env.DUSK_ARB_ENABLED !== "false"
      ? { ...launches, kv: redis as never, cfg: loadArbConfig() }
      : null;
  const liq =
    launches && process.env.DUSK_LIQ_ENABLED !== "false"
      ? { ...launches, kv: redis as never, cfg: loadLiquidationConfig() }
      : null;
  info("dusk jobs on", {
    cluster: cfg.cluster,
    programId: cfg.programId,
    everySecs: everyMs / 1000,
  });
  return async () => {
    if (Date.now() - last < everyMs) return;
    last = Date.now();
    const r = await indexAll(
      { connection, kv: redis, programId, decoder, bs58decode, log: info },
      maxTx,
    );
    if (r.txs || r.errors) info("dusk index pass", r);
    const wd = await winddownPass({
      connection,
      kv: redis as never,
      dusk: cfg,
      cfg: loadWinddownConfig(),
      omProgramId,
      usdcMint,
      operator: launches?.operator,
      treasury: launches?.treasury,
      readMarket: async (om) =>
        marketView(
          om,
          (await reader.fetchMarket(new PublicKey(om)))!,
          Math.floor(Date.now() / 1000),
        ) as unknown as OmMarketRow,
      log: info,
    }).catch((e) => ({ pass: `error: ${errMsg(e)}` }));
    const wdNotable = Object.entries(wd).filter(([, v]) => v !== "active");
    if (wdNotable.length) info("dusk winddown pass", Object.fromEntries(wdNotable));
    await writeEligibility(redis as never, await cachedMarkets(redis), loadLaunchConfig()).catch(
      (e) => log.warn("dusk eligibility failed", { error: errMsg(e) }),
    );
    if (arb && Date.now() - lastArb >= arbEveryMs) {
      lastArb = Date.now();
      const r = await arbPass(arb).catch((e) => ({ pass: `error: ${errMsg(e)}` }));
      const notable = Object.entries(r).filter(([, v]) => !v.startsWith("aligned"));
      if (notable.length) info("dusk arb pass", Object.fromEntries(notable));
    }
    if (liq && Date.now() - lastLiq >= liqEveryMs) {
      lastLiq = Date.now();
      const r = await liquidationPass(liq).catch((e) => ({ pass: `error: ${errMsg(e)}` }));
      const notable = Object.entries(r).filter(([, v]) => v !== "healthy");
      if (notable.length) info("dusk liquidation pass", Object.fromEntries(notable));
      else if (Object.keys(r).length)
        info("dusk liquidation pass", { healthy: Object.keys(r).length });
    }
    if (launches) {
      const done = await processLaunchRequests(launches);
      if (done)
        info("dusk launch", {
          om: done.omMarket,
          side: done.side,
          status: done.status,
          duskMarket: done.duskMarket ?? null,
          error: done.error ?? null,
        });
    }
  };
}
