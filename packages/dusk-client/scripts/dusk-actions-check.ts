/**
 * Exercise the Phase 5 actions on devnet with the Dusk test wallet (small sizes):
 * market info → quote + open + close a 2× long → buy a little outcome token →
 * quote + borrow + repay/withdraw → add-liquidity quote.
 *
 *   DUSK_TEST_KEYPAIR=~/.config/solana/dusk-devnet-test.json \
 *     pnpm --filter @oracle-markets/dusk-client exec tsx scripts/dusk-actions-check.ts <om> <yes|no> <duskMarket>
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { loadDuskConfig } from "../src/config";
import { createDuskClient, keypairWallet } from "../src/sdk";
import {
  buildBorrow,
  buildCloseLeverage,
  buildOpenLeverage,
  buildRepayAndWithdraw,
  marketInfo,
  outcomeMint,
  quoteBorrow,
  quoteOpenLeverage,
  type ActionCtx,
} from "../src/actions";
import { ata, balance, send } from "../src/tx";
import { loadKeypair } from "./smoke-lib";
import type { DuskLink } from "../src/links";

const OM = new PublicKey("97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

async function main() {
  const [om, side, duskMarket] = process.argv.slice(2) as [string, "yes" | "no", string];
  const kp = loadKeypair(process.env.DUSK_TEST_KEYPAIR ?? "~/.config/solana/dusk-devnet-test.json");
  const cfg = loadDuskConfig({ ...process.env, DUSK_ENABLED: "true" });
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const { sdk, dusk } = await createDuskClient(cfg, connection, await keypairWallet(kp));
  const m = await dusk.get.market(new PublicKey(duskMarket));
  const link = {
    omMarket: om,
    side,
    duskMarket,
    srlpMint: m.srlpMint.toBase58(),
    status: "active",
    params: { swapFeeBps: 30 },
  } as unknown as DuskLink;
  const c: ActionCtx = {
    sdk,
    dusk,
    connection,
    link,
    omProgramId: OM,
    usdcMint: USDC,
    maxLeverage: 2,
  };
  const me = kp.publicKey;
  console.log("market", await marketInfo(c));

  const q = await quoteOpenLeverage(c, me, 1_000_000n, 20_000);
  console.log("leverage quote", q);
  const open = await buildOpenLeverage(c, me, 1_000_000n, 20_000, {
    positionId: new PublicKey(q.positionId),
  });
  console.log("opened", await send(connection, kp, open.ixs));
  const close = await buildCloseLeverage(c, me, open.positionId);
  console.log(
    "closed (expected",
    close.expectedUsdc,
    "USDC)",
    await send(connection, kp, close.ixs),
  );

  const outcome = outcomeMint(c);
  if ((await balance(connection, ata(outcome, me))) < 3_000_000n) {
    const omc = PmAmmClient.fromProvider(
      new AnchorProvider(connection, (await keypairWallet(kp)) as never, {
        commitment: "confirmed",
      }),
      OM,
      USDC,
    );
    console.log(
      "bought outcome on pm-AMM",
      await omc.send.swap(
        new PublicKey(om),
        side === "yes" ? "usdcToYes" : "usdcToNo",
        3_000_000,
        0,
      ),
    );
  }
  const coll = 3_000_000n;
  const bq = await quoteBorrow(c, coll);
  console.log("borrow quote", bq);
  const want = BigInt(Math.floor(bq.maxBorrow * 0.25 * 1e6));
  const b = await buildBorrow(c, me, coll, want);
  console.log("deposited + borrowed", Number(want) / 1e6, await send(connection, kp, b.ixs));
  const r = await buildRepayAndWithdraw(c, me, b.positionId);
  console.log("repaid", r.repay, "+ withdrew", await send(connection, kp, r.ixs));
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("✗", e instanceof Error ? e.message.slice(0, 600) : e);
    process.exit(1);
  },
);
