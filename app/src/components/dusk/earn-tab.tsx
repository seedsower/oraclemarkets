"use client";

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { useConnection } from "@solana/wallet-adapter-react";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { MetaRow, MetaRowGroup } from "@/components/ui/meta-row";
import { pct, usd, useDuskSend, type DuskSide } from "@/lib/dusk-ui";
import { useDuskQuote } from "./use-quote";

/** The wallet's srLP share balance (raw), refreshed on `tick`. */
function useShares(owner: string | null, srlpMint: string, tick: number) {
  const { connection } = useConnection();
  const [shares, setShares] = useState<string>("0");
  useEffect(() => {
    if (!owner) return;
    const a = getAssociatedTokenAddressSync(
      new PublicKey(srlpMint),
      new PublicKey(owner),
      false,
      TOKEN_2022_PROGRAM_ID,
    );
    connection
      .getTokenAccountBalance(a)
      .then((b) => setShares(b.value.amount))
      .catch(() => setShares("0"));
  }, [owner, srlpMint, tick, connection]);
  return shares;
}

/** Provide two-sided liquidity (srLP) and earn fees + interest; LPs absorb bad debt. */
export function EarnTab({
  om,
  s,
  guard,
}: {
  om: string;
  s: DuskSide;
  guard: (fn: () => void) => void;
}) {
  const [usdc, setUsdc] = useState("10");
  const [tick, setTick] = useState(0);
  const { run, busy, owner } = useDuskSend();
  const shares = useShares(owner, s.srlpMint, tick);
  const open = s.status === "active";
  const name = s.side.toUpperCase();
  const body =
    owner && open && Number(usdc) > 0
      ? { om, side: s.side, kind: "add_liquidity", owner, usdc: Number(usdc) }
      : null;
  const { quote: q, error } = useDuskQuote<{
    outcomeNeeded: number;
    usdcNeeded: number;
    srlp: string;
  }>(body);
  const done = () => setTick((t) => t + 1);
  return (
    <div className="space-y-[12px]">
      <AmountInput
        label="USDC side"
        unit="USDC"
        value={usdc}
        onChange={(e) => setUsdc(e.target.value)}
        disabled={!open}
        inputMode="decimal"
      />
      {error && <p className="text-[12px] text-no">{error}</p>}
      <MetaRowGroup>
        {q && (
          <MetaRow
            label="You deposit"
            value={`${usd(q.usdcNeeded)} USDC + ${usd(q.outcomeNeeded, 3)} ${name}`}
          />
        )}
        <MetaRow
          label="Interest APR (estimate)"
          value={s.info ? `${pct(s.info.lpInterestAprEstimate, 2)} + swap fees` : "—"}
        />
        <MetaRow label="USDC utilization" value={s.info ? pct(s.info.utilizationUsdc, 0) : "—"} />
        <MetaRow label="Your srLP shares" value={shares} last />
      </MetaRowGroup>
      <p className="text-[11px] text-muted">
        Liquidity providers earn swap fees and borrowers&apos; interest, and absorb bad debt when
        liquidations fall short. When the outcome jumps at resolution, liquidity still in the pool
        loses most of its value: withdraw before the wind-down date.
      </p>
      <div className="flex gap-[8px] flex-wrap">
        <Button
          variant="primary"
          disabled={!open || !q || busy}
          onClick={() =>
            guard(
              async () =>
                (await run("Liquidity added", {
                  om,
                  side: s.side,
                  action: "add_liquidity",
                  usdc: Number(usdc),
                })) && done(),
            )
          }
        >
          {open ? "Add liquidity" : "Closing only"}
        </Button>
        <Button
          variant="secondary"
          disabled={shares === "0" || busy}
          onClick={async () =>
            (await run("Liquidity removed", {
              om,
              side: s.side,
              action: "remove_liquidity",
              srlp: shares,
            })) && done()
          }
        >
          Remove all
        </Button>
      </div>
    </div>
  );
}
