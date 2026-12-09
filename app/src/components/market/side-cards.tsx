"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { solscanTxUrl } from "@/lib/constants";
import { errorMessage, friendlyTxError, isUserRejection } from "@/lib/errors";
import { cents, shares, usd } from "@/lib/format";
import { useClient } from "@/lib/pm-amm-client";
import { LocalTime } from "./local-time";
import { TradeCard } from "./trade-card";
import { marketPhase, useTrade } from "./trade-context";
import { useMyTokens } from "./use-my-tokens";

const U = 1e6;
const card = "rounded-xl border border-line bg-surface/60 p-[16px] space-y-[14px]";

/** claim_winnings for this market (pays $1 per winning share; clears losing shares). */
function useClaim(win: number) {
  const { detail } = useTrade();
  const m = detail.market;
  const client = useClient(m?.collateralMint);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    if (!client) return;
    setBusy(true);
    try {
      const sig = await client.send.claimWinnings(new PublicKey(m.publicKey));
      await qc.invalidateQueries({ queryKey: ["user-tokens"] });
      await qc.invalidateQueries({ queryKey: ["portfolio"] });
      toast.success(win > 0 ? `Claimed ${usd(win / U)}` : "Cleared your losing shares", {
        action: {
          label: "Solscan ↗",
          onClick: () => window.open(solscanTxUrl(sig), "_blank", "noopener"),
        },
      });
    } catch (e) {
      if (isUserRejection(errorMessage(e))) toast.info("Transaction cancelled");
      else toast.error("Claim didn't go through", { description: friendlyTxError(e) });
    } finally {
      setBusy(false);
    }
  };
  return { claim, busy };
}

function ClaimCard() {
  const { detail } = useTrade();
  const m = detail.market;
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { data: t } = useMyTokens();
  const yesWon = m.winningSide === 1;
  const win = t ? (yesWon ? t.yes : t.no) : 0;
  const lose = t ? (yesWon ? t.no : t.yes) : 0;
  const { claim, busy } = useClaim(win);
  const btn =
    "w-full min-h-[52px] rounded-lg text-[16px] font-medium inline-flex items-center justify-center gap-[8px] disabled:opacity-45";
  return (
    <div className={card}>
      <h2 className="text-[16px] text-text-hi font-medium">Claim</h2>
      {!publicKey ? (
        <button
          type="button"
          onClick={() => setVisible(true)}
          className={`${btn} bg-accent text-bg`}
        >
          Connect wallet to check
        </button>
      ) : win + lose === 0 ? (
        <p className="text-[14px] text-text-dim">
          Nothing to claim in this wallet. Already claimed, or it held no shares.
        </p>
      ) : (
        <>
          <p className="text-[14px] text-text-dim">
            {win > 0 ? (
              <>
                You hold <strong className="text-text-hi">{shares(win / U)}</strong> winning shares,
                worth <strong className="text-yes">{usd(win / U)}</strong>.
              </>
            ) : (
              "Your shares lost. Claiming clears them from your wallet."
            )}
          </p>
          <button
            type="button"
            onClick={claim}
            disabled={busy}
            className={`${btn} ${win > 0 ? "bg-yes text-bg" : "border border-line-2 text-text"}`}
          >
            {busy && <Loader2 size={18} className="animate-spin" aria-hidden />}
            {win > 0 ? `Claim ${usd(win / U)}` : "Clear losing shares"}
          </button>
        </>
      )}
    </div>
  );
}

function ClosedCard() {
  const { detail } = useTrade();
  const m = detail.market;
  return (
    <div className={card}>
      <h2 className="text-[16px] text-text-hi font-medium">Trading closed</h2>
      <p className="text-[14px] text-text-dim">
        Trading stopped <LocalTime ts={m.endTs} />. Last price: Yes {cents(m.price)} · No{" "}
        {cents(1 - m.price)}.
      </p>
      <p className="text-[13px] text-muted">
        The resolver will settle the outcome. Winning shares then pay $1.00 each here.
      </p>
      <Link
        href="/markets"
        className="inline-flex min-h-[44px] items-center text-[14px] text-accent hover:text-text-hi"
      >
        Browse open markets →
      </Link>
    </div>
  );
}

/** Right column: trade (open), closed notice (awaiting resolution) or claim (resolved). */
export function SideCard() {
  const { detail } = useTrade();
  const phase = marketPhase(detail.market);
  if (phase === "resolved") return <ClaimCard />;
  if (phase === "closed") return <ClosedCard />;
  return (
    <div id="trade-card" className={card}>
      <TradeCard />
    </div>
  );
}
