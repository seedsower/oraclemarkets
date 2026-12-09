import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createDuskClient,
  loadDuskConfig,
  validateLink,
  type ActionCtx,
  type DuskConfig,
  type DuskLink,
  type DuskWallet,
} from "@oracle-markets/dusk-client";
import { PROGRAM_ID, XWALLET_USDC_MINT } from "@/lib/constants";
import { redis } from "@/lib/redis";
import { SERVER_RPC_URL } from "@/lib/server/chain";

/**
 * Server-side Dusk access for the web app. Transactions are BUILT here (where
 * the SDK can be loaded with the right program ID) and SIGNED in the browser;
 * the wind-down guard and leverage cap are enforced here, not in the client.
 */
export function duskConfig(): DuskConfig | null {
  try {
    const cfg = loadDuskConfig({
      ...process.env,
      RPC_URL: process.env.DUSK_RPC_URL || SERVER_RPC_URL,
    });
    return cfg.enabled ? cfg : null;
  } catch {
    return null;
  }
}

export const maxLeverage = () =>
  Math.min(Math.max(Number(process.env.DUSK_MAX_LEVERAGE) || 2, 1.1), 5);

/** Signs nothing: the server only builds and simulates. */
const readOnlyWallet: DuskWallet = {
  publicKey: PublicKey.default,
  signTransaction: () => Promise.reject(new Error("read-only")),
  signAllTransactions: () => Promise.reject(new Error("read-only")),
};

let client: ReturnType<typeof createDuskClient> | null = null;
let connection: Connection | null = null;

export async function duskContext(link: DuskLink): Promise<ActionCtx> {
  const cfg = duskConfig();
  if (!cfg) throw new Error("Dusk is not enabled");
  connection ??= new Connection(cfg.rpcUrl, "confirmed");
  client ??= createDuskClient(cfg, connection, readOnlyWallet);
  const { sdk, dusk } = await client;
  return {
    sdk,
    dusk,
    connection,
    link,
    omProgramId: PROGRAM_ID,
    usdcMint: XWALLET_USDC_MINT,
    maxLeverage: maxLeverage(),
  };
}

export async function readDuskLink(om: string, side: "yes" | "no"): Promise<DuskLink | null> {
  if (!redis) return null;
  const raw = await redis.get(`dusk:link:${om}:${side}`);
  if (!raw) return null;
  try {
    return validateLink(JSON.parse(raw) as DuskLink);
  } catch {
    return null;
  }
}

/** Unsigned legacy transaction for the user's wallet (fee payer = the user). */
export async function unsignedTx(
  ctx: ActionCtx,
  owner: PublicKey,
  ixs: TransactionInstruction[],
): Promise<string> {
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }),
    ...ixs,
  );
  tx.feePayer = owner;
  tx.recentBlockhash = (await ctx.connection.getLatestBlockhash("confirmed")).blockhash;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
}

export function parseOwner(v: unknown): PublicKey | null {
  try {
    return typeof v === "string" ? new PublicKey(v) : null;
  } catch {
    return null;
  }
}

/** Human amount (6 dp) → raw, or null when not a positive finite number. */
export function toRaw(v: unknown): bigint | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 1e6)) : null;
}
