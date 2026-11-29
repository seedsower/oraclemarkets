import { ComputeBudgetProgram, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountInstruction,
  createCloseAccountInstruction,
  getAccount,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import { PROTOCOL_DAO, type PmAmmClient, type SwapDirection } from "@pm-amm/sdk";

export interface SwapMarket {
  publicKey: string;
  collateralMint: string;
  authority: string;
}

export const swapDirection = (mode: "buy" | "sell", side: "yes" | "no"): SwapDirection =>
  mode === "buy"
    ? side === "yes"
      ? "usdcToYes"
      : "usdcToNo"
    : side === "yes"
      ? "yesToUsdc"
      : "noToUsdc";

async function missing(client: PmAmmClient, ata: PublicKey): Promise<boolean> {
  try {
    await getAccount(client.connection, ata);
    return false;
  } catch {
    return true;
  }
}

/**
 * Instructions for one swap: create the trader's YES/NO/collateral accounts
 * and the fee-recipient accounts (DAO; creator unless the trader is the
 * creator) when missing, the swap, then close an outcome account that was
 * created only for this transaction and stays empty (recovers its rent).
 */
export async function buildSwapIxs(
  client: PmAmmClient,
  owner: PublicKey,
  market: SwapMarket,
  mode: "buy" | "sell",
  side: "yes" | "no",
  amountIn: number,
  minOutput: number,
): Promise<TransactionInstruction[]> {
  const marketPda = new PublicKey(market.publicKey);
  const collat = new PublicKey(market.collateralMint);
  const yesMint = client.yesMint(marketPda);
  const noMint = client.noMint(marketPda);
  const userCollat = await getAssociatedTokenAddress(collat, owner);
  const userYes = await getAssociatedTokenAddress(yesMint, owner);
  const userNo = await getAssociatedTokenAddress(noMint, owner);

  const pre: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
  ];
  const created: PublicKey[] = [];
  for (const [ata, mint] of [
    [userYes, yesMint],
    [userNo, noMint],
    [userCollat, collat],
  ] as [PublicKey, PublicKey][]) {
    if (await missing(client, ata)) {
      pre.push(createAssociatedTokenAccountInstruction(owner, ata, owner, mint));
      created.push(ata);
    }
  }
  const creator = new PublicKey(market.authority);
  const daoAta = await getAssociatedTokenAddress(collat, PROTOCOL_DAO, true);
  if (await missing(client, daoAta))
    pre.push(createAssociatedTokenAccountInstruction(owner, daoAta, PROTOCOL_DAO, collat));
  if (!creator.equals(owner)) {
    const creatorAta = await getAssociatedTokenAddress(collat, creator, true);
    if (await missing(client, creatorAta))
      pre.push(createAssociatedTokenAccountInstruction(owner, creatorAta, creator, collat));
  }

  const swap = await client.ix.swap({
    signer: owner,
    market: marketPda,
    direction: swapDirection(mode, side),
    amountIn,
    minOutput,
    creatorAuthority: creator,
    collateralMint: collat,
  });
  const empty = side === "yes" ? userNo : userYes;
  const post = created.some((a) => a.equals(empty))
    ? [createCloseAccountInstruction(empty, owner, owner)]
    : [];
  return [...pre, swap, ...post];
}
