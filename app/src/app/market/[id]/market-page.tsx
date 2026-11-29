"use client";

import { StatusBar } from "@/components/layout/status-bar";
import { TradePanel } from "@/components/trade-panel";
import { RecentTrades } from "@/components/recent-trades";
import { PositionCard } from "@/components/position-card";
import { MarketProjections } from "@/components/market-projections";
import { PriceChart } from "@/components/price-chart";
import { ResolverInfo } from "@/components/resolver-info";
import { Figure } from "@/components/ui/figure";
import { ProbabilityBar } from "@/components/ui/probability-bar";
import { MetaRow } from "@/components/ui/meta-row";
import { Badge } from "@/components/ui/badge";
import { useMarkets } from "@/hooks/use-markets";
import { useRefetchWhenMissing } from "@/lib/cached-list";
import { useUserTokens } from "@/hooks/use-user-tokens";
import { useTokenInfo } from "@/hooks/use-token-info";
import { formatAmount, poolValue } from "@pm-amm/sdk/math";
import { Countdown } from "@/components/ui/countdown";
import { deriveYesMint, deriveNoMint } from "@pm-amm/sdk";
import { PROGRAM_ID, solscanAccountUrl } from "@/lib/constants";
import { PublicKey } from "@solana/web3.js";
import { toast } from "sonner";
import Link from "next/link";
import { ShareOnX } from "@/components/share-on-x";
import { marketPath, marketSummary, parseBuyIntent, type BuySide } from "@/lib/share";
import { OpenInWallet } from "@/components/open-in-wallet";
import { CategoryEditor } from "@/components/category-editor";
import { MarketArt } from "@/components/market-art";
import { CuratedSource } from "@/components/curated-source";
import { LeverageBadge } from "@/components/leverage-badge";
import { LeverageWinddownBanner } from "@/components/leverage-winddown-banner";
import { LeveragePanel } from "@/components/dusk/leverage-panel";
import { needsWalletApp } from "@/lib/wallet-links";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";

/**
 * One-tap buy links (`?buy=yes&amount=5`, used by the X bot and shares):
 * pre-fill the trade panel, scroll to it, and prompt for a wallet if none is
 * connected. Nothing is submitted — the user reviews and signs.
 */
function useBuyIntent(ready: boolean) {
  const [intent, setIntent] = useState<{ side: BuySide; amount: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { connected } = useWallet();
  const { setVisible } = useWalletModal();

  useEffect(() => {
    setIntent(parseBuyIntent(window.location.search));
  }, []);

  useEffect(() => {
    if (!intent || !ready) return;
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    // Phones without an in-browser wallet get the "Open in Phantom" card instead.
    if (!connected && !needsWalletApp()) setVisible(true);
    // Only on arrival: don't reopen the modal if the user dismisses it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent, ready]);

  return { intent, panelRef };
}

export function MarketPage({ id }: { id: string }) {
  const { data: markets, isLoading, refetch } = useMarkets();
  const market = markets?.find((m) => m.marketId === Number(id));
  useRefetchWhenMissing(!!markets && !market, refetch);

  const tok = useTokenInfo(market?.collateralMint);
  const decimals = tok.data?.decimals ?? 6;
  const symbol = tok.data?.symbol ?? "USDC";

  const marketPda = market ? new PublicKey(market.publicKey) : undefined;
  const yesMint = marketPda ? deriveYesMint(PROGRAM_ID, marketPda).toBase58() : undefined;
  const noMint = marketPda ? deriveNoMint(PROGRAM_ID, marketPda).toBase58() : undefined;

  const { data: tokens } = useUserTokens(yesMint, noMint, market?.collateralMint);
  const name = market?.name ?? `Market #${id}`;
  const { intent, panelRef } = useBuyIntent(!!market);

  return (
    <>
      <StatusBar />
      <main className="flex-1 max-w-5xl mx-auto w-full px-[48px] py-[32px]">
        <Link
          href="/markets"
          className="text-[12px] text-muted hover:text-text-hi transition-all duration-[120ms] mb-[16px] block font-mono tracking-[0.03em]"
        >
          ← BACK
        </Link>

        {isLoading && <p className="text-muted font-mono text-[12px]">Loading...</p>}
        {!isLoading && !market && (
          <p className="text-no font-mono text-[12px]">Market #{id} not found.</p>
        )}

        {market &&
          (() => {
            const now = Math.floor(Date.now() / 1000);
            const isExpired = now >= market.endTs;
            const isResolved = market.resolved;
            const isAwaitingResolution = isExpired && !isResolved;

            const headerBadge = isResolved ? (
              <Badge variant={market.winningSide === 1 ? "yes" : "no"}>
                {market.winningSide === 1 ? "YES" : "NO"} WON
              </Badge>
            ) : isAwaitingResolution ? (
              <Badge variant="no">Awaiting Resolution</Badge>
            ) : (
              <Badge variant="yes" dot>
                Active
              </Badge>
            );

            return (
              <div className="space-y-[24px]">
                <MarketArt
                  account={market.publicKey}
                  className="w-full h-[140px] md:h-[180px] rounded-xl border border-line"
                />
                {/* Header */}
                <div className="flex items-center gap-[12px] flex-wrap">
                  <h2 className="text-title">{name}</h2>
                  {headerBadge}
                  <LeverageBadge account={market.publicKey} />
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(window.location.href);
                      toast.success("Link copied");
                    }}
                    className="text-[11px] text-muted hover:text-text-hi transition-all duration-[120ms] font-mono cursor-pointer"
                  >
                    Copy link
                  </button>
                  <a
                    href={solscanAccountUrl(market.publicKey)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-muted hover:text-text-hi transition-all duration-[120ms] font-mono"
                  >
                    Solscan ↗
                  </a>
                  <CategoryEditor account={market.publicKey} authority={market.authority} />
                  <ShareOnX
                    text={`${market.name} — ${marketSummary(market)}`}
                    path={marketPath(market.marketId)}
                  />
                </div>
                <CuratedSource account={market.publicKey} name={name} />
                <LeverageWinddownBanner account={market.publicKey} />
                <LeveragePanel account={market.publicKey} />

                {isResolved ? (
                  /* ====== RESOLVED ====== */
                  <div className="space-y-[24px]">
                    <div
                      className={`border p-[24px] text-center space-y-[8px] ${
                        market.winningSide === 1 ? "border-yes/30 bg-yes/5" : "border-no/30 bg-no/5"
                      }`}
                    >
                      <p className="text-[11px] font-mono text-muted uppercase tracking-[0.08em]">
                        Resolved
                      </p>
                      <p
                        className={`text-[32px] font-mono font-bold tracking-tight ${
                          market.winningSide === 1 ? "text-yes" : "text-no"
                        }`}
                      >
                        {market.winningSide === 1 ? "YES" : "NO"}
                      </p>
                      <p className="text-[12px] text-muted font-mono">
                        {new Date(market.endTs * 1000).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </p>
                    </div>

                    <PriceChart marketId={market.publicKey} currentPrice={market.price} />
                    <ResolverInfo market={market} />
                    <PositionCard market={market} tokens={tokens ?? null} />

                    <Link
                      href={`/market/${id}/lp`}
                      className="block border border-line p-[16px] text-center text-[12px] text-muted hover:text-text-hi hover:border-line-2 transition-all duration-[120ms] font-mono"
                    >
                      Manage Liquidity Position ↗
                    </Link>
                  </div>
                ) : isAwaitingResolution ? (
                  /* ====== EXPIRED — AWAITING RESOLUTION ====== */
                  <div className="space-y-[24px]">
                    <div className="border border-line-2 p-[24px] text-center space-y-[8px]">
                      <p className="text-[11px] font-mono text-muted uppercase tracking-[0.08em]">
                        Market Expired
                      </p>
                      <p className="text-[24px] font-mono font-bold tracking-tight text-muted">
                        Awaiting Resolution
                      </p>
                      <p className="text-[12px] text-muted font-mono">
                        Expired{" "}
                        {new Date(market.endTs * 1000).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                      <p className="text-[11px] text-muted/60 font-mono mt-[4px]">
                        Trading is closed. The market authority will resolve the outcome.
                      </p>
                    </div>

                    {/* Last known prices */}
                    <div>
                      <p className="text-caption mb-[8px]">LAST PRICE</p>
                      <div className="flex gap-[48px] mb-[12px]">
                        <Figure
                          label="YES"
                          value={market.price.toFixed(4)}
                          size="price"
                          color="yes"
                        />
                        <Figure
                          label="NO"
                          value={(1 - market.price).toFixed(4)}
                          size="price"
                          color="no"
                        />
                      </div>
                      <ProbabilityBar yesPercent={market.price * 100} />
                    </div>

                    <PriceChart marketId={market.publicKey} currentPrice={market.price} />
                    <ResolverInfo market={market} />
                    <PositionCard market={market} tokens={tokens ?? null} />

                    <Link
                      href={`/market/${id}/lp`}
                      className="block border border-line p-[16px] text-center text-[12px] text-muted hover:text-text-hi hover:border-line-2 transition-all duration-[120ms] font-mono"
                    >
                      Manage Liquidity Position ↗
                    </Link>
                  </div>
                ) : (
                  /* ====== ACTIVE ====== */
                  <div className="space-y-[24px]">
                    <div>
                      <div className="flex gap-[48px] mb-[12px]">
                        <Figure
                          label="YES"
                          value={market.price.toFixed(4)}
                          size="price"
                          color="yes"
                        />
                        <Figure
                          label="NO"
                          value={(1 - market.price).toFixed(4)}
                          size="price"
                          color="no"
                        />
                      </div>
                      <ProbabilityBar yesPercent={market.price * 100} />
                    </div>

                    <PriceChart marketId={market.publicKey} currentPrice={market.price} />

                    <div className="max-w-md">
                      <MetaRow
                        label="Pool Value"
                        value={formatAmount(poolValue(market.price, market.lEff), decimals, {
                          symbol,
                        })}
                      />
                      <MetaRow label="Expires" value={<Countdown endTs={market.endTs} />} last />
                    </div>

                    <MarketProjections market={market} />
                    <ResolverInfo market={market} />
                    <PositionCard market={market} tokens={tokens ?? null} />

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-[16px]">
                      <div ref={panelRef} className="space-y-[12px]">
                        <OpenInWallet />
                        <TradePanel
                          market={market}
                          tokens={tokens ?? null}
                          presetSide={intent?.side}
                          presetAmount={intent ? String(intent.amount) : undefined}
                        />
                      </div>
                      <div className="space-y-[16px]">
                        <Link
                          href={`/market/${id}/lp`}
                          className="flex items-center justify-center border border-line p-[16px] text-[12px] text-muted hover:text-text-hi hover:border-line-2 transition-all duration-[120ms] font-mono"
                        >
                          Provide Liquidity ↗
                        </Link>
                        <RecentTrades marketPda={market.publicKey} />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
      </main>
    </>
  );
}
