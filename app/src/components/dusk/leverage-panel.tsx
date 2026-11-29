"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { acknowledgeRisk, riskAcknowledged, usd, type DuskSide } from "@/lib/dusk-ui";
import { DuskRiskModal } from "./risk-modal";
import { LeverageTab } from "./leverage-tab";
import { BorrowTab } from "./borrow-tab";
import { EarnTab } from "./earn-tab";

type Tab = "leverage" | "borrow" | "earn";
const TABS: { id: Tab; label: string }[] = [
  { id: "leverage", label: "Leverage" },
  { id: "borrow", label: "Borrow" },
  { id: "earn", label: "Earn" },
];

/** Runs `fn` now if the risk disclosure was accepted, else after it is. */
function useRiskGate() {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const guard = (fn: () => void) => (riskAcknowledged() ? fn() : setPending(() => fn));
  const modal = pending ? (
    <DuskRiskModal
      onAccept={() => {
        acknowledgeRisk();
        const fn = pending;
        setPending(null);
        fn();
      }}
      onCancel={() => setPending(null)}
    />
  ) : null;
  return { guard, modal };
}

/** Leverage / Borrow / Earn on Omnipair Dusk, for OM markets with a linked Dusk market. */
export function LeveragePanel({ account }: { account: string }) {
  const { data, refetch } = useQuery({
    queryKey: ["dusk-market", account],
    queryFn: async () =>
      (await (await fetch(`/api/dusk/market/${account}`)).json()) as {
        enabled: boolean;
        maxLeverage?: number;
        sides: DuskSide[];
      },
    staleTime: 30_000,
  });
  const [tab, setTab] = useState<Tab>("leverage");
  const [pick, setPick] = useState<"yes" | "no" | null>(null);
  const { guard, modal } = useRiskGate();
  if (!data?.enabled || !data.sides.length) return null;
  const s = data.sides.find((x) => x.side === pick) ?? data.sides[0]!;
  return (
    <section className="border border-line rounded-xl p-[16px] space-y-[12px]">
      <div className="flex items-center gap-[10px] flex-wrap">
        <p className="text-caption">LEVERAGE · OMNIPAIR DUSK (DEVNET)</p>
        {data.sides.length > 1 &&
          data.sides.map((x) => (
            <button
              key={x.side}
              onClick={() => setPick(x.side)}
              className={`font-mono text-[11px] px-[8px] py-[2px] rounded-full border ${x.side === s.side ? "border-accent text-text-hi" : "border-line text-muted"}`}
            >
              {x.side.toUpperCase()}/USDC
            </button>
          ))}
        {s.info && (
          <span className="font-mono text-[11px] text-muted">
            pool {usd(s.info.spotPrice, 4)} USDC
          </span>
        )}
        <Link
          href="/leverage"
          className="ml-auto font-mono text-[11px] text-muted hover:text-text-hi"
        >
          Your positions →
        </Link>
      </div>
      <div className="flex gap-[6px]" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-[12px] py-[5px] rounded-full text-[13px] ${tab === t.id ? "bg-accent text-bg" : "text-text-dim hover:bg-surface"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "leverage" && (
        <LeverageTab
          om={account}
          s={s}
          maxLeverage={data.maxLeverage ?? 2}
          guard={guard}
          onDone={() => refetch()}
        />
      )}
      {tab === "borrow" && <BorrowTab om={account} s={s} guard={guard} onDone={() => refetch()} />}
      {tab === "earn" && <EarnTab om={account} s={s} guard={guard} />}
      {modal}
    </section>
  );
}
