"use client";

import { useQuery } from "@tanstack/react-query";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, type Connection } from "@solana/web3.js";
import { AccountLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { deriveLpPosition, type LpPositionAccount } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import { getClient } from "@/lib/pm-amm-client";
import { PROGRAM_ID } from "@/lib/constants";
import type { MarketData } from "@/hooks/use-markets";
import type { LpPositionData } from "@/hooks/use-lp-position";

export interface Portfolio {
  /** Raw token amount per mint (base58) for every SPL token the wallet holds. */
  balances: Map<string, number>;
  /** LP position per market publicKey (only markets where the wallet has one). */
  lp: Map<string, LpPositionData>;
}

/** All of the wallet's classic SPL token balances in one RPC call. */
async function fetchBalances(connection: Connection, owner: PublicKey) {
  const res = await connection.getTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID });
  const balances = new Map<string, number>();
  for (const { account } of res.value) {
    const acc = AccountLayout.decode(account.data);
    const mint = acc.mint.toBase58();
    balances.set(mint, (balances.get(mint) ?? 0) + Number(acc.amount));
  }
  return balances;
}

/** Every market's LP position PDA for this wallet, read with getMultipleAccountsInfo (≤100 per call). */
async function fetchLpPositions(connection: Connection, owner: PublicKey, markets: MarketData[]) {
  const coder = getClient(connection).program.coder.accounts;
  const pdas = markets.map((m) => deriveLpPosition(PROGRAM_ID, new PublicKey(m.publicKey), owner));
  const infos = [];
  for (let i = 0; i < pdas.length; i += 100) {
    infos.push(...(await connection.getMultipleAccountsInfo(pdas.slice(i, i + 100))));
  }
  const lp = new Map<string, LpPositionData>();
  infos.forEach((info, i) => {
    if (!info) return;
    const a = coder.decode<LpPositionAccount>("lpPosition", info.data);
    lp.set(markets[i].publicKey, {
      shares: i80f48ToNumber(a.shares),
      sharesRaw: a.shares.toString(),
      collateralDeposited: Number(BigInt(a.collateralDeposited.toString())),
      yesCheckpoint: i80f48ToNumber(a.yesPerShareCheckpoint),
      noCheckpoint: i80f48ToNumber(a.noPerShareCheckpoint),
      pda: pdas[i].toBase58(),
    });
  });
  return lp;
}

/**
 * The wallet's balances and LP positions across all markets, in two RPC calls.
 * An RPC error throws (it is never read as "zero"), so react-query keeps showing
 * the last good snapshot instead of making positions blink out.
 */
export function usePortfolio(markets: MarketData[] | undefined) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const keys = (markets ?? []).map((m) => m.publicKey).join(",");

  return useQuery<Portfolio>({
    queryKey: ["portfolio", publicKey?.toBase58(), keys],
    queryFn: async () => {
      const [balances, lp] = await Promise.all([
        fetchBalances(connection, publicKey!),
        fetchLpPositions(connection, publicKey!, markets ?? []),
      ]);
      return { balances, lp };
    },
    enabled: !!publicKey && !!markets,
    placeholderData: (prev) => prev,
    refetchInterval: 15_000,
  });
}
