/**
 * Dry-run the Phase 3 arbitrage for one Dusk market (previews only, no trades).
 *
 *   pnpm --filter @oracle-markets/dusk-client exec tsx scripts/dusk-arb-check.ts <omMarket> <yes|no> <duskMarket>
 */
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient, marketView } from "@pm-amm/sdk";
import { loadDuskConfig } from "../src/config";
import { loadArbConfig } from "../src/arb";
import { arbLink } from "../src/arb-run";
import type { OmMarketRow } from "../src/eligibility";
import type { DuskLink } from "../src/links";
import { loadKeypair } from "./smoke-lib";

const OM_PROGRAM = new PublicKey("97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

async function main() {
  const [om, side, duskMarket] = process.argv.slice(2) as [string, "yes" | "no", string];
  const dusk = loadDuskConfig({ ...process.env, DUSK_ENABLED: "true" });
  const connection = new Connection(dusk.rpcUrl, "confirmed");
  const reader = PmAmmClient.fromProvider(
    new AnchorProvider(connection, { publicKey: Keypair.generate().publicKey } as never, {}),
    OM_PROGRAM,
    USDC,
  );
  const mem = new Map<string, string>();
  const kv = { get: async (k: string) => mem.get(k) ?? null } as never;
  const link = {
    omMarket: om,
    side,
    duskMarket,
    params: { swapFeeBps: 30 },
  } as unknown as DuskLink;
  const msg = await arbLink(
    {
      connection,
      kv,
      dusk,
      cfg: loadArbConfig(),
      treasury: loadKeypair(
        process.env.DUSK_TREASURY_KEYPAIR_FILE ?? "~/.config/solana/oracle-curator-devnet.json",
      ),
      omProgramId: OM_PROGRAM,
      usdcMint: USDC,
      readMarket: async (m) =>
        marketView(
          m,
          (await reader.fetchMarket(new PublicKey(m)))!,
          Math.floor(Date.now() / 1000),
        ) as unknown as OmMarketRow,
    },
    link,
    { dryRun: true },
  );
  console.log(msg);
}

main().catch((e) => {
  console.error("✗", e instanceof Error ? e.message : e);
  process.exit(1);
});
