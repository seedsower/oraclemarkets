import { PublicKey } from "@solana/web3.js";

// Program ID: the same across clusters (declare_id! is compiled into the .so).
// Override via NEXT_PUBLIC_PROGRAM_ID when running against another deploy.
export const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_PROGRAM_ID || "97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX",
);

// Canonical mainnet USDC (Circle, 6 decimals). Set NEXT_PUBLIC_USDC_MINT to this
// on mainnet. The default below is the devnet MOCK USDC (also 6 decimals, so no
// decimal handling changes between clusters).
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** Test USDC for new markets and the faucet (devnet: our own mint, see DEVNET.md). */
export const USDC_MINT = new PublicKey(
  process.env.NEXT_PUBLIC_USDC_MINT || "FjaWCSevab6w7KqZqg8fd7NVc9zED5BusXvCp7x3xv1Q",
);

/**
 * The upstream devnet mock USDC. Markets created before 2026-12-09 trade in it
 * and the Dusk leverage pools still use it; X wallets keep their balance of it
 * next to the new one. We can't mint it.
 */
export const LEGACY_USDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";

/** Collateral of the Dusk leverage pools (still the legacy mint). */
export const DUSK_USDC_MINT = new PublicKey(
  process.env.NEXT_PUBLIC_DUSK_USDC_MINT || LEGACY_USDC_MINT,
);

const USD_MINTS = new Set([USDC_MINT.toBase58(), LEGACY_USDC_MINT, MAINNET_USDC_MINT]);

/** True for any USDC the site lists markets in (current test USDC, legacy, or real USDC). */
export const isUsdcMint = (mint: string) => USD_MINTS.has(mint);

export const METAPLEX_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

export type Cluster = "mainnet-beta" | "devnet" | "localnet";

export const CLUSTER = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER as Cluster) || "devnet";

/** True on mainnet-beta — gates the faucet and other devnet-only affordances. */
export const IS_MAINNET = CLUSTER === "mainnet-beta";

export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ||
  (IS_MAINNET
    ? "https://api.mainnet-beta.solana.com"
    : CLUSTER === "devnet"
      ? "https://api.devnet.solana.com"
      : "http://localhost:8899");

// solscan treats mainnet as the default (no cluster query string); devnet and
// localnet require the explicit `?cluster=` param.
function clusterQuery(): string {
  return IS_MAINNET ? "" : `?cluster=${CLUSTER}`;
}

export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}${clusterQuery()}`;
}

export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}${clusterQuery()}`;
}
