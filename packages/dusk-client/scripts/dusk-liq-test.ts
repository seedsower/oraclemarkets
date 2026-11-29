/**
 * Phase 6 devnet test: make a position liquidatable on purpose, then run the
 * real liquidationPass against it with an in-memory store.
 *
 *   1. test wallet opens a fragile 9× long (SDK directly; the app caps users at 2×)
 *   2. test wallet sells outcome tokens into the Dusk pool to push its price down
 *   3. wait for the EMA to follow until equity < maintenance
 *   4. liquidationPass with the treasury (curator wallet) as the liquidator
 *
 *   DUSK_TREASURY_KEYPAIR_FILE=~/.config/solana/oracle-curator-devnet.json \
 *     tsx scripts/dusk-liq-test.ts <om> <yes|no> <duskMarket>
 */
import { BN } from "@coral-xyz/anchor";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { Connection, PublicKey } from "@solana/web3.js";
import { loadDuskConfig } from "../src/config";
import { createDuskClient, keypairWallet } from "../src/sdk";
import { buildOpenLeverage, outcomeMint, quoteOpenLeverage, type ActionCtx } from "../src/actions";
import { equityBps, liquidationPass, loadLiquidationConfig } from "../src/liquidate";
import { ata, balance, ensureAta, send } from "../src/tx";
import type { DuskLink } from "../src/links";
import { K } from "../src/store";
import { loadKeypair } from "./smoke-lib";

const OM = new PublicKey("97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Sizes (raw, 6 dp): margin, outcome tokens to sell into the pool, USDC to buy them with if short. */
const MARGIN = BigInt(process.env.LIQ_MARGIN ?? 1_000_000);
const DUMP = BigInt(process.env.LIQ_DUMP ?? 15_000_000);
const BUY = Number(process.env.LIQ_BUY ?? 10_000_000);

/** Minimal in-memory Redis for liquidationPass. */
function memKv() {
  const data = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const lists = new Map<string, string[]>();
  const st = (k: string) => sets.get(k) ?? sets.set(k, new Set()).get(k)!;
  return {
    data,
    lists,
    get: async (k: string) => data.get(k) ?? null,
    set: async (k: string, v: string, ...a: unknown[]) =>
      a.includes("NX") && data.has(k) ? null : (data.set(k, v), "OK"),
    sadd: async (k: string, m: string) => st(k).add(m),
    srem: async (k: string, m: string) => st(k).delete(m),
    smembers: async (k: string) => [...st(k)],
    hgetall: async () => ({}),
    hset: async () => 1,
    lpush: async (k: string, v: string) => (lists.get(k) ?? lists.set(k, []).get(k)!).unshift(v),
    ltrim: async () => "OK",
    incr: async (k: string) => (
      data.set(k, String(Number(data.get(k) ?? 0) + 1)),
      Number(data.get(k))
    ),
    expire: async () => 1,
  };
}

async function main() {
  const [om, side, duskMarket] = process.argv.slice(2) as [string, "yes" | "no", string];
  const test = loadKeypair("~/.config/solana/dusk-devnet-test.json");
  const treasury = loadKeypair(process.env.DUSK_TREASURY_KEYPAIR_FILE!);
  const cfg = loadDuskConfig({ ...process.env, DUSK_ENABLED: "true" });
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const { sdk, dusk } = await createDuskClient(cfg, connection, await keypairWallet(test));
  const m = await dusk.get.market(new PublicKey(duskMarket));
  const link = {
    omMarket: om,
    side,
    duskMarket,
    srlpMint: m.srlpMint.toBase58(),
    baseHlpMint: m.srlpMint.toBase58(),
    quoteHlpMint: m.srlpMint.toBase58(),
    status: "active",
    createdAt: new Date().toISOString(),
    params: { swapFeeBps: 30, treasury: treasury.publicKey.toBase58() },
  } as unknown as DuskLink;
  const c: ActionCtx = {
    sdk,
    dusk,
    connection,
    link,
    omProgramId: OM,
    usdcMint: USDC,
    maxLeverage: 10,
  };
  const outcome = outcomeMint(c);
  const me = test.publicKey;

  let positionId: PublicKey;
  if (process.env.LIQ_POSITION_ID) {
    positionId = new PublicKey(process.env.LIQ_POSITION_ID); // resume an earlier run's position
  } else {
    // The program's initial margin rises with crowding: take the highest leverage it accepts.
    let lev = 0;
    for (const l of [70_000, 60_000, 50_000, 40_000, 30_000]) {
      try {
        await quoteOpenLeverage(c, me, MARGIN, l);
        lev = l;
        break;
      } catch (e) {
        console.log(`  ${l / 10_000}× refused: ${e instanceof Error ? e.message.slice(0, 80) : e}`);
      }
    }
    if (!lev) throw new Error("no leverage accepted");
    const open = await buildOpenLeverage(c, me, MARGIN, lev);
    console.log(
      `opened ${lev / 10_000}× (positionId ${open.positionId.toBase58()})`,
      await send(connection, test, open.ixs),
    );
    positionId = open.positionId;
  }
  const [position] = sdk.deriveLeveragePositionAddress(new PublicKey(duskMarket), me, positionId);
  const liq = new sdk.DuskLiquidations(dusk.program as never, treasury.publicKey);
  const health = async () => {
    const h = (await liq.previewHealth({
      market: duskMarket,
      position,
      kind: "leverage",
      debtAsset: "quote",
    })) as unknown as Record<string, unknown>;
    return {
      equity: equityBps({
        collateralValue: BigInt(String(h.collateralValue)),
        debt: BigInt(String(h.debt)),
        maintenanceBps: 0,
      }),
      maint: Number(String(h.maintenanceBps)),
    };
  };
  console.log("health after open", await health());

  if ((await balance(connection, ata(outcome, me))) < DUMP) {
    const omc = PmAmmClient.fromProvider(
      new AnchorProvider(connection, (await keypairWallet(test)) as never, {
        commitment: "confirmed",
      }),
      OM,
      USDC,
    );
    console.log(
      "bought outcome on pm-AMM",
      await omc.send.swap(new PublicKey(om), side === "yes" ? "usdcToYes" : "usdcToNo", BUY, 0),
    );
  }
  const held = await balance(connection, ata(outcome, me));
  const dump = held > DUMP ? DUMP : held;
  console.log(`selling ${Number(dump) / 1e6} ${side.toUpperCase()} into the pool`);
  console.log(
    "dumped",
    await send(connection, test, [
      ensureAta(me, USDC, me),
      await dusk.write.buildSwapInstruction({
        market: new PublicKey(duskMarket),
        trader: me,
        assetInMint: outcome,
        assetOutMint: USDC,
        exactAssetIn: new BN(dump.toString()).toString(),
        minAssetOut: "0",
      }),
    ]),
  );
  for (let i = 0; i < 24; i++) {
    const h = await health();
    console.log(
      `  t+${i * 20}s equity ${(h.equity / 100).toFixed(2)}% vs maintenance ${(h.maint / 100).toFixed(2)}%`,
    );
    if (h.equity < h.maint) break;
    await sleep(20_000);
  }

  const kv = memKv();
  kv.data.set(`dusk:link:${om}:${side}`, JSON.stringify(link));
  await kv.sadd("dusk:links", `dusk:link:${om}:${side}`);
  kv.data.set(
    K.pos(position.toBase58()),
    JSON.stringify({
      position: position.toBase58(),
      kind: "leverage",
      owner: me.toBase58(),
      status: "open",
      duskMarket,
      omMarket: om,
      side,
    }),
  );
  await kv.sadd(K.open(duskMarket), position.toBase58());
  const r = await liquidationPass({
    connection,
    kv: kv as never,
    dusk: cfg,
    cfg: loadLiquidationConfig(),
    treasury,
    omProgramId: OM,
    usdcMint: USDC,
    readMarket: async () => ({}) as never,
    log: (msg, e) => console.log(msg, JSON.stringify(e ?? {})),
  });
  console.log("\nliquidationPass:", r);
  console.log("runs:", kv.lists.get("dusk:liq:runs") ?? []);
  console.log(
    "position account after:",
    (await connection.getAccountInfo(position)) ? "still exists" : "closed",
  );
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("✗", e instanceof Error ? e.message.slice(0, 800) : e);
    process.exit(1);
  },
);
