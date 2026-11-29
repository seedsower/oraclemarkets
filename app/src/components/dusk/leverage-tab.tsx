"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { MetaRow, MetaRowGroup } from "@/components/ui/meta-row";
import { day, pct, usd, useDuskSend, type DuskSide } from "@/lib/dusk-ui";
import { useDuskQuote } from "./use-quote";

interface Quote {
  positionId: string;
  margin: number;
  debt: number;
  collateral: number;
  entryPrice: number;
  liquidationPrice: number;
  initialMarginBps: number;
  maintenanceMarginBps: number;
  swapFeeBps: number;
  borrowAprUsdc: number;
}

/** Long the outcome token with USDC margin, up to the server's max leverage. */
export function LeverageTab({
  om,
  s,
  maxLeverage,
  guard,
  onDone,
}: {
  om: string;
  s: DuskSide;
  maxLeverage: number;
  guard: (fn: () => void) => void;
  onDone: () => void;
}) {
  const [margin, setMargin] = useState("5");
  const [lev, setLev] = useState(Math.min(2, maxLeverage));
  const { run, busy, owner } = useDuskSend();
  const open = s.status === "active";
  const body =
    owner && open && Number(margin) > 0
      ? { om, side: s.side, kind: "leverage", owner, margin: Number(margin), leverage: lev }
      : null;
  const { quote: q, error, loading } = useDuskQuote<Quote>(body);
  const name = s.side.toUpperCase();
  return (
    <div className="space-y-[12px]">
      <AmountInput
        label="Margin"
        unit="USDC"
        value={margin}
        onChange={(e) => setMargin(e.target.value)}
        disabled={!open}
        inputMode="decimal"
      />
      <label className="block text-[12px] text-muted font-mono">
        Leverage {lev.toFixed(1)}× (max {maxLeverage}×)
        <input
          type="range"
          min={1.1}
          max={maxLeverage}
          step={0.1}
          value={lev}
          disabled={!open}
          onChange={(e) => setLev(Number(e.target.value))}
          className="w-full mt-[6px]"
        />
      </label>
      {!owner && (
        <p className="text-[12px] text-muted">
          Connect a wallet to see a quote (it&apos;s simulated with your balances).
        </p>
      )}
      {loading && <p className="text-[12px] text-muted font-mono">Quoting…</p>}
      {error && <p className="text-[12px] text-no">{error}</p>}
      {q && (
        <MetaRowGroup>
          <MetaRow label={`${name} bought`} value={`${usd(q.collateral, 3)} ${name}`} />
          <MetaRow label="Entry price" value={`${usd(q.entryPrice, 4)} USDC`} />
          <MetaRow label="Borrowed" value={`${usd(q.debt)} USDC at ${pct(q.borrowAprUsdc)} APR`} />
          <MetaRow
            label="Liquidation price (≈, smoothed)"
            value={`${usd(q.liquidationPrice, 4)} USDC`}
          />
          <MetaRow label="Fees" value={`${(q.swapFeeBps / 100).toFixed(2)}% swap + interest`} />
          <MetaRow label="Must be closed before" value={day(s.winddown?.forceClose)} last />
        </MetaRowGroup>
      )}
      <Button
        variant="primary"
        disabled={!open || !q || busy}
        onClick={() =>
          guard(
            async () =>
              (await run(`Opened ${lev.toFixed(1)}× ${name}`, {
                om,
                side: s.side,
                action: "open_leverage",
                margin: Number(margin),
                leverage: lev,
                positionId: q?.positionId,
              })) && onDone(),
          )
        }
      >
        {open ? `Open ${lev.toFixed(1)}× long ${name}` : "Closing only"}
      </Button>
    </div>
  );
}
