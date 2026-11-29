/**
 * Phase 3 wiring: real venues behind ArbPorts, Redis bookkeeping, one pass.
 *
 *   dusk:arb:spent:<YYYY-MM-DD>        USDC put into arbitrage today (budget)
 *   dusk:arb:pnl:<YYYY-MM-DD>          hash duskMarket → realized P&L (USDC) today
 *   dusk:arb:log:<duskMarket>          last 200 trades (JSON), newest first
 *   dusk:arb:inventory:<om>:<side>     outcome tokens (raw) left by a failed leg 2
 *
 * The treasury (curator wallet) trades. Only `active` links; nothing inside the
 * wind-down window.
 */
import { BN } from "@coral-xyz/anchor";
import { AnchorProvider as OmProvider } from "@anchor-lang/core";
import { PublicKey, Transaction, type Connection, type Keypair } from "@solana/web3.js";
import {
  PmAmmClient,
  SWAP_FEE_BPS,
  buildSwapIxs,
  deriveNoMint,
  deriveYesMint,
  quoteSwap,
} from "@pm-amm/sdk";
import {
  executeArb,
  gap,
  inWinddown,
  planArb,
  unwindInventory,
  type ArbConfig,
  type ArbPorts,
  type ArbResult,
} from "./arb";
import type { DuskConfig } from "./config";
import { sidePrice, type OmMarketRow } from "./eligibility";
import { listLinks, type DuskLink, type LinkKv } from "./links";
import { createDuskClient, keypairWallet } from "./sdk";
import { ata, balance, ensureAta, send } from "./tx";
import { alert, type WinddownDeps } from "./winddown-run";

export interface ArbKv extends LinkKv {
  set(key: string, value: string, ...args: (string | number)[]): Promise<unknown>;
  incrbyfloat(key: string, by: number): Promise<unknown>;
  hincrbyfloat(key: string, field: string, by: number): Promise<unknown>;
  expire(key: string, secs: number): Promise<unknown>;
  lpush(key: string, value: string): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

export interface ArbDeps {
  connection: Connection;
  kv: ArbKv;
  dusk: DuskConfig;
  cfg: ArbConfig;
  treasury: Keypair;
  omProgramId: PublicKey;
  usdcMint: PublicKey;
  readMarket(om: string): Promise<OmMarketRow>;
  log?: (msg: string, extra?: object) => void;
}

const day = () => new Date().toISOString().slice(0, 10);
export const ARB = {
  spent: (d = day()) => `dusk:arb:spent:${d}`,
  pnl: (d = day()) => `dusk:arb:pnl:${d}`,
  log: (m: string) => `dusk:arb:log:${m}`,
  inventory: (om: string, side: string) => `dusk:arb:inventory:${om}:${side}`,
};

/** Real venues for one link, signed by the treasury. */
async function ports(d: ArbDeps, link: DuskLink, row: OmMarketRow): Promise<ArbPorts> {
  const omPk = new PublicKey(link.omMarket);
  const outcome =
    link.side === "yes" ? deriveYesMint(d.omProgramId, omPk) : deriveNoMint(d.omProgramId, omPk);
  const market = new PublicKey(link.duskMarket);
  const t = d.treasury.publicKey;
  const { dusk } = await createDuskClient(d.dusk, d.connection, await keypairWallet(d.treasury));
  const om = PmAmmClient.fromProvider(
    new OmProvider(d.connection, (await keypairWallet(d.treasury)) as never, {
      commitment: "confirmed",
    }),
    d.omProgramId,
    d.usdcMint,
  );
  const toSide = (yes: number) => (link.side === "yes" ? yes : 1 - yes);
  const preview = async (inMint: PublicKey, outMint: PublicKey, amount: bigint) => {
    const p = await dusk.get.previewSwap({
      market,
      assetInMint: inMint,
      assetOutMint: outMint,
      exactAssetIn: new BN(amount.toString()),
      // Simulation needs a fee payer that exists (simulated only: nothing is charged).
      feePayer: t,
    });
    return {
      out: BigInt(p.netAmountOut.toString()),
      priceAfter: Number(p.finalSpotPriceNad.toString()) / 1e9,
      start: Number(p.startPriceNad.toString()) / 1e9,
    };
  };
  /**
   * pm-AMM quote by simulating the real swap: the SDK's quote math ignores the
   * accrual the program applies first, and was 1.6–7.8% optimistic on devnet
   * (SlippageExceeded). The price after still comes from the math (sizing only).
   */
  const pmQuote = async (mode: "buy" | "sell", amount: bigint) => {
    const math = quoteSwap(row, mode, link.side, Number(amount), SWAP_FEE_BPS);
    const outMint = mode === "buy" ? outcome : d.usdcMint;
    const dir =
      mode === "buy"
        ? link.side === "yes"
          ? "usdcToYes"
          : "usdcToNo"
        : link.side === "yes"
          ? "yesToUsdc"
          : "noToUsdc";
    const outAta = ata(outMint, t);
    try {
      const ixs = await buildSwapIxs(om, {
        signer: t,
        market: omPk,
        direction: dir,
        amountIn: Number(amount),
        minOutput: 0,
      });
      const tx = new Transaction().add(...ixs);
      tx.feePayer = t;
      tx.recentBlockhash = (await d.connection.getLatestBlockhash("confirmed")).blockhash;
      const [before, sim] = await Promise.all([
        balance(d.connection, outAta),
        d.connection.simulateTransaction(tx, undefined, [outAta]),
      ]);
      const acct = sim.value.accounts?.[0];
      if (!sim.value.err && acct) {
        const after = Buffer.from(acct.data[0], "base64").readBigUInt64LE(64);
        return { out: after - before, priceAfter: toSide(math.priceAfter) };
      }
    } catch {
      // fall through to the (optimistic) math, discounted
    }
    return { out: (BigInt(math.output) * 95n) / 100n, priceAfter: toSide(math.priceAfter) };
  };
  const got = async (mint: PublicKey, run: () => Promise<string>) => {
    const before = await balance(d.connection, ata(mint, t));
    const signature = await run();
    return { signature, got: (await balance(d.connection, ata(mint, t))) - before };
  };
  const duskSwap = (inMint: PublicKey, outMint: PublicKey, amount: bigint, min: bigint) =>
    got(outMint, async () =>
      send(d.connection, d.treasury, [
        ensureAta(t, outMint, t),
        await dusk.write.buildSwapInstruction({
          market,
          trader: t,
          assetInMint: inMint,
          assetOutMint: outMint,
          exactAssetIn: amount.toString(),
          minAssetOut: min.toString(),
        }),
      ]),
    );
  const pmSwap = (
    dir: Parameters<typeof om.send.swap>[1],
    outMint: PublicKey,
    amount: bigint,
    min: bigint,
  ) => got(outMint, () => om.send.swap(omPk, dir, Number(amount), Number(min)));
  return {
    pmPrice: async () => sidePrice(row, link.side),
    duskPrice: async () => (await preview(d.usdcMint, outcome, 1_000n)).start,
    previewDuskBuy: (u) => preview(d.usdcMint, outcome, u),
    previewDuskSell: (o) => preview(outcome, d.usdcMint, o),
    quotePmBuy: (u) => pmQuote("buy", u),
    quotePmSell: (o) => pmQuote("sell", o),
    duskBuy: (u, min) => duskSwap(d.usdcMint, outcome, u, min),
    duskSell: (o, min) => duskSwap(outcome, d.usdcMint, o, min),
    pmBuy: (u, min) => pmSwap(link.side === "yes" ? "usdcToYes" : "usdcToNo", outcome, u, min),
    pmSell: (o, min) => pmSwap(link.side === "yes" ? "yesToUsdc" : "noToUsdc", d.usdcMint, o, min),
  };
}

async function book(d: ArbDeps, link: DuskLink, r: ArbResult & { pm?: number; dusk?: number }) {
  const profit = Number(r.profit) / 1e6;
  await d.kv.incrbyfloat(ARB.spent(), Number(r.usdcIn) / 1e6);
  await d.kv.expire(ARB.spent(), 3 * 86_400);
  await d.kv.hincrbyfloat(ARB.pnl(), link.duskMarket, profit);
  await d.kv.expire(ARB.pnl(), 30 * 86_400);
  await d.kv.lpush(
    ARB.log(link.duskMarket),
    JSON.stringify({ at: new Date().toISOString(), ...r }),
  );
  await d.kv.ltrim(ARB.log(link.duskMarket), 0, 199);
  if (r.inventory) await d.kv.set(ARB.inventory(link.omMarket, link.side), r.inventory);
  d.log?.("dusk arb", {
    duskMarket: link.duskMarket,
    side: link.side,
    direction: r.direction,
    usdcIn: Number(r.usdcIn) / 1e6,
    profit,
    error: r.error ?? null,
  });
}

/**
 * Phase 6 monitoring: remember when a gap above the threshold first appeared;
 * alert (deduped) if it persists longer than DUSK_GAP_ALERT_MINUTES (30).
 */
async function trackGap(d: ArbDeps, link: DuskLink, wide: boolean, detail: string) {
  const key = `dusk:gap-since:${link.duskMarket}`;
  if (!wide) return void (await d.kv.del(key));
  await d.kv.set(key, String(Date.now()), "NX");
  const since = Number((await d.kv.get(key)) ?? Date.now());
  const minutes = (Date.now() - since) / 60_000;
  if (minutes > (Number(process.env.DUSK_GAP_ALERT_MINUTES) || 30))
    await alert(
      { kv: d.kv, log: d.log } as unknown as WinddownDeps,
      link,
      "warn",
      `price gap open for ${Math.round(minutes)} min (${detail}); arbitrage isn't closing it`,
      `gap:${link.duskMarket}:${since}`,
    );
}

/** One link: unwind leftovers, then arbitrage once if the gap is wide enough. */
export async function arbLink(
  d: ArbDeps,
  link: DuskLink,
  opts: { dryRun?: boolean } = {},
): Promise<string> {
  const row = await d.readMarket(link.omMarket);
  if (row.resolved || inWinddown(row.endTs, Math.floor(Date.now() / 1000), d.cfg))
    return "wind-down: no arbitrage";
  const p = await ports(d, link, row);
  const inv = BigInt((await d.kv.get(ARB.inventory(link.omMarket, link.side))) ?? "0");
  if (inv > 0n && !opts.dryRun) {
    const u = await unwindInventory(p, inv, d.cfg);
    await d.kv.del(ARB.inventory(link.omMarket, link.side));
    // The leg-2 failure booked −usdcIn; the sale books what came back.
    await d.kv.hincrbyfloat(ARB.pnl(), link.duskMarket, Number(u.got) / 1e6);
    d.log?.("dusk arb inventory sold", {
      om: link.omMarket,
      side: link.side,
      venue: u.venue,
      usdc: Number(u.got) / 1e6,
      signature: u.signature,
    });
    return "sold leftover inventory";
  }
  const [pm, dusk] = await Promise.all([p.pmPrice(), p.duskPrice()]);
  const g = gap(pm, dusk, SWAP_FEE_BPS, Number(link.params?.swapFeeBps ?? 30), d.cfg.bandBps);
  const prices = `pm ${pm.toFixed(4)} / dusk ${dusk.toFixed(4)}`;
  await trackGap(d, link, g.act, `${prices}, gap ${g.gapBps} bps`);
  if (!g.act) return `aligned (${prices}, gap ${g.gapBps} bps ≤ ${g.thresholdBps})`;
  const spent = Number((await d.kv.get(ARB.spent())) ?? 0);
  const usdc = Number(await balance(d.connection, ata(d.usdcMint, d.treasury.publicKey))) / 1e6;
  const plan = await planArb(
    p,
    g.direction,
    pm,
    dusk,
    Math.min(d.cfg.dailyBudgetUsdc - spent, usdc),
    d.cfg,
  );
  if ("skip" in plan) return `${prices}, gap ${g.gapBps} bps: ${plan.skip}`;
  if (opts.dryRun)
    return `${prices}, gap ${g.gapBps} bps → would ${plan.direction}: ${Number(plan.usdcIn) / 1e6} USDC in, ${Number(plan.usdcOut) / 1e6} out (P&L ${Number(plan.profit) / 1e6})`;
  const r = await executeArb(p, plan, d.cfg);
  await book(d, link, { ...r, pm, dusk });
  return r.error
    ? `leg 2 failed: ${r.error}`
    : `traded ${Number(r.usdcIn) / 1e6} USDC, P&L ${Number(r.profit) / 1e6}`;
}

/** One pass over active links. A failing link doesn't stop the others. */
export async function arbPass(d: ArbDeps): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const link of (await listLinks(d.kv)).filter((l) => l.status === "active")) {
    try {
      out[`${link.omMarket}:${link.side}`] = await arbLink(d, link);
    } catch (e) {
      out[`${link.omMarket}:${link.side}`] =
        `error: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`;
    }
  }
  return out;
}
