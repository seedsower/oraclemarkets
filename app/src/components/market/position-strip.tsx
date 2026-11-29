"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { quoteReserves, SWAP_FEE_BPS } from "@pm-amm/sdk";
import { quoteSwap } from "@pm-amm/sdk/math";
import { usePositionValue } from "@/hooks/use-position-value";
import { cents, shares as fmtShares, usd } from "@/lib/format";
import { avgEntry, useOwnTrades } from "./activity-data";
import { marketPhase, useTrade, type Side } from "./trade-context";
import { useMyTokens } from "./use-my-tokens";

const U = 1e6;

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-[88px]">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className={`font-mono tabular-nums text-[15px] ${tone ?? "text-text-hi"}`}>{value}</dd>
    </div>
  );
}

function SideRow({
  side,
  raw,
  value,
  estimated,
}: {
  side: Side;
  raw: number;
  value: number | null;
  estimated: boolean;
}) {
  const { detail, openTrade } = useTrade();
  const own = useOwnTrades(detail.market.publicKey);
  const phase = marketPhase(detail.market);
  const avg = avgEntry(own, side);
  const n = raw / U;
  const cost = avg !== null ? avg * n : null;
  const pnl = value !== null && cost !== null ? value - cost : null;
  const won = phase === "resolved" && (detail.market.winningSide === 1) === (side === "yes");
  return (
    <div className="flex flex-wrap items-end gap-x-[20px] gap-y-[10px] py-[12px] border-t border-line first:border-t-0">
      <span
        className={`self-center inline-flex items-center h-[26px] px-[10px] rounded-md text-[12px] font-medium ${side === "yes" ? "bg-yes-soft text-yes" : "bg-no-soft text-no"}`}
      >
        {side === "yes" ? "Yes" : "No"}
      </span>
      <dl className="flex flex-wrap gap-x-[20px] gap-y-[8px] flex-1">
        <Stat label="Shares" value={fmtShares(n)} />
        <Stat label="Avg price" value={avg !== null ? cents(avg) : "—"} />
        {phase !== "resolved" && (
          <Stat
            label="Value now"
            value={value !== null ? `${estimated ? "≈" : ""}${usd(value)}` : "—"}
          />
        )}
        <Stat
          label={phase === "resolved" ? "Payout" : "Pays if right"}
          value={usd(phase === "resolved" && !won ? 0 : n)}
          tone={won || phase !== "resolved" ? "text-yes" : "text-muted"}
        />
        {pnl !== null && phase !== "resolved" && (
          <Stat
            label="P&L"
            value={`${pnl >= 0 ? "+" : ""}${usd(pnl)}`}
            tone={pnl >= 0 ? "text-yes" : "text-no"}
          />
        )}
      </dl>
      {phase === "active" && (
        <button
          type="button"
          onClick={() => openTrade(side, "sell", String(n))}
          className="min-h-[44px] px-[16px] rounded-lg border border-line-2 text-[14px] text-text hover:border-muted"
        >
          Sell
        </button>
      )}
      {phase === "resolved" && won && (
        <button
          type="button"
          onClick={() => openTrade(side)}
          className="min-h-[44px] px-[16px] rounded-lg bg-accent text-bg text-[14px] font-medium"
        >
          Claim
        </button>
      )}
    </div>
  );
}

/** "Your position": shown only when the connected wallet holds YES or NO. */
export function PositionStrip() {
  const { publicKey } = useWallet();
  const { detail } = useTrade();
  const { data: tokens } = useMyTokens();
  const { data: v } = usePositionValue(detail.market.publicKey, tokens ?? null);
  const m = detail.market;
  /** Exact sell simulation when it has answered; the SDK's pm-AMM math (≈) until then. */
  const valueOf = (side: Side, raw: number): [number | null, boolean] => {
    if (v && !v.error) return [(side === "yes" ? v.yesValueUsdc : v.noValueUsdc) / U, false];
    if (m.lEff <= 0 || raw <= 0) return [null, false];
    return [quoteSwap(quoteReserves(m), "sell", side, raw, SWAP_FEE_BPS).output / U, true];
  };
  if (!publicKey || !tokens || (tokens.yes <= 0 && tokens.no <= 0)) return null;
  return (
    <section aria-labelledby="pos-h" className="rounded-xl border border-line p-[16px]">
      <h2 id="pos-h" className="text-[16px] text-text-hi font-medium mb-[4px]">
        Your position
      </h2>
      {tokens.yes > 0 && (
        <SideRow
          side="yes"
          raw={tokens.yes}
          value={valueOf("yes", tokens.yes)[0]}
          estimated={valueOf("yes", tokens.yes)[1]}
        />
      )}
      {tokens.no > 0 && (
        <SideRow
          side="no"
          raw={tokens.no}
          value={valueOf("no", tokens.no)[0]}
          estimated={valueOf("no", tokens.no)[1]}
        />
      )}
    </section>
  );
}
