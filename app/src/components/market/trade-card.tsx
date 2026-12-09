"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { quoteReserves, SWAP_FEE_BPS } from "@pm-amm/sdk";
import { quoteSwap } from "@pm-amm/sdk/math";
import { OpenInWallet } from "@/components/open-in-wallet";
import { useSwapQuote } from "@/hooks/use-swap-quote";
import { IS_MAINNET, LEGACY_USDC_MINT } from "@/lib/constants";
import { useFaucet } from "@/lib/faucet";
import { shares as fmtShares, usd } from "@/lib/format";
import { AmountField, ModeTabs, OutcomePicker, SlippageMenu, SummaryBlock } from "./trade-parts";
import { impactLevel, summarize } from "./trade-math";
import { useTrade } from "./trade-context";
import { useMyTokens } from "./use-my-tokens";
import { useTradeExec } from "./use-trade-exec";

const U = 1e6;

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** Exact on-chain simulation with a wallet; the same pm-AMM math as an estimate without one. */
function useQuote(amountRaw: number) {
  const { detail, mode, side } = useTrade();
  const m = detail.market;
  const { publicKey } = useWallet();
  const debounced = useDebounced(amountRaw, 300);
  const sim = useSwapQuote(m.publicKey, side, mode, debounced, quoteReserves(m), m.collateralMint);
  const estimate = useMemo(
    () =>
      debounced > 0 && m.lEff > 0
        ? quoteSwap(quoteReserves(m), mode, side, debounced, SWAP_FEE_BPS).output
        : 0,
    [debounced, m, mode, side],
  );
  if (!publicKey)
    return { output: estimate, estimated: true, loading: false, stale: debounced !== amountRaw };
  return {
    output: sim.data?.output ?? 0,
    estimated: !!sim.data?.estimated,
    loading: sim.isFetching || debounced !== amountRaw,
    stale: debounced !== amountRaw,
  };
}

/** "Buy Yes · $10.00" / "Sell 12.5 Yes". */
function actionLabel(mode: "buy" | "sell", side: "yes" | "no", amountRaw: number): string {
  const sideName = side === "yes" ? "Yes" : "No";
  return mode === "buy"
    ? `Buy ${sideName} · ${usd(amountRaw / U)}`
    : `Sell ${fmtShares(amountRaw / U)} ${sideName}`;
}

/** Primary button label + whether it acts, from the trade state. */
function buttonState(s: {
  connected: boolean;
  amountRaw: number;
  over: boolean;
  loading: boolean;
  output: number;
  confirm: boolean;
  confirming: boolean;
  pending: boolean;
  label: string;
}): { text: string; enabled: boolean } {
  if (!s.connected) return { text: "Connect wallet", enabled: true };
  if (s.pending) return { text: "Confirming…", enabled: false };
  if (s.amountRaw <= 0) return { text: "Enter amount", enabled: false };
  if (s.over) return { text: "Insufficient balance", enabled: false };
  if (s.loading) return { text: "Getting quote…", enabled: false };
  if (s.output <= 0) return { text: "Can't quote this amount", enabled: false };
  if (s.confirm && !s.confirming) return { text: `Review high price impact`, enabled: true };
  return { text: s.confirming ? `Confirm · ${s.label}` : s.label, enabled: true };
}

function Funding({ collateralMint }: { collateralMint: string }) {
  const { publicKey } = useWallet();
  const faucet = useFaucet();
  if (collateralMint === LEGACY_USDC_MINT) {
    // The faucet now gives out our own test USDC, which this older market can't use.
    return (
      <p className="text-[12px] text-muted">
        This market trades in the old test USDC, which the faucet no longer hands out. Newer markets
        use the free test USDC.
      </p>
    );
  }
  return (
    <p className="flex flex-wrap gap-x-[12px] gap-y-[4px] text-[12px] text-muted">
      {!IS_MAINNET && publicKey && (
        <button
          type="button"
          disabled={faucet.busy}
          onClick={() => faucet.request(publicKey.toBase58())}
          className="underline underline-offset-2 hover:text-text-hi disabled:opacity-50"
        >
          {faucet.busy ? "Sending test USDC…" : "Get free test USDC"}
        </button>
      )}
      <Link href="/wallet" className="underline underline-offset-2 hover:text-text-hi">
        Trading from X? Fund your X wallet
      </Link>
    </p>
  );
}

/** Amount (re-applied from presets), slippage and the high-impact confirm step. */
function useInputs(preset: { amount: string; nonce: number }, mode: string, side: string) {
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState(100);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setAmount(preset.amount), [preset]);
  useEffect(() => setConfirming(false), [amount, mode, side]);
  return { amount, setAmount, slippage, setSlippage, confirming, setConfirming };
}

/** Trade card state: amount, slippage, confirm step, quote, summary and the primary action. */
function useTradeForm() {
  const { detail, mode, side, setMode, setSide, preset } = useTrade();
  const m = detail.market;
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { data: tokens } = useMyTokens();
  const { run, pending } = useTradeExec();
  const st = useInputs(preset, mode, side);
  const { amount, setAmount, slippage, confirming, setConfirming } = st;
  const amountRaw = Math.floor((parseFloat(amount) || 0) * U);
  const held = side === "yes" ? (tokens?.yes ?? 0) : (tokens?.no ?? 0);
  const max = (mode === "buy" ? (tokens?.usdc ?? 0) : held) / U;
  const over = !!tokens && amountRaw > (mode === "buy" ? tokens.usdc : held);
  const q = useQuote(amountRaw);
  const s = q.stale
    ? null
    : summarize({
        mode,
        side,
        price: m.price,
        amountRaw,
        outputRaw: q.output,
        feeBps: SWAP_FEE_BPS,
      });
  const label = actionLabel(mode, side, amountRaw);
  const confirm = !!s && impactLevel(s.impact) === "confirm";
  const btn = buttonState({
    connected: !!publicKey,
    amountRaw,
    over,
    loading: q.loading,
    output: q.output,
    confirm,
    confirming,
    pending,
    label,
  });
  const act = async () => {
    if (!publicKey) return setVisible(true);
    if (confirm && !confirming) return setConfirming(true);
    const ok = await run({
      mode,
      side,
      amountRaw,
      outputRaw: q.output,
      minOutput: Math.floor(q.output * (1 - slippage / 10_000)),
    });
    if (ok) setAmount("");
  };
  return {
    m,
    mode,
    side,
    setMode,
    setSide,
    st,
    tokens,
    held,
    max,
    over,
    q,
    s,
    btn,
    act,
    pending,
    publicKey,
  };
}

type Form = ReturnType<typeof useTradeForm>;

function PrimaryButton({ f }: { f: Form }) {
  const tone = !f.publicKey
    ? "bg-accent text-bg"
    : f.side === "yes"
      ? "bg-yes text-bg hover:brightness-110"
      : "bg-no text-bg hover:brightness-110";
  return (
    <>
      <button
        type="button"
        onClick={f.act}
        disabled={!f.btn.enabled}
        className={`w-full min-h-[52px] rounded-lg text-[16px] font-medium inline-flex items-center justify-center gap-[8px] transition-[filter] disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${tone}`}
      >
        {f.pending && <Loader2 size={18} className="animate-spin" aria-hidden />}
        {f.btn.text}
      </button>
      {f.st.confirming && f.s && (
        <p role="alert" className="text-[13px] text-no">
          Price impact is {(f.s.impact * 100).toFixed(0)}%. Tap again to trade anyway.
        </p>
      )}
    </>
  );
}

/** Buy/Sell card for an open market. */
export function TradeCard() {
  const f = useTradeForm();
  const { mode, tokens } = f;
  const balanceLabel = !tokens
    ? ""
    : mode === "buy"
      ? `Balance ${usd(tokens.usdc / U)}`
      : `You have ${fmtShares(f.held / U)}`;
  return (
    <div className="space-y-[14px]">
      <div className="flex items-end justify-between gap-[8px]">
        <div className="flex-1">
          <ModeTabs
            mode={mode}
            onChange={(x) => {
              f.setMode(x);
              f.st.setAmount("");
            }}
          />
        </div>
        <SlippageMenu bps={f.st.slippage} onChange={f.st.setSlippage} />
      </div>
      <OutcomePicker side={f.side} price={f.m.price} onChange={f.setSide} />
      <AmountField
        mode={mode}
        value={f.st.amount}
        onChange={f.st.setAmount}
        max={f.max}
        balanceLabel={balanceLabel}
      />
      <SummaryBlock mode={mode} s={f.s} estimated={f.q.estimated} side={f.side} />
      <OpenInWallet />
      <PrimaryButton f={f} />
      {mode === "buy" && (f.over || (tokens && tokens.usdc === 0)) && (
        <Funding collateralMint={f.m.collateralMint} />
      )}
    </div>
  );
}
