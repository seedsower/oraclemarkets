/**
 * Phase 6: liquidation backstop + monitoring for linked Dusk markets.
 *
 * Every pass, for each open indexed position (dusk:open:<market>):
 *   - preview_liquidation_health → equity share vs the maintenance margin,
 *     stored in dusk:health:<position> (admin page) and alerted when close
 *   - below maintenance → preview_flash_amm_liquidation; when the buyer's
 *     credit − debit clears DUSK_LIQ_MIN_PROFIT_USDC and the budget allows,
 *     run the permissionless flash liquidation settled through the Dusk AMM
 *     (seized collateral sold in the same transaction; no external route)
 * Plus: USDC utilization > DUSK_UTILIZATION_ALERT (0.7) raises an alert.
 * Liquidations continue after resolution (the spec's backstop for leftovers).
 *
 *   dusk:health:<position>     JSON health snapshot
 *   dusk:liq:runs              our liquidations (last 200)
 *   dusk:liq:count:<day>       budget: liquidations sent today
 *   dusk:liq-lut:<market>      lookup table used for that market's flash transactions
 */
import {
  AddressLookupTableProgram,
  PublicKey,
  type AddressLookupTableAccount,
  type Connection,
  type Keypair,
  type TransactionInstruction,
} from "@solana/web3.js";
import type { DuskConfig } from "./config";
import type { DuskLink } from "./links";
import { listLinks } from "./links";
import { createDuskClient, keypairWallet } from "./sdk";
import { K as POS, type PositionRecord } from "./store";
import { rootedSlot, send, sendV0, waitPastSlot } from "./tx";
import { alert, type WinddownDeps, type WinddownKv } from "./winddown-run";

export interface LiquidationConfig {
  minProfitUsdc: number;
  maxDebitUsdc: number;
  maxPerDay: number;
  warnMarginBps: number;
  utilizationAlert: number;
}

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export function loadLiquidationConfig(
  env: Record<string, string | undefined> = process.env,
): LiquidationConfig {
  return {
    minProfitUsdc: num(env.DUSK_LIQ_MIN_PROFIT_USDC, 0.01),
    maxDebitUsdc: num(env.DUSK_LIQ_MAX_DEBIT_USDC, 50),
    maxPerDay: num(env.DUSK_LIQ_MAX_PER_DAY, 20),
    warnMarginBps: num(env.DUSK_LIQ_WARN_MARGIN_BPS, 300),
    utilizationAlert: num(env.DUSK_UTILIZATION_ALERT, 0.7),
  };
}

export interface Health {
  collateralValue: bigint;
  debt: bigint;
  maintenanceBps: number;
}

/** Equity as bps of collateral value (0 when underwater or empty). */
export const equityBps = (h: Health) =>
  h.collateralValue <= 0n || h.debt >= h.collateralValue
    ? 0
    : Number(((h.collateralValue - h.debt) * 10_000n) / h.collateralValue);

export type Decision =
  | { action: "healthy" }
  | { action: "warn"; equityBps: number }
  | { action: "liquidate"; equityBps: number }
  | { action: "skip"; reason: string };

/** Health → what to do (before quoting). Debt-free positions are always healthy. */
export function healthDecision(h: Health, cfg: LiquidationConfig): Decision {
  if (h.debt === 0n) return { action: "healthy" };
  const e = equityBps(h);
  if (e < h.maintenanceBps) return { action: "liquidate", equityBps: e };
  if (e < h.maintenanceBps + cfg.warnMarginBps) return { action: "warn", equityBps: e };
  return { action: "healthy" };
}

/** AMM-settled quote → go / no-go against profit and budget. */
export function quoteDecision(
  q: { buyerDebit: bigint; buyerCredit: bigint },
  cfg: LiquidationConfig,
  sentToday: number,
): { go: true; profit: bigint } | { go: false; reason: string } {
  const profit = q.buyerCredit - q.buyerDebit;
  if (sentToday >= cfg.maxPerDay)
    return { go: false, reason: `daily cap ${cfg.maxPerDay} reached` };
  if (q.buyerDebit > BigInt(Math.round(cfg.maxDebitUsdc * 1e6)))
    return {
      go: false,
      reason: `needs ${Number(q.buyerDebit) / 1e6} USDC up front (> DUSK_LIQ_MAX_DEBIT_USDC)`,
    };
  if (profit < BigInt(Math.round(cfg.minProfitUsdc * 1e6)))
    return { go: false, reason: `profit ${Number(profit) / 1e6} USDC below the minimum` };
  return { go: true, profit };
}

export interface LiquidationDeps extends Omit<WinddownDeps, "cfg"> {
  cfg: LiquidationConfig;
  kv: WinddownKv & {
    incr(key: string): Promise<number>;
    expire(key: string, secs: number): Promise<unknown>;
  };
  treasury: Keypair;
}

const day = () => new Date().toISOString().slice(0, 10);
const big = (v: unknown) => BigInt(String(v ?? 0));

/** A per-market lookup table holding the flash transaction's accounts (created once by the treasury). */
async function lookupTable(
  d: LiquidationDeps,
  market: string,
  ixs: TransactionInstruction[],
): Promise<AddressLookupTableAccount> {
  const key = `dusk:liq-lut:${market}`;
  const known = await d.kv.get(key);
  const keys = [
    ...new Set(
      ixs
        .flatMap((ix) => [ix.programId, ...ix.keys.filter((k) => !k.isSigner).map((k) => k.pubkey)])
        .map((k) => k.toBase58()),
    ),
  ].map((k) => new PublicKey(k));
  let address: PublicKey;
  let have = new Set<string>();
  if (known) {
    address = new PublicKey(known);
    have = new Set(
      ((await d.connection.getAddressLookupTable(address)).value?.state.addresses ?? []).map((a) =>
        a.toBase58(),
      ),
    );
  } else {
    const [create, addr] = AddressLookupTableProgram.createLookupTable({
      authority: d.treasury.publicKey,
      payer: d.treasury.publicKey,
      recentSlot: await rootedSlot(d.connection),
    });
    await send(d.connection, d.treasury, [create], [], 50_000);
    await d.kv.set(key, addr.toBase58());
    address = addr;
  }
  const missing = keys.filter((k) => !have.has(k.toBase58()));
  for (let i = 0; i < missing.length; i += 20)
    await send(
      d.connection,
      d.treasury,
      [
        AddressLookupTableProgram.extendLookupTable({
          lookupTable: address,
          authority: d.treasury.publicKey,
          payer: d.treasury.publicKey,
          addresses: missing.slice(i, i + 20),
        }),
      ],
      [],
      50_000,
    );
  if (missing.length) await waitPastSlot(d.connection, await d.connection.getSlot("confirmed"));
  const table = (await d.connection.getAddressLookupTable(address, { commitment: "confirmed" }))
    .value;
  if (!table) throw new Error("liquidation lookup table missing");
  return table;
}

/** Health check (and maybe a liquidation) for one open position. */
async function checkPosition(
  d: LiquidationDeps,
  link: DuskLink,
  rec: PositionRecord,
): Promise<string> {
  const { dusk, sdk } = await createDuskClient(
    d.dusk,
    d.connection,
    await keypairWallet(d.treasury),
  );
  const liq = new sdk.DuskLiquidations(dusk.program as never, d.treasury.publicKey);
  const params = {
    market: link.duskMarket,
    position: rec.position,
    kind: rec.kind,
    debtAsset: "quote" as const,
  };
  const h = (await liq.previewHealth(params)) as unknown as Record<string, unknown>;
  const health: Health = {
    collateralValue: big(h.collateralValue),
    debt: big(h.debt),
    maintenanceBps: Number(String(h.maintenanceBps ?? 0)),
  };
  const dec = healthDecision(health, d.cfg);
  await d.kv.set(
    `dusk:health:${rec.position}`,
    JSON.stringify({
      at: new Date().toISOString(),
      equityBps: equityBps(health),
      maintenanceBps: health.maintenanceBps,
      collateralValue: health.collateralValue.toString(),
      debt: health.debt.toString(),
    }),
    "EX",
    3600,
  );
  if (dec.action === "healthy") return "healthy";
  if (dec.action === "warn") {
    await alert(
      d as unknown as WinddownDeps,
      link,
      "warn",
      `position ${rec.position} near liquidation: equity ${(dec.equityBps / 100).toFixed(1)}% vs maintenance ${(health.maintenanceBps / 100).toFixed(1)}%`,
      `near:${rec.position}`,
    );
    return "near liquidation";
  }
  if (dec.action !== "liquidate") return dec.action;
  const q = (await liq.previewAmm({
    ...params,
    maxRepayment: health.debt.toString(),
    full: false,
  })) as unknown as Record<string, unknown>;
  const countKey = `dusk:liq:count:${day()}`;
  const go = quoteDecision(
    { buyerDebit: big(q.buyerDebit), buyerCredit: big(q.buyerCredit) },
    d.cfg,
    Number((await d.kv.get(countKey)) ?? 0),
  );
  if (!go.go) {
    await alert(
      d as unknown as WinddownDeps,
      link,
      "warn",
      `position ${rec.position} is liquidatable but we didn't act: ${go.reason}`,
      `skip:${rec.position}`,
    );
    return `liquidatable, skipped: ${go.reason}`;
  }
  const plan = await liq.buildFlash({
    ...params,
    buyer: d.treasury.publicKey,
    maxRepayment: health.debt.toString(),
    settlement: "duskAmm",
    minBuyerCredit: ((big(q.buyerCredit) * 99n) / 100n).toString(),
  });
  const ixs = plan.instructions as TransactionInstruction[];
  const table = await lookupTable(d, link.duskMarket, ixs);
  const bh = await d.connection.getLatestBlockhash("confirmed");
  const sig = await sendV0(
    d.connection,
    d.treasury,
    sdk.flashLiquidationV0Transaction({
      payer: d.treasury.publicKey,
      recentBlockhash: bh.blockhash,
      instructions: ixs,
      lookupTables: [table],
    }),
    bh,
  );
  await d.kv.incr(countKey);
  await d.kv.expire(countKey, 3 * 86_400);
  const run = {
    at: new Date().toISOString(),
    duskMarket: link.duskMarket,
    position: rec.position,
    owner: rec.owner,
    kind: rec.kind,
    profit: Number(go.profit) / 1e6,
    signature: sig,
  };
  await d.kv.lpush("dusk:liq:runs", JSON.stringify(run));
  await d.kv.ltrim("dusk:liq:runs", 0, 199);
  await alert(
    d as unknown as WinddownDeps,
    link,
    "info",
    `liquidated ${rec.kind} position ${rec.position} (profit ${run.profit} USDC)`,
    `liq:${sig}`,
  );
  return `liquidated (${sig.slice(0, 12)}…)`;
}

/** Utilization alert for one link. */
async function utilizationCheck(d: LiquidationDeps, link: DuskLink) {
  const { dusk } = await createDuskClient(d.dusk, d.connection, await keypairWallet(d.treasury));
  const p = (await dusk.get.previewMarket(new PublicKey(link.duskMarket), {
    feePayer: d.treasury.publicKey,
  })) as unknown as { quote: Record<string, unknown> };
  const u = Number(String(p.quote.utilizationBps ?? 0)) / 10_000;
  if (u > d.cfg.utilizationAlert)
    await alert(
      d as unknown as WinddownDeps,
      link,
      "warn",
      `USDC utilization ${(u * 100).toFixed(0)}% (> ${(d.cfg.utilizationAlert * 100).toFixed(0)}%): LPs can't withdraw lent-out cash`,
      `util:${link.duskMarket}:${Math.floor(u * 10)}`,
    );
}

/** One pass over every link (resolved ones too: leftovers still get liquidated). */
export async function liquidationPass(d: LiquidationDeps): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const link of await listLinks(d.kv)) {
    if (link.status !== "closed") await utilizationCheck(d, link).catch(() => {});
    for (const position of await d.kv.smembers(POS.open(link.duskMarket))) {
      const raw = await d.kv.get(POS.pos(position));
      const rec = raw ? (JSON.parse(raw) as PositionRecord) : null;
      if (!rec || rec.status !== "open") continue;
      try {
        out[position] = await checkPosition(d, link, rec);
      } catch (e) {
        out[position] = `error: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`;
      }
    }
  }
  return out;
}
