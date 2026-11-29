"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { MarketDetail } from "@/lib/server/market-detail";
import { useMarketDetail } from "@/hooks/use-market-detail";
import { parseBuyIntent } from "@/lib/share";

export type Side = "yes" | "no";
export type Mode = "buy" | "sell";

interface TradeState {
  detail: MarketDetail;
  side: Side;
  mode: Mode;
  /** Preset amount (buy links, Sell shortcut); bumped `nonce` re-applies it. */
  preset: { amount: string; nonce: number };
  /** Mobile bottom sheet. */
  sheetOpen: boolean;
  setSide: (s: Side) => void;
  setMode: (m: Mode) => void;
  /** Select side/mode (and an amount), then show the trade card. */
  openTrade: (side: Side, mode?: Mode, amount?: string) => void;
  closeSheet: () => void;
}

const Ctx = createContext<TradeState | null>(null);

export function useTrade(): TradeState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTrade outside TradeProvider");
  return v;
}

const isDesktop = () =>
  typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;

/**
 * Market page state shared by the islands: the live market (React Query,
 * hydrated from the server render) and the trade card's side/mode, so the
 * headline, mobile bar and position strip can all open the trade card.
 */
export function TradeProvider({
  initial,
  children,
}: {
  initial: MarketDetail;
  children: ReactNode;
}) {
  const { data: detail } = useMarketDetail(initial);
  const [side, setSide] = useState<Side>("yes");
  const [mode, setMode] = useState<Mode>("buy");
  const [preset, setPreset] = useState({ amount: "", nonce: 0 });
  const [sheetOpen, setSheetOpen] = useState(false);

  const openTrade = useCallback((s: Side, m: Mode = "buy", amount?: string) => {
    setSide(s);
    setMode(m);
    if (amount !== undefined) setPreset((p) => ({ amount, nonce: p.nonce + 1 }));
    if (isDesktop()) {
      document
        .getElementById("trade-card")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      document.getElementById("trade-amount")?.focus({ preventScroll: true });
    } else {
      setSheetOpen(true);
    }
  }, []);

  // One-tap buy links (?buy=yes&amount=5): pre-fill, never submit.
  useEffect(() => {
    const intent = parseBuyIntent(window.location.search);
    if (intent) openTrade(intent.side, "buy", String(intent.amount));
  }, [openTrade]);

  const value = useMemo<TradeState>(
    () => ({
      detail: detail ?? initial,
      side,
      mode,
      preset,
      sheetOpen,
      setSide,
      setMode,
      openTrade,
      closeSheet: () => setSheetOpen(false),
    }),
    [detail, initial, side, mode, preset, sheetOpen, openTrade],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Market phase from the live view and the viewer's clock. */
export function marketPhase(m: {
  resolved: boolean;
  endTs: number;
}): "active" | "closed" | "resolved" {
  if (m.resolved) return "resolved";
  return Date.now() / 1000 >= m.endTs ? "closed" : "active";
}
