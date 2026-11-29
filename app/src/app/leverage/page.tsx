"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { StatusBar } from "@/components/layout/status-bar";
import { Button } from "@/components/ui/button";
import { pct, usd, useDuskSend } from "@/lib/dusk-ui";

interface Row {
  position: string;
  kind: "leverage" | "borrow";
  status: string;
  omMarket: string;
  side: "yes" | "no";
  linkStatus?: string;
  live: {
    positionId: string;
    collateral: number;
    debt: number;
    price: number;
    health: number;
    threshold: number;
    liquidationPrice: number;
  } | null;
}

function PositionRow({ r, onDone }: { r: Row; onDone: () => void }) {
  const { run, busy } = useDuskSend();
  const name = r.side.toUpperCase();
  const close = () =>
    r.live &&
    run(r.kind === "leverage" ? "Position closed" : "Repaid and withdrawn", {
      om: r.omMarket,
      side: r.side,
      action: r.kind === "leverage" ? "close_leverage" : "repay_withdraw",
      positionId: r.live.positionId,
    }).then((ok) => ok && onDone());
  const risky = r.live ? r.live.health - r.live.threshold < 0.1 : false;
  return (
    <div className="border border-line rounded-xl p-[14px] flex flex-wrap items-center gap-[12px]">
      <span className="font-mono text-[11px] uppercase text-muted w-[90px]">
        {r.kind === "leverage" ? `long ${name}` : `borrow`}
      </span>
      <span className="font-mono text-[11px] text-muted">{r.status}</span>
      {r.live && (
        <span className="text-[13px] flex-1 min-w-[220px]">
          {usd(r.live.collateral, 3)} {name} · debt {usd(r.live.debt)} USDC · price{" "}
          {usd(r.live.price, 4)} · liq ≈ {usd(r.live.liquidationPrice, 4)} ·{" "}
          <span className={risky ? "text-no" : "text-yes"}>health {pct(r.live.health, 0)}</span>
        </span>
      )}
      {r.linkStatus === "winding_down" && (
        <span className="font-mono text-[11px] text-no">closing only</span>
      )}
      {r.status === "open" && r.live && (
        <Button variant="primary" disabled={busy} onClick={close}>
          {r.kind === "leverage" ? "Close" : "Repay & withdraw"}
        </Button>
      )}
    </div>
  );
}

/** The connected wallet's Dusk positions, with health and one-click close. */
export default function LeveragePositions() {
  const { publicKey } = useWallet();
  const owner = publicKey?.toBase58();
  const { data, refetch, isLoading } = useQuery({
    queryKey: ["dusk-positions", owner],
    enabled: !!owner,
    queryFn: async () =>
      ((await (await fetch(`/api/dusk/positions?owner=${owner}`)).json()) as { positions: Row[] })
        .positions,
    refetchInterval: 30_000,
  });
  return (
    <>
      <StatusBar />
      <main className="flex-1 max-w-4xl mx-auto w-full px-[16px] md:px-[48px] py-[32px] space-y-[16px]">
        <h1 className="text-title">Your leverage positions</h1>
        <p className="text-[12px] text-muted">
          Positions on Omnipair Dusk (devnet) opened through Oracle Markets. New positions appear
          within about a minute. Health is the equity share at the pool&apos;s smoothed price; close
          well before a market&apos;s wind-down date.
        </p>
        {!owner && (
          <p className="text-[13px] text-muted">Connect a wallet to see your positions.</p>
        )}
        {owner && isLoading && <p className="text-[13px] text-muted font-mono">Loading…</p>}
        {owner && data?.length === 0 && (
          <p className="text-[13px] text-muted">
            No positions yet. Markets with leverage show a Leverage panel;{" "}
            <Link href="/markets" className="underline">
              browse markets
            </Link>
            .
          </p>
        )}
        {data?.map((r) => (
          <PositionRow key={r.position} r={r} onDone={() => refetch()} />
        ))}
      </main>
    </>
  );
}
