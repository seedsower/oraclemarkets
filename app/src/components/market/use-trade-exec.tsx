"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { toast } from "sonner";
import { ShareOnX } from "@/components/share-on-x";
import { preferDirectRpc } from "@/lib/cached-list";
import { solscanTxUrl } from "@/lib/constants";
import { friendlyTxError, isUserRejection, errorMessage } from "@/lib/errors";
import { cents, shares, usd } from "@/lib/format";
import { useClient } from "@/lib/pm-amm-client";
import { buyPath, marketPath, tradeShareText } from "@/lib/share";
import { useTrade, type Mode, type Side } from "./trade-context";

export interface TradeOrder {
  mode: Mode;
  side: Side;
  amountRaw: number;
  minOutput: number;
  /** Expected output (raw), for the toast. */
  outputRaw: number;
}

/** Success toast: what was traded, Solscan, and a prefilled "Share your trade" post (side + price only). */
function tradeToast(
  m: { price: number; name: string; marketId: number },
  o: TradeOrder,
  sig: string,
) {
  const sideName = o.side === "yes" ? "Yes" : "No";
  const what =
    o.mode === "buy"
      ? `${shares(o.outputRaw / 1e6)} ${sideName} shares for ${usd(o.amountRaw / 1e6)}`
      : `${shares(o.amountRaw / 1e6)} ${sideName} shares for ${usd(o.outputRaw / 1e6)}`;
  const sidePrice = o.side === "yes" ? m.price : 1 - m.price;
  toast.success(`${o.mode === "buy" ? "Bought" : "Sold"} ${sideName} at ${cents(sidePrice)}`, {
    description: (
      <span className="flex flex-col gap-[4px]">
        <span>{what}</span>
        <ShareOnX
          text={tradeShareText({
            mode: o.mode,
            side: o.side,
            price: m.price,
            question: m.name,
          })}
          path={o.mode === "buy" ? buyPath(m.marketId, o.side) : marketPath(m.marketId)}
          label="Share your trade"
          className="text-[12px]"
        />
      </span>
    ),
    duration: 12_000,
    action: {
      label: "Solscan ↗",
      onClick: () => window.open(solscanTxUrl(sig), "_blank", "noopener"),
    },
  });
}

/** Sends a swap, then refreshes the page's data and shows a toast with Solscan + share. */
export function useTradeExec() {
  const { detail } = useTrade();
  const m = detail.market;
  const client = useClient(m?.collateralMint);
  const { publicKey } = useWallet();
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);

  const run = async (o: TradeOrder): Promise<boolean> => {
    if (!client || !publicKey) return false;
    setPending(true);
    try {
      // Loaded on first trade: keeps spl-token instruction code out of the initial bundle.
      const { buildSwapIxs } = await import("@/lib/swap-tx");
      const ixs = await buildSwapIxs(
        client,
        publicKey,
        m,
        o.mode,
        o.side,
        o.amountRaw,
        o.minOutput,
      );
      const sig = await client.sendIxs(ixs);
      preferDirectRpc();
      await Promise.all(
        [
          ["market-detail"],
          ["markets"],
          ["user-tokens"],
          ["portfolio"],
          ["position-value"],
          ["market-activity"],
        ].map((k) => qc.invalidateQueries({ queryKey: k })),
      );
      tradeToast(m, o, sig);
      return true;
    } catch (e) {
      if (isUserRejection(errorMessage(e))) toast.info("Transaction cancelled");
      else toast.error("Trade didn't go through", { description: friendlyTxError(e) });
      return false;
    } finally {
      setPending(false);
    }
  };
  return { run, pending };
}
