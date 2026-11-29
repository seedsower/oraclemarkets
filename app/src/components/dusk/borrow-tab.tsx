"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { MetaRow, MetaRowGroup } from "@/components/ui/meta-row";
import { pct, usd, useDuskSend, type DuskSide } from "@/lib/dusk-ui";
import { useDuskQuote } from "./use-quote";

interface Quote {
  maxBorrow: number;
  liquidationCfBps: number;
  liquidationPriceAtMax: number;
  borrowAprUsdc: number;
}

/** Deposit the outcome token, borrow USDC against it. */
export function BorrowTab({
  om,
  s,
  guard,
  onDone,
}: {
  om: string;
  s: DuskSide;
  guard: (fn: () => void) => void;
  onDone: () => void;
}) {
  const [collateral, setCollateral] = useState("10");
  const [amount, setAmount] = useState("");
  const { run, busy, owner } = useDuskSend();
  const open = s.status === "active";
  const name = s.side.toUpperCase();
  const body =
    owner && open && Number(collateral) > 0
      ? { om, side: s.side, kind: "borrow", owner, collateral: Number(collateral) }
      : null;
  const { quote: q, error, loading } = useDuskQuote<Quote>(body);
  const borrow = Number(amount) || (q ? Math.floor(q.maxBorrow * 0.5 * 100) / 100 : 0);
  const used = q && q.maxBorrow > 0 ? borrow / q.maxBorrow : 0;
  const liq = q ? q.liquidationPriceAtMax * used : 0;
  return (
    <div className="space-y-[12px]">
      <AmountInput
        label="Collateral"
        unit={name}
        value={collateral}
        onChange={(e) => setCollateral(e.target.value)}
        disabled={!open}
        inputMode="decimal"
      />
      <AmountInput
        label={`Borrow${q ? ` (max ${usd(q.maxBorrow)})` : ""}`}
        unit="USDC"
        value={amount}
        placeholder={q ? usd(borrow) : ""}
        onChange={(e) => setAmount(e.target.value)}
        disabled={!open}
        inputMode="decimal"
      />
      {loading && <p className="text-[12px] text-muted font-mono">Quoting…</p>}
      {error && <p className="text-[12px] text-no">{error}</p>}
      {q && (
        <>
          <div
            className="h-[6px] rounded-full bg-surface overflow-hidden"
            aria-label="Share of borrow capacity used"
          >
            <div
              className={`h-full ${used > 0.8 ? "bg-no" : "bg-yes"}`}
              style={{ width: `${Math.min(100, used * 100)}%` }}
            />
          </div>
          <MetaRowGroup>
            <MetaRow label="Capacity used" value={pct(used, 0)} />
            <MetaRow label="Liquidation price (≈)" value={`${usd(liq, 4)} USDC per ${name}`} />
            <MetaRow
              label="Liquidation threshold"
              value={`${(q.liquidationCfBps / 100).toFixed(0)}% of collateral value`}
            />
            <MetaRow label="Interest" value={`${pct(q.borrowAprUsdc)} APR`} last />
          </MetaRowGroup>
        </>
      )}
      <Button
        variant="primary"
        disabled={!open || !q || busy || borrow <= 0 || borrow > (q?.maxBorrow ?? 0)}
        onClick={() =>
          guard(
            async () =>
              (await run(`Borrowed ${usd(borrow)} USDC`, {
                om,
                side: s.side,
                action: "borrow",
                collateral: Number(collateral),
                amount: borrow,
              })) && onDone(),
          )
        }
      >
        {open ? `Deposit ${collateral} ${name} & borrow ${usd(borrow)} USDC` : "Closing only"}
      </Button>
    </div>
  );
}
