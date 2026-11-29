/** Helpers for the Phase 0 devnet scripts: keys, sending, token accounts, the step log. */
import { readFileSync } from "node:fs";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_SLOT_HASHES_PUBKEY,
  Transaction,
  VersionedTransaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export function loadKeypair(path: string): Keypair {
  const file = path.replace(/^~/, process.env.HOME ?? "");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8")) as number[]));
}

export interface Step {
  step: string;
  detail: string;
  signature?: string;
}

/** Records each step; `fail` stops the run (the caller exits non-zero). */
export class StepLog {
  readonly steps: Step[] = [];
  ok(step: string, detail: string, signature?: string) {
    this.steps.push({ step, detail, signature });
    console.log(`✓ ${step.padEnd(22)} ${detail}${signature ? `\n  ${signature}` : ""}`);
  }
}

/** Legacy transaction with a compute budget; throws on any on-chain error. */
export async function send(
  connection: Connection,
  payer: Keypair,
  instructions: TransactionInstruction[],
  signers: Keypair[] = [],
  units = 800_000,
): Promise<string> {
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ...instructions,
  );
  const bh = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = bh.blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer, ...signers);
  const signature = await connection.sendRawTransaction(tx.serialize(), {
    preflightCommitment: "confirmed",
  });
  const res = await connection.confirmTransaction({ ...bh, signature }, "confirmed");
  if (res.value.err) throw new Error(`${signature}: ${JSON.stringify(res.value.err)}`);
  return signature;
}

/** `bh` must be the blockhash the transaction was compiled with. */
export async function sendV0(
  connection: Connection,
  payer: Keypair,
  tx: VersionedTransaction,
  bh: { blockhash: string; lastValidBlockHeight: number },
) {
  tx.sign([payer]);
  const signature = await connection.sendRawTransaction(tx.serialize(), {
    preflightCommitment: "confirmed",
  });
  const res = await connection.confirmTransaction({ ...bh, signature }, "confirmed");
  if (res.value.err) throw new Error(`${signature}: ${JSON.stringify(res.value.err)}`);
  return signature;
}

/** A slot the SlotHashes sysvar already holds (lookup-table creation needs one). */
export async function rootedSlot(connection: Connection): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_SLOT_HASHES_PUBKEY, "finalized");
  if (!info || info.data.length < 48) throw new Error("no rooted slot in SlotHashes");
  return Number(info.data.readBigUInt64LE(8));
}

/** Wait until the chain is past `slot` (a lookup table is usable one slot after extension). */
export async function waitPastSlot(connection: Connection, slot: number, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while ((await connection.getSlot("confirmed")) <= slot) {
    if (Date.now() > deadline) throw new Error("slot did not advance");
    await new Promise((r) => setTimeout(r, 400));
  }
}

export const ata = (mint: PublicKey, owner: PublicKey, token2022 = false) =>
  getAssociatedTokenAddressSync(
    mint,
    owner,
    false,
    token2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID,
  );

export const ensureAta = (payer: PublicKey, mint: PublicKey, owner: PublicKey, token2022 = false) =>
  createAssociatedTokenAccountIdempotentInstruction(
    payer,
    ata(mint, owner, token2022),
    owner,
    mint,
    token2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID,
  );

/** Raw token balance (0 when the account doesn't exist). */
export async function balance(connection: Connection, account: PublicKey): Promise<bigint> {
  const b = await connection.getTokenAccountBalance(account, "confirmed").catch(() => null);
  return b ? BigInt(b.value.amount) : 0n;
}

/** 6-decimal raw amount → human string. */
export const human = (raw: bigint | number | string, decimals = 6) =>
  (Number(raw) / 10 ** decimals).toFixed(decimals > 3 ? 4 : decimals);
