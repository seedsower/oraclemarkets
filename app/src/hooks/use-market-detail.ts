"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { marketView } from "@pm-amm/sdk";
import { getClient } from "@/lib/pm-amm-client";
import { inDirectWindow, preferDirectRpc } from "@/lib/cached-list";
import type { MarketDetail } from "@/lib/server/market-detail";

export const detailKey = (id: number) => ["market-detail", id] as const;

/**
 * One market, hydrated from the server render and refreshed every 10 s from
 * GET /api/market/<id>. Right after the user's own transaction (the query is
 * invalidated) the market account is read straight from the RPC for a minute,
 * because the keeper cache lags fresh writes.
 */
export function useMarketDetail(initial: MarketDetail) {
  const { connection } = useConnection();
  const qc = useQueryClient();
  const id = initial.market.marketId;
  return useQuery<MarketDetail>({
    queryKey: detailKey(id),
    initialData: initial,
    queryFn: async () => {
      if (qc.getQueryState(detailKey(id))?.isInvalidated) preferDirectRpc();
      const res = await fetch(`/api/market/${id}`);
      const detail = res.ok ? ((await res.json()) as MarketDetail) : initial;
      if (!inDirectWindow()) return detail;
      try {
        const pk = new PublicKey(initial.market.publicKey);
        const acc = await getClient(connection).fetchMarket(pk);
        if (acc) {
          const market = marketView(pk.toBase58(), acc, Math.floor(Date.now() / 1000));
          return { ...detail, market };
        }
      } catch {
        // keep the cached view
      }
      return detail;
    },
    refetchInterval: 10_000,
    staleTime: 5_000,
  });
}
