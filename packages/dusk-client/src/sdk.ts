/**
 * The one way to load `@omnipair/dusk-sdk`. The SDK reads DUSK_PROGRAM_ID once,
 * when it loads, and its PDA helpers default to that ID (mainnet if unset).
 * So: set the env from the config, import lazily, then verify the SDK picked it
 * up — a mismatch means something imported the SDK earlier, and every derived
 * address would be wrong.
 */
import type {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import type { DuskConfig } from "./config";

export type DuskSdk = typeof import("@omnipair/dusk-sdk");

let loaded: { sdk: DuskSdk; programId: string } | null = null;

export async function loadDuskSdk(cfg: DuskConfig): Promise<DuskSdk> {
  if (loaded) {
    if (loaded.programId !== cfg.programId)
      throw new Error(`Dusk SDK already loaded for ${loaded.programId}, not ${cfg.programId}`);
    return loaded.sdk;
  }
  process.env.DUSK_PROGRAM_ID = cfg.programId;
  process.env.DUSK_DELEGATE_PROGRAM_ID = cfg.delegateProgramId;
  const sdk = (await import("@omnipair/dusk-sdk")) as DuskSdk;
  const active = sdk.DUSK_PROGRAM_ID.toBase58();
  if (active !== cfg.programId)
    throw new Error(
      `@omnipair/dusk-sdk loaded with ${active} before DUSK_PROGRAM_ID was set; ` +
        `set DUSK_PROGRAM_ID=${cfg.programId} in the service environment`,
    );
  loaded = { sdk, programId: cfg.programId };
  return sdk;
}

/** Minimal Anchor wallet: a keypair, or a read-only placeholder that refuses to sign. */
export interface DuskWallet {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
}

export async function keypairWallet(kp: Keypair): Promise<DuskWallet> {
  const { Wallet } = await import("@coral-xyz/anchor");
  return new Wallet(kp) as unknown as DuskWallet;
}

/** A Dusk facade (reads, previews, builders) bound to the configured program. */
export async function createDuskClient(
  cfg: DuskConfig,
  connection: Connection,
  wallet: DuskWallet,
) {
  const sdk = await loadDuskSdk(cfg);
  const { AnchorProvider } = await import("@coral-xyz/anchor");
  const { PublicKey: Pk } = await import("@solana/web3.js");
  const provider = new AnchorProvider(connection, wallet as never, { commitment: "confirmed" });
  const dusk = new sdk.Dusk({ programId: new Pk(cfg.programId), provider });
  return { sdk, dusk };
}
