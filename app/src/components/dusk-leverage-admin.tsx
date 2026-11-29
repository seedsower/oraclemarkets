"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import {
  duskLaunchMessage,
  type DuskAlert,
  type DuskEligibleItem,
  type DuskLaunchRecord,
  type DuskSide,
} from "@/lib/dusk";

interface State {
  snapshot: {
    at: string;
    seedUsdc: number;
    maxTotalSeedUsdc: number;
    committedSeedUsdc: number;
    items: DuskEligibleItem[];
  } | null;
  pending: string[];
  launches: DuskLaunchRecord[];
  alerts?: DuskAlert[];
}
const KEY = ["dusk-eligible"];
const pct = (p: number) => `${(p * 100).toFixed(0)}%`;

function useLaunch() {
  const { publicKey, signMessage } = useWallet();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const launch = async (omMarket: string, side: DuskSide) => {
    if (!publicKey || !signMessage) return toast.error("Connect a wallet that can sign messages");
    setBusy(`${omMarket}:${side}`);
    try {
      const ts = Math.floor(Date.now() / 1000);
      const sig = await signMessage(
        new TextEncoder().encode(duskLaunchMessage(omMarket, side, ts)),
      );
      const res = await fetch("/api/admin/dusk/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          omMarket,
          side,
          signer: publicKey.toBase58(),
          ts,
          signature: Buffer.from(sig).toString("base64"),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      toast.success("Launch queued", {
        description: "The keeper picks it up within a minute; it takes a few more.",
      });
      await qc.invalidateQueries({ queryKey: KEY });
    } catch (e) {
      const msg = errorMessage(e);
      toast.error("Not queued", { description: /reject/i.test(msg) ? "Cancelled in wallet" : msg });
    } finally {
      setBusy(null);
    }
  };
  return { launch, busy };
}

function Row({
  i,
  state,
  launch,
  busy,
}: {
  i: DuskEligibleItem;
  state: State;
  launch: (m: string, s: DuskSide) => void;
  busy: string | null;
}) {
  const key = `${i.omMarket}:${i.side}`;
  const rec = state.launches.find((l) => l.omMarket === i.omMarket && l.side === i.side);
  const queued = state.pending.includes(key);
  return (
    <div className="border border-line rounded-xl p-[12px] flex flex-wrap items-center gap-[10px]">
      <Link
        href={`/market/${i.marketId}`}
        className="text-[13px] text-text-hi hover:underline flex-1 min-w-[200px]"
      >
        {i.name}
      </Link>
      <span className="font-mono text-[11px] text-muted">
        {i.side.toUpperCase()} {pct(i.price)} · {i.daysToExpiry.toFixed(0)} d ·{" "}
        {i.liquidityUsdc.toFixed(0)} USDC
      </span>
      {i.linked ? (
        <span className="font-mono text-[11px] text-yes">leverage enabled</span>
      ) : i.eligible ? (
        <Button
          variant="primary"
          disabled={queued || rec?.status === "running" || busy === key}
          onClick={() => launch(i.omMarket, i.side)}
        >
          {queued ? "Queued…" : rec?.status === "running" ? "Launching…" : "Enable leverage"}
        </Button>
      ) : (
        <span className="font-mono text-[11px] text-muted">{i.reasons.join(" · ")}</span>
      )}
      {rec?.status === "failed" && (
        <p className="w-full font-mono text-[11px] text-no">Last attempt failed: {rec.error}</p>
      )}
    </div>
  );
}

/**
 * Admin: OM markets that can get a Dusk YES/USDC or NO/USDC market. The keeper
 * snapshots eligibility every minute and runs the launch with its own keys
 * (operator key creates the market; the curator wallet buys + seeds).
 */
export function DuskLeverageAdmin() {
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<State> =>
      (await fetch("/api/dusk/eligible")).json() as Promise<State>,
    refetchInterval: 30_000,
  });
  const { launch, busy } = useLaunch();
  const [showAll, setShowAll] = useState(false);
  if (!data?.snapshot)
    return (
      <p className="text-[12px] text-muted font-mono">
        No snapshot yet (the keeper needs DUSK_ENABLED=true).
      </p>
    );
  const s = data.snapshot;
  const items = s.items.filter((i) => showAll || i.eligible || i.linked);
  return (
    <div className="space-y-[10px]">
      <p className="text-[11px] text-muted font-mono">
        Seed {s.seedUsdc} USDC per launch · {s.committedSeedUsdc} / {s.maxTotalSeedUsdc} USDC
        committed · {s.items.filter((i) => i.eligible).length} eligible · updated{" "}
        {new Date(s.at).toLocaleTimeString()}{" "}
        <button className="underline cursor-pointer" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "hide ineligible" : "show all with reasons"}
        </button>
      </p>
      {items.length === 0 && (
        <p className="text-[12px] text-muted font-mono">No eligible market right now.</p>
      )}
      {items.map((i) => (
        <Row key={`${i.omMarket}:${i.side}`} i={i} state={data} launch={launch} busy={busy} />
      ))}
      <Alerts alerts={data.alerts ?? []} />
    </div>
  );
}

const TONE: Record<string, string> = { error: "text-no", warn: "text-text-hi", info: "text-muted" };

/** Wind-down / LP-exit / open-position alerts written by the keeper (dusk:alerts). */
function Alerts({ alerts }: { alerts: DuskAlert[] }) {
  if (!alerts.length) return null;
  return (
    <div className="mt-[16px] space-y-[4px]">
      <p className="text-caption">DUSK ALERTS</p>
      {alerts.slice(0, 15).map((a, n) => (
        <p key={n} className={`font-mono text-[11px] ${TONE[a.level] ?? "text-muted"}`}>
          {new Date(a.at).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}{" "}
          · {a.side.toUpperCase()} · {a.message}
        </p>
      ))}
    </div>
  );
}
