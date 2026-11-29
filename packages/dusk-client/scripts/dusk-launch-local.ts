/**
 * Run one Dusk launch locally — the same `runLaunch` the keeper runs.
 *
 *   REDIS_URL=redis://127.0.0.1:6390 DUSK_MARKET_NAMESPACE=oracle-markets-devnet-test \
 *   DUSK_OPERATOR_KEYPAIR_FILE=~/.config/solana/dusk-operator-devnet.json \
 *   DUSK_TREASURY_KEYPAIR_FILE=~/.config/solana/oracle-curator-devnet.json \
 *     pnpm --filter @oracle-markets/dusk-client exec tsx scripts/dusk-launch-local.ts <omMarket> <yes|no>
 *
 * Use a test DUSK_MARKET_NAMESPACE so the Dusk market address can't collide
 * with the production launch of the same side (the address derives from it).
 */
import IORedis from "ioredis";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient, marketView } from "@pm-amm/sdk";
import { loadDuskConfig } from "../src/config";
import { loadLaunchConfig, type OmMarketRow } from "../src/eligibility";
import { runLaunch } from "../src/launch";
import { loadKeypair } from "./smoke-lib";

const OM_PROGRAM = new PublicKey(
  process.env.OM_PROGRAM_ID ?? "97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX",
);
const USDC = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

async function main() {
  const [om, side] = process.argv.slice(2) as [string, "yes" | "no"];
  if (!om || (side !== "yes" && side !== "no")) throw new Error("usage: <omMarket> <yes|no>");
  if (!process.env.DUSK_MARKET_NAMESPACE) throw new Error("set a test DUSK_MARKET_NAMESPACE");
  const dusk = loadDuskConfig({ ...process.env, DUSK_ENABLED: "true" });
  const connection = new Connection(dusk.rpcUrl, "confirmed");
  const reader = PmAmmClient.fromProvider(
    new AnchorProvider(connection, { publicKey: Keypair.generate().publicKey } as never, {}),
    OM_PROGRAM,
    USDC,
  );
  const kv = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:6390", {
    maxRetriesPerRequest: 2,
  });
  try {
    const r = await runLaunch(
      {
        connection,
        kv: kv as never,
        dusk,
        cfg: loadLaunchConfig(),
        operator: loadKeypair(process.env.DUSK_OPERATOR_KEYPAIR_FILE!),
        treasury: loadKeypair(process.env.DUSK_TREASURY_KEYPAIR_FILE!),
        omProgramId: OM_PROGRAM,
        usdcMint: USDC,
        readMarket: async (m) =>
          marketView(
            m,
            (await reader.fetchMarket(new PublicKey(m)))!,
            Math.floor(Date.now() / 1000),
          ) as unknown as OmMarketRow,
        log: (msg, extra) => console.log(msg, JSON.stringify(extra ?? {})),
      },
      om,
      side,
      "local",
    );
    console.log(
      `\n${r.status.toUpperCase()}${r.error ? `: ${r.error}` : ""}${r.duskMarket ? ` — Dusk market ${r.duskMarket}` : ""}`,
    );
    if (r.status !== "done") process.exitCode = 1;
  } finally {
    kv.disconnect();
  }
}

main().catch((e) => {
  console.error("✗", e instanceof Error ? e.message : e);
  process.exit(1);
});
