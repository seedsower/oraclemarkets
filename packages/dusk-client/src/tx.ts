/** Transaction + token-account helpers (legacy and v0 sends, lookup-table timing, ATAs). */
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

/** A key from env: base64 of a 64-byte secret, or base64 of a solana-keygen JSON array. */
export function parseKeypair(b64: string): Keypair {
  const raw = Buffer.from(b64.trim(), "base64");
  const text = raw.toString("utf8").trim();
  return Keypair.fromSecretKey(
    text.startsWith("[") ? Uint8Array.from(JSON.parse(text) as number[]) : raw,
  );
}

/**
 * Simulate `instructions` (no signature check) and return how much each token
 * account's balance would change. Classic SPL and Token-2022 store the amount
 * at the same offset (64). Missing accounts count as 0.
 */
export async function simulateTokenDeltas(
  connection: Connection,
  payer: PublicKey,
  instructions: TransactionInstruction[],
  accounts: PublicKey[],
): Promise<bigint[]> {
  // Builders like pm-AMM's buildSwapIxs already set a compute budget; a second one is rejected.
  const hasBudget = instructions.some((ix) => ix.programId.equals(ComputeBudgetProgram.programId));
  const tx = new Transaction().add(
    ...(hasBudget ? [] : [ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 })]),
    ...instructions,
  );
  tx.feePayer = payer;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  const [before, sim] = await Promise.all([
    Promise.all(accounts.map((a) => balance(connection, a))),
    connection.simulateTransaction(tx, undefined, accounts),
  ]);
  if (sim.value.err) throw new Error(`simulation failed: ${JSON.stringify(sim.value.err)}`);
  return accounts.map((_, i) => {
    const acct = sim.value.accounts?.[i];
    const after = acct ? Buffer.from(acct.data[0], "base64").readBigUInt64LE(64) : 0n;
    return after - before[i]!;
  });
}
