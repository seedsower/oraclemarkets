"use client";

import { useState } from "react";
import { errorMessage } from "@/lib/errors";
import { useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { Figure } from "@/components/ui/figure";
import { Button } from "@/components/ui/button";
import { useMarkets, type MarketData } from "@/hooks/use-markets";
import type { LpPositionData } from "@/hooks/use-lp-position";
import { usePortfolio } from "@/hooks/use-portfolio";
import { useClient } from "@/lib/pm-amm-client";
import { formatUsdc, formatAmount, lpPositionPnl } from "@pm-amm/sdk/math";
import { deriveYesMint, deriveNoMint } from "@pm-amm/sdk";
import { useTokenInfo } from "@/hooks/use-token-info";
import { LEGACY_USDC_MINT, PROGRAM_ID, USDC_MINT, solscanTxUrl } from "@/lib/constants";
import { toast } from "sonner";
import Link from "next/link";

/** YES/NO balances for one market, from the portfolio's single balance map. */
function sides(market: MarketData, balances: Map<string, number>) {
  const pda = new PublicKey(market.publicKey);
  return {
    yes: balances.get(deriveYesMint(PROGRAM_ID, pda).toBase58()) ?? 0,
    no: balances.get(deriveNoMint(PROGRAM_ID, pda).toBase58()) ?? 0,
  };
}

function TradePosition({
  market,
  tokens,
}: {
  market: MarketData;
  tokens: { yes: number; no: number };
}) {
  const tok = useTokenInfo(market.collateralMint);
  const decimals = tok.data?.decimals ?? 6;
  const symbol = tok.data?.symbol ?? "USDC";

  const yesAmt = tokens.yes;
  const noAmt = tokens.no;
  if (yesAmt === 0 && noAmt === 0) return null;

  const estValue = market.resolved
    ? market.winningSide === 1
      ? yesAmt
      : market.winningSide === 2
        ? noAmt
        : 0
    : yesAmt * market.price + noAmt * (1 - market.price);

  return (
    <Link
      href={`/market/${market.marketId}`}
      className="block border-b border-line py-[10px] hover:bg-surface transition-all duration-[120ms] -mx-[4px] px-[4px]"
    >
      <div className="flex justify-between items-baseline mb-[4px]">
        <span className="font-sans text-[12px] text-text-hi truncate mr-[8px]">{market.name}</span>
        <span className="text-[11px] tnum text-text-dim shrink-0">
          ~{formatAmount(estValue, decimals, { symbol })}
        </span>
      </div>
      <div className="flex gap-[12px] text-[10px]">
        {yesAmt > 0 && <span className="text-yes tnum">{formatAmount(yesAmt, decimals)} YES</span>}
        {noAmt > 0 && <span className="text-no tnum">{formatAmount(noAmt, decimals)} NO</span>}
      </div>
    </Link>
  );
}

function LpPositionRow(p: {
  market: MarketData;
  lp: LpPositionData | undefined;
  lpTokens: { yes: number; no: number };
}) {
  const { market, lp, lpTokens } = p;
  const tok = useTokenInfo(market.collateralMint);
  const decimals = tok.data?.decimals ?? 6;
  const symbol = tok.data?.symbol ?? "USDC";
  if (!lp || lp.shares <= 0) return null;

  const pos = lpPositionPnl(
    lp.shares,
    market.totalLpShares,
    lp.collateralDeposited,
    market.price,
    market.lEff,
    market.cumYesPerShare,
    market.cumNoPerShare,
    lp.yesCheckpoint,
    lp.noCheckpoint,
    lpTokens.yes,
    lpTokens.no,
    market.reserveYes,
    market.reserveNo,
  );

  return (
    <Link
      href={`/market/${market.marketId}/lp`}
      className="block border-b border-line py-[10px] hover:bg-surface transition-all duration-[120ms] -mx-[4px] px-[4px]"
    >
      <div className="flex justify-between items-baseline mb-[4px]">
        <span className="font-sans text-[12px] text-text-hi truncate mr-[8px]">{market.name}</span>
        <span className={`text-[11px] tnum shrink-0 ${pos.pnl >= 0 ? "text-yes" : "text-no"}`}>
          {pos.pnl >= 0 ? "+" : ""}
          {formatAmount(Math.abs(pos.pnl), decimals, { symbol })}
        </span>
      </div>
      <div className="flex gap-[12px] text-[10px] text-muted">
        <span>Pool {pos.poolSharePct.toFixed(1)}%</span>
        <span>{formatAmount(lp.collateralDeposited, decimals, { symbol })} deposited</span>
      </div>
    </Link>
  );
}

function ResolvableMarket({ market }: { market: MarketData }) {
  const client = useClient();
  const { publicKey } = useWallet();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);

  const now = Math.floor(Date.now() / 1000);
  const isExpired = now >= market.endTs;
  const isAuthority = publicKey?.toBase58() === market.authority;

  if (market.resolved || !isExpired || !isAuthority) return null;

  const handleResolve = async (side: "yes" | "no") => {
    if (!client || !publicKey) return;
    setLoading(true);
    try {
      const tx = await client.send.resolveMarket(new PublicKey(market.publicKey), side);
      toast.success(`Resolved: ${side.toUpperCase()} wins`, {
        action: { label: "Solscan ↗", onClick: () => window.open(solscanTxUrl(tx), "_blank") },
      });
      queryClient.invalidateQueries({ queryKey: ["markets"] });
    } catch (err: unknown) {
      const msg = errorMessage(err);
      if (msg.includes("WalletSign") || msg.includes("User rejected")) {
        toast.info("Transaction cancelled");
      } else {
        toast.error("Resolve failed", { description: msg.slice(0, 120) });
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="border-b border-line py-[10px]">
      <div className="font-sans text-[12px] text-text-hi truncate mb-[6px]">{market.name}</div>
      <div className="flex gap-[6px]">
        <Button
          variant="yes"
          className="flex-1 text-[10px] py-[4px]"
          onClick={() => handleResolve("yes")}
          disabled={loading}
        >
          YES
        </Button>
        <Button
          variant="no"
          className="flex-1 text-[10px] py-[4px]"
          onClick={() => handleResolve("no")}
          disabled={loading}
        >
          NO
        </Button>
      </div>
    </div>
  );
}

const Heading = ({
  children,
  tone = "text-muted",
}: {
  children: React.ReactNode;
  tone?: string;
}) => (
  <div className={`text-[10px] ${tone} uppercase tracking-[0.08em] mt-[16px] mb-[6px]`}>
    {children}
  </div>
);

function Holdings({ markets }: { markets: MarketData[] | undefined }) {
  const { data, isError, isPending } = usePortfolio(markets);
  if (!data) {
    const msg = isPending ? "Loading…" : isError ? "Couldn't reach Solana. Retrying…" : "";
    return <p className="text-[11px] text-muted py-[8px]">{msg}</p>;
  }
  const list = markets ?? [];
  const bets = list
    .map((m) => ({ m, t: sides(m, data.balances) }))
    .filter(({ t }) => t.yes > 0 || t.no > 0);
  const lps = list.filter((m) => (data.lp.get(m.publicKey)?.shares ?? 0) > 0);
  return (
    <>
      <Figure
        label="USDC"
        value={formatUsdc(data.balances.get(USDC_MINT.toBase58()) ?? 0)}
        size="data"
        color="default"
      />
      {(data.balances.get(LEGACY_USDC_MINT) ?? 0) > 0 && (
        <p className="mt-[4px] text-[10px] text-muted tnum">
          + {formatUsdc(data.balances.get(LEGACY_USDC_MINT)!)} old test USDC (older markets)
        </p>
      )}
      <Heading>BETS</Heading>
      {bets.length ? (
        bets.map(({ m, t }) => <TradePosition key={m.publicKey} market={m} tokens={t} />)
      ) : (
        <p className="text-[11px] text-muted py-[8px]">No bets yet.</p>
      )}
      <Heading>LP POSITIONS</Heading>
      {lps.length ? (
        lps.map((m) => (
          <LpPositionRow
            key={m.publicKey}
            market={m}
            lp={data.lp.get(m.publicKey)}
            lpTokens={sides(m, data.balances)}
          />
        ))
      ) : (
        <p className="text-[11px] text-muted py-[8px]">No LP positions.</p>
      )}
    </>
  );
}

export function PortfolioPanel() {
  const { publicKey } = useWallet();
  const { data: markets } = useMarkets();

  if (!publicKey) {
    return (
      <aside className="border-l border-line p-[20px] hidden xl:flex items-center justify-center">
        <span className="text-muted font-mono text-[11px] tracking-[0.03em]">CONNECT WALLET</span>
      </aside>
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const resolvable =
    markets?.filter((m) => !m.resolved && now >= m.endTs && m.authority === publicKey.toBase58()) ??
    [];

  return (
    <aside className="border-l border-line p-[16px] font-mono text-[12px] hidden xl:block overflow-y-auto">
      <div className="text-[10px] text-muted uppercase tracking-[0.08em] pb-[8px] border-b border-line mb-[10px]">
        PORTFOLIO
      </div>
      {resolvable.length > 0 && (
        <>
          <Heading tone="text-no">NEEDS RESOLUTION ({resolvable.length})</Heading>
          {resolvable.map((m) => (
            <ResolvableMarket key={m.publicKey} market={m} />
          ))}
        </>
      )}
      <Holdings markets={markets} />
    </aside>
  );
}
