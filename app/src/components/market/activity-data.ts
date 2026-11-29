"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import type { TradeRow } from "@/lib/server/market-detail";

export type ActivityRow = TradeRow & { handle: string | null };

export interface Holder {
  wallet: string;
  shares: number;
  handle: string | null;
}

/** Newest 50 trades from the keeper's index (≤ one keeper tick behind). */
export function useActivity(account: string) {
  return useQuery<ActivityRow[]>({
    queryKey: ["market-activity", account],
    queryFn: async () => {
      const res = await fetch(`/api/market/${account}/activity`);
      return res.ok ? (((await res.json()) as { trades?: ActivityRow[] }).trades ?? []) : [];
    },
    refetchInterval: 15_000,
    staleTime: 10_000,
  });
}

/** The connected wallet's trades in this market (chart markers, average price). */
export function useOwnTrades(account: string): ActivityRow[] {
  const { publicKey } = useWallet();
  const { data } = useActivity(account);
  const me = publicKey?.toBase58();
  return useMemo(() => (me ? (data ?? []).filter((t) => t.wallet === me) : []), [data, me]);
}

export function useHolders(account: string, enabled: boolean) {
  return useQuery<{ yes: Holder[]; no: Holder[] }>({
    queryKey: ["market-holders", account],
    queryFn: async () => {
      const res = await fetch(`/api/market/${account}/holders`);
      if (!res.ok) throw new Error("holders unavailable");
      return (await res.json()) as { yes: Holder[]; no: Holder[] };
    },
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}

/**
 * Average entry price for one side from the wallet's indexed buys (raw USDC ÷
 * raw shares), or null when the index has none (e.g. tokens received another way).
 */
export function avgEntry(trades: ActivityRow[], side: "yes" | "no"): number | null {
  const buys = trades.filter((t) => t.side === side && t.kind === "buy");
  const sh = buys.reduce((a, t) => a + t.shares, 0);
  return sh > 0 ? buys.reduce((a, t) => a + t.usdc, 0) / sh : null;
}
