"use client";

import { useState } from "react";
import { toast } from "sonner";
import { DEBATE_MAX_STAKE, type PublicDebate } from "@/lib/debates";
import { BRAND } from "@/lib/brand";

type Status = {
  state: "pending" | "opened" | "failed" | "expired";
  vaultId?: number;
  message?: string;
};

const SITE = BRAND.siteUrl.replace(/\/$/, "");

async function poll(rid: string): Promise<Status> {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = (await (await fetch(`/api/debates/open?rid=${rid}`)).json()) as Status;
    if (s.state !== "pending") return s;
  }
  return { state: "failed", message: "Still working on it. Check back in a few minutes." };
}

/** Your own post about the market you opened: our link only; you choose who to mention. */
export function shareIntent(d: PublicDebate, vaultId: number): string {
  const text = `I opened a market: ${d.question} Pick a side:`;
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`${SITE}/bet/${vaultId}?src=debate`)}`;
}

/**
 * Pick a side and a stake from your X wallet; the X bot opens the bet vault
 * with the drafted terms (stake window 2 h by default). If nobody takes the
 * other side, everyone is refunded.
 */
export function OpenPanel({
  d,
  onOpened,
  onCancel,
}: {
  d: PublicDebate;
  onOpened: (vaultId: number) => void;
  onCancel: () => void;
}) {
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [stake, setStake] = useState("10");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const amount = Number(stake);
    if (!Number.isFinite(amount) || amount < 0 || amount > DEBATE_MAX_STAKE)
      return toast.error(`Stake between $0 and $${DEBATE_MAX_STAKE}`);
    setBusy(true);
    try {
      const res = await fetch("/api/debates/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: d.id, side, stake: amount }),
      });
      const body = (await res.json()) as { rid?: string; error?: string };
      if (!res.ok || !body.rid) return void toast.error(body.error ?? "Couldn't open it");
      toast.message("Opening the market…");
      const s = await poll(body.rid);
      if (s.state === "opened" && s.vaultId !== undefined) {
        toast.success(s.message ?? "Market opened");
        onOpened(s.vaultId);
      } else toast.error(s.message ?? "Couldn't open it");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-[10px] border border-line rounded-md p-[12px]">
      <div className="flex gap-[8px]">
        {(["yes", "no"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSide(s)}
            className={`flex-1 py-[8px] rounded-md font-mono text-[12px] cursor-pointer border ${
              side === s ? "border-accent text-accent" : "border-line text-text-dim"
            }`}
          >
            {s.toUpperCase()}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-[8px] font-mono text-[12px] text-text-dim">
        Stake $
        <input
          value={stake}
          onChange={(e) => setStake(e.target.value)}
          inputMode="decimal"
          className="w-[90px] bg-transparent border border-line rounded px-[8px] py-[4px] text-text-hi"
        />
        <span className="text-muted">from your X wallet (test USDC)</span>
      </label>
      <div className="flex gap-[10px]">
        <button
          onClick={submit}
          disabled={busy}
          className="px-[12px] py-[6px] rounded-md bg-accent text-bg font-mono text-[12px] font-medium hover:brightness-110 disabled:opacity-60 cursor-pointer"
        >
          {busy ? "Opening…" : `Open: ${side.toUpperCase()} $${stake || 0}`}
        </button>
        <button
          onClick={onCancel}
          className="font-mono text-[12px] text-muted hover:text-text-hi cursor-pointer"
        >
          Cancel
        </button>
      </div>
      <p className="text-[11px] text-muted leading-[1.5]">
        Staking stays open for 2 hours. If nobody takes the other side, everyone is refunded.
      </p>
    </div>
  );
}
