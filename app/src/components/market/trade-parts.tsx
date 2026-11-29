"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Settings2 } from "lucide-react";
import { SWAP_FEE_BPS } from "@pm-amm/sdk";
import { cents, shares as fmtShares, usd } from "@/lib/format";
import { impactLevel, type Summary } from "./trade-math";
import type { Mode, Side } from "./trade-context";

export function ModeTabs({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div role="tablist" aria-label="Buy or sell" className="flex gap-[16px] border-b border-line">
      {(["buy", "sell"] as const).map((m) => (
        <button
          key={m}
          role="tab"
          type="button"
          aria-selected={mode === m}
          onClick={() => onChange(m)}
          className={`min-h-[44px] -mb-px border-b-2 text-[15px] font-medium ${mode === m ? "border-text-hi text-text-hi" : "border-transparent text-muted hover:text-text-hi"}`}
        >
          {m === "buy" ? "Buy" : "Sell"}
        </button>
      ))}
    </div>
  );
}

/** YES/NO as a radiogroup with arrow-key support; prices rounded to the cent. */
export function OutcomePicker({
  side,
  price,
  onChange,
}: {
  side: Side;
  price: number;
  onChange: (s: Side) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const opts = [
    { key: "yes" as const, label: "Yes", p: price },
    { key: "no" as const, label: "No", p: 1 - price },
  ];
  const onKey = (e: KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = side === "yes" ? "no" : "yes";
    onChange(next);
    refs.current[next === "yes" ? 0 : 1]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label="Outcome"
      className="grid grid-cols-2 gap-[8px]"
      onKeyDown={onKey}
    >
      {opts.map((o, i) => {
        const on = side === o.key;
        const tone =
          o.key === "yes"
            ? on
              ? "bg-yes text-bg border-yes"
              : "bg-yes-soft text-yes border-transparent"
            : on
              ? "bg-no text-bg border-no"
              : "bg-no-soft text-no border-transparent";
        return (
          <button
            key={o.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.key)}
            className={`min-h-[52px] rounded-lg border-2 text-[16px] font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${tone}`}
          >
            {o.label} {cents(o.p)}
          </button>
        );
      })}
    </div>
  );
}

const BUY_CHIPS = [1, 5, 10, 25];

export function AmountField(p: {
  mode: Mode;
  value: string;
  onChange: (v: string) => void;
  max: number;
  balanceLabel: string;
}) {
  const add = (n: number) => onAdd(p, n);
  const chip =
    "min-h-[36px] px-[10px] rounded-md border border-line text-[13px] text-text-dim hover:text-text-hi hover:border-line-2 tabular-nums";
  return (
    <div className="space-y-[8px]">
      <div className="flex items-baseline justify-between text-[13px]">
        <label htmlFor="trade-amount" className="text-text-dim">
          {p.mode === "buy" ? "Amount" : "Shares to sell"}
        </label>
        <span className="text-muted tabular-nums">{p.balanceLabel}</span>
      </div>
      <div className="flex items-center rounded-lg border border-line-2 bg-bg focus-within:border-accent px-[12px]">
        {p.mode === "buy" && (
          <span className="text-[22px] text-muted" aria-hidden>
            $
          </span>
        )}
        <input
          id="trade-amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={p.value}
          onChange={(e) => p.onChange(e.target.value.replace(/[^0-9.]/g, ""))}
          className="w-full min-h-[52px] bg-transparent text-[22px] text-text-hi tabular-nums outline-none px-[4px]"
          aria-describedby="trade-summary"
        />
      </div>
      <div className="flex flex-wrap gap-[6px]">
        {p.mode === "buy"
          ? BUY_CHIPS.map((n) => (
              <button key={n} type="button" className={chip} onClick={() => add(n)}>
                +${n}
              </button>
            ))
          : [0.25, 0.5].map((f) => (
              <button
                key={f}
                type="button"
                className={chip}
                onClick={() => p.onChange(trim(p.max * f))}
              >
                {f * 100}%
              </button>
            ))}
        <button
          type="button"
          className={chip}
          onClick={() => p.onChange(trim(p.max))}
          disabled={p.max <= 0}
        >
          Max
        </button>
      </div>
    </div>
  );
}

const trim = (n: number) => String(Math.floor(n * 100) / 100);
function onAdd(p: { value: string; onChange: (v: string) => void }, n: number) {
  p.onChange(trim((parseFloat(p.value) || 0) + n));
}

function Line({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-[12px] text-[14px]">
      <dt className="text-muted">{label}</dt>
      <dd className={`tabular-nums ${tone ?? "text-text"}`}>{value}</dd>
    </div>
  );
}

export function SummaryBlock({
  mode,
  s,
  estimated,
  side,
}: {
  mode: Mode;
  s: Summary | null;
  estimated: boolean;
  side: Side;
}) {
  const lvl = s ? impactLevel(s.impact) : "none";
  return (
    <div id="trade-summary" aria-live="polite" className="min-h-[24px]">
      {s && (
        <dl className="space-y-[6px]">
          <Line label="Avg price" value={cents(s.avgPrice)} />
          <Line label="Shares" value={fmtShares(s.shares)} />
          {mode === "buy" ? (
            <>
              <Line label="To win" value={usd(s.toWin)} tone="text-yes text-[18px] font-medium" />
              <Line
                label="Potential return"
                value={`${s.returnPct >= 0 ? "+" : ""}${Math.round(s.returnPct * 100)}%`}
                tone="text-yes"
              />
            </>
          ) : (
            <Line
              label="You'll receive"
              value={usd(s.receive)}
              tone="text-text-hi text-[18px] font-medium"
            />
          )}
          <Line label={`Fee (${SWAP_FEE_BPS / 100}%)`} value={usd(s.fee)} tone="text-muted" />
          {lvl !== "none" && (
            <Line
              label="Price impact"
              value={`${(s.impact * 100).toFixed(1)}%`}
              tone={lvl === "show" ? "text-text" : "text-no"}
            />
          )}
          {estimated && (
            <p className="text-[12px] text-muted">Estimate. Connect a wallet for an exact quote.</p>
          )}
          {(lvl === "warn" || lvl === "confirm") && (
            <p
              role="alert"
              className="text-[13px] text-no rounded-md bg-no-soft px-[10px] py-[8px]"
            >
              ⚠ This {mode} moves the {side === "yes" ? "Yes" : "No"} price a lot. A smaller amount
              gets a better average price.
            </p>
          )}
        </dl>
      )}
    </div>
  );
}

const SLIPPAGES = [50, 100, 200, 500];

/** Slippage tolerance (bps) in a small popover; default 1%. */
export function SlippageMenu({ bps, onChange }: { bps: number; onChange: (b: number) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | globalThis.KeyboardEvent) => {
      if (
        e instanceof globalThis.KeyboardEvent
          ? e.key === "Escape"
          : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Slippage tolerance ${bps / 100}%`}
        onClick={() => setOpen(!open)}
        className="inline-flex items-center justify-center size-[40px] rounded-lg text-muted hover:text-text-hi hover:bg-surface-2"
      >
        <Settings2 size={18} aria-hidden />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Slippage tolerance"
          className="absolute right-0 top-[44px] z-20 w-[220px] rounded-xl border border-line bg-surface p-[12px] shadow-lg space-y-[8px]"
        >
          <p className="text-[13px] text-text-dim">Max price movement before your trade cancels</p>
          <div className="grid grid-cols-4 gap-[4px]">
            {SLIPPAGES.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={bps === b}
                onClick={() => onChange(b)}
                className={`min-h-[36px] rounded-md text-[13px] tabular-nums ${bps === b ? "bg-accent text-bg" : "bg-surface-2 text-text-dim hover:text-text-hi"}`}
              >
                {b / 100}%
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
