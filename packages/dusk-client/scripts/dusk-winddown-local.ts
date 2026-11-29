/**
 * Run one wind-down pass locally for one Dusk market, optionally pretending its
 * OM market ends in DUSK_FAKE_END_IN_DAYS days (to exercise a stage now).
 *
 *   REDIS_URL=redis://127.0.0.1:6390 DUSK_FAKE_END_IN_DAYS=2 \
 *   DUSK_OPERATOR_KEYPAIR_FILE=… DUSK_TREASURY_KEYPAIR_FILE=… \
 *     pnpm --filter @oracle-markets/dusk-client exec tsx scripts/dusk-winddown-local.ts <om> <yes|no> <duskMarket> <srlpMint>
 *
 * Uses a LOCAL Redis: never point it at production.
 */
import IORedis from "ioredis";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient, marketView } from "@pm-amm/sdk";
import { loadDuskConfig } from "../src/config";
import type { OmMarketRow } from "../src/eligibility";
import { getLink, saveLink } from "../src/links";
import { loadWinddownConfig } from "../src/winddown";
import { WD, winddownLink } from "../src/winddown-run";
import { loadKeypair } from "./smoke-lib";

const OM_PROGRAM = new PublicKey("97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

async function main() {
  const [om, side, duskMarket, srlpMint] = process.argv.slice(2) as [
    string,
    "yes" | "no",
    string,
    string,
  ];
  const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6390";
  if (!/127\.0\.0\.1|localhost/.test(redisUrl)) throw new Error("local Redis only");
  const kv = new IORedis(redisUrl, { maxRetriesPerRequest: 2 });
  const dusk = loadDuskConfig({ ...process.env, DUSK_ENABLED: "true" });
  const connection = new Connection(dusk.rpcUrl, "confirmed");
  const reader = PmAmmClient.fromProvider(
    new AnchorProvider(connection, { publicKey: Keypair.generate().publicKey } as never, {}),
    OM_PROGRAM,
    USDC,
  );
  const fake = process.env.DUSK_FAKE_END_IN_DAYS;
  try {
    if (!(await getLink(kv, om, side)))
      await saveLink(kv, {
        omMarket: om,
        side,
        duskMarket,
        srlpMint,
        baseHlpMint: srlpMint,
        quoteHlpMint: srlpMint,
        createdAt: new Date().toISOString(),
        status: "active",
        params: { source: "winddown-local" },
      });
    const stage = await winddownLink(
      {
        connection,
        kv: kv as never,
        dusk,
        cfg: loadWinddownConfig(),
        omProgramId: OM_PROGRAM,
        usdcMint: USDC,
        operator: loadKeypair(process.env.DUSK_OPERATOR_KEYPAIR_FILE!),
        treasury: loadKeypair(process.env.DUSK_TREASURY_KEYPAIR_FILE!),
        readMarket: async (m) => {
          const row = marketView(
            m,
            (await reader.fetchMarket(new PublicKey(m)))!,
            Math.floor(Date.now() / 1000),
          ) as unknown as OmMarketRow;
          return fake
            ? { ...row, endTs: Math.floor(Date.now() / 1000) + Number(fake) * 86_400 }
            : row;
        },
        log: (msg, extra) => console.log(msg, JSON.stringify(extra ?? {})),
      },
      (await getLink(kv, om, side))!,
    );
    console.log(`\nstage: ${stage}`);
    console.log("exit record:", (await kv.get(WD.exit(om, side))) ?? "(none)");
  } finally {
    kv.disconnect();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("✗", e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
