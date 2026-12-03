"use client";

import { useState } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { formatTimeRemaining } from "@pm-amm/sdk/math";
import { toast } from "sonner";
import { seriesColor } from "@/components/multi-line-chart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MetaRow } from "@/components/ui/meta-row";
import type { GroupData } from "@/hooks/use-groups";
import type { MarketData } from "@/hooks/use-markets";
import { errorMessage } from "@/lib/errors";
import { useClient } from "@/lib/pm-amm-client";

/** Admin rows for the connected wallet's own markets and groups, with the resolve controls. */
export type MarketStatus = "active" | "expired" | "resolved";

export function getAdminStatus(m: MarketData): MarketStatus {
  if (m.resolved) return "resolved";
  const now = Math.floor(Date.now() / 1000);
  return now >= m.endTs ? "expired" : "active";
}

function useResolveBinary(market: MarketData) {
  const client = useClient();
  const { publicKey } = useWallet();
  const [loading, setLoading] = useState<"yes" | "no" | null>(null);

  const resolve = async (side: "yes" | "no") => {
    if (!client || !publicKey) return;
    setLoading(side);
    try {
      await client.send.resolveMarket(new PublicKey(market.publicKey), side);
      toast.success(`Resolved → ${side.toUpperCase()}`);
    } catch (err: unknown) {
      const msg = errorMessage(err);
      if (msg.includes("WalletSign") || msg.includes("User rejected")) {
        toast.info("Transaction cancelled");
        return;
      }
      toast.error("Resolve failed", { description: msg.slice(0, 150) });
    } finally {
      setLoading(null);
    }
  };

  return { loading, resolve };
}

export function AdminMarketRow({ market }: { market: MarketData }) {
  const status = getAdminStatus(market);
  const { loading, resolve } = useResolveBinary(market);

  return (
    <div className="rounded-lg border border-line bg-bg p-[14px] space-y-[8px]">
      <div className="flex items-start justify-between gap-[10px]">
        <Link
          href={`/market/${market.marketId}`}
          className="font-sans text-[14px] leading-[1.35] text-text-hi hover:underline"
        >
          {market.name}
        </Link>
        <Badge
          variant={status === "resolved" ? (market.winningSide === 1 ? "yes" : "no") : "default"}
        >
          {status === "resolved"
            ? `${market.winningSide === 1 ? "YES" : "NO"} WON`
            : status.toUpperCase()}
        </Badge>
      </div>

      <MetaRow label="ID" value={`#${market.marketId}`} />
      <MetaRow label="YES" value={market.price.toFixed(4)} />
      <MetaRow
        label="Expires"
        value={formatTimeRemaining(market.endTs)}
        last={status !== "expired"}
      />

      {status === "expired" && (
        <div className="grid grid-cols-2 gap-[8px] pt-[8px]">
          <Button
            variant="yes"
            className="w-full"
            onClick={() => resolve("yes")}
            disabled={loading !== null}
          >
            {loading === "yes" ? "..." : "RESOLVE YES"}
          </Button>
          <Button
            variant="no"
            className="w-full"
            onClick={() => resolve("no")}
            disabled={loading !== null}
          >
            {loading === "no" ? "..." : "RESOLVE NO"}
          </Button>
        </div>
      )}
    </div>
  );
}

function useResolveGroupAction(group: GroupData) {
  const client = useClient();
  const { publicKey } = useWallet();
  const [pickedLeg, setPickedLeg] = useState<number | null>(null);
  const [progress, setProgress] = useState<{
    label: string;
    i: number;
    n: number;
  } | null>(null);

  const onAction = async (winningLeg: number | null) => {
    if (!client || !publicKey) return;
    try {
      const DEFAULT = "11111111111111111111111111111111";
      const legMarkets = group.legPubkeys.map((pk) => (pk === DEFAULT ? null : new PublicKey(pk)));
      await client.flows.resolveGroup({
        group: new PublicKey(group.publicKey),
        legMarkets,
        winningLeg,
        onProgress: (label, i, n) => setProgress({ label, i, n }),
      });
      setProgress(null);
      toast.success(
        winningLeg === null
          ? `Group #${group.groupId} cancelled`
          : `Group #${group.groupId} resolved → Leg ${winningLeg}`,
      );
    } catch (err: unknown) {
      setProgress(null);
      const msg = errorMessage(err);
      if (msg.includes("WalletSign") || msg.includes("User rejected")) {
        toast.info("Transaction cancelled");
        return;
      }
      toast.error("Group resolve failed", { description: msg.slice(0, 200) });
    }
  };

  return { pickedLeg, setPickedLeg, progress, onAction };
}

export function AdminGroupRow({ group }: { group: GroupData }) {
  const now = Math.floor(Date.now() / 1000);
  const isExpired = now >= group.endTs;
  const isResolved = group.resolved;
  const isCancelled = isResolved && group.winningLeg === null;
  const status = isResolved ? "resolved" : isExpired ? "expired" : "active";
  const { pickedLeg, setPickedLeg, progress, onAction } = useResolveGroupAction(group);

  return (
    <div className="rounded-lg border border-line bg-bg p-[14px] space-y-[10px]">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-[8px] min-w-0">
          <div className="font-sans text-[14px] text-text-hi truncate">{group.name}</div>
          <span className="text-[10px] font-mono text-muted">{group.legCount} legs</span>
        </div>
        <Badge variant={status === "resolved" ? "yes" : "default"}>
          {isCancelled
            ? "CANCELLED"
            : isResolved
              ? `LEG #${group.winningLeg} WON`
              : status.toUpperCase()}
        </Badge>
      </div>

      <MetaRow label="ID" value={`#${group.groupId}`} />
      <MetaRow label="Σ p_i" value={group.sumProbabilities.toFixed(3)} />
      <MetaRow
        label="Expires"
        value={formatTimeRemaining(group.endTs)}
        last={!isExpired || isResolved}
      />

      {isExpired && !isResolved && (
        <GroupResolveControls
          group={group}
          pickedLeg={pickedLeg}
          setPickedLeg={setPickedLeg}
          progress={progress}
          onResolve={() => pickedLeg !== null && onAction(pickedLeg)}
          onCancel={() => onAction(null)}
        />
      )}

      {isResolved && (
        <Link
          href={`/group/${group.groupId}`}
          className="block text-[11px] text-muted hover:text-text-hi font-mono pt-[4px]"
        >
          View group →
        </Link>
      )}
    </div>
  );
}

interface GroupResolveControlsProps {
  group: GroupData;
  pickedLeg: number | null;
  setPickedLeg: (i: number | null) => void;
  progress: { label: string; i: number; n: number } | null;
  onResolve: () => void;
  onCancel: () => void;
}

function GroupResolveControls({
  group,
  pickedLeg,
  setPickedLeg,
  progress,
  onResolve,
  onCancel,
}: GroupResolveControlsProps) {
  return (
    <div className="space-y-[8px] pt-[8px] border-t border-line">
      <p className="text-[10px] font-mono text-muted uppercase tracking-[0.05em]">
        Pick the winning leg
      </p>
      <div className="grid grid-cols-2 gap-[6px]">
        {group.legs.map((m, i) => (
          <button
            key={i}
            onClick={() => setPickedLeg(i)}
            disabled={progress !== null}
            className={[
              "flex items-center gap-[6px] px-[8px] py-[6px] rounded-sm border text-left",
              "font-mono text-[11px] transition-all duration-[120ms]",
              pickedLeg === i
                ? "border-line-2 bg-surface text-text-hi"
                : "border-line text-muted hover:text-text-hi",
              progress !== null ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
            ].join(" ")}
          >
            <span
              className="inline-block w-[8px] h-[8px] rounded-full flex-shrink-0"
              style={{ background: seriesColor(i) }}
            />
            <span className="truncate">{m?.name ?? `Leg ${i}`}</span>
          </button>
        ))}
      </div>

      {progress && (
        <div className="space-y-[4px]">
          <p className="text-[10px] font-mono text-muted">
            {progress.label} ({progress.i}/{progress.n})
          </p>
          <div className="w-full h-[2px] bg-line">
            <div
              className="h-full bg-yes transition-all duration-[300ms]"
              style={{ width: `${(progress.i / progress.n) * 100}%` }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-[8px] pt-[4px]">
        <Button
          variant="yes"
          className="w-full"
          disabled={pickedLeg === null || progress !== null}
          onClick={onResolve}
        >
          Resolve
        </Button>
        <Button variant="no" className="w-full" disabled={progress !== null} onClick={onCancel}>
          Cancel group
        </Button>
      </div>
    </div>
  );
}
