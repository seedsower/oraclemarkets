"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { toast } from "sonner";
import { categoryLabel } from "@/lib/categories";
import { debateModMessage, type DebateModAction } from "@/lib/debates";
import type { AdminDebate, DebateDay } from "@/lib/server/debates";

type Queue = {
  items: AdminDebate[];
  stats: DebateDay[];
  feedEnabled: boolean;
  autoPublish: boolean;
};
const KEY = ["admin-debates"];
const BOT = `@${(process.env.NEXT_PUBLIC_XBOT_HANDLE || "oraclexbot").replace(/^@/, "")}`;

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

function useModerate() {
  const { publicKey, signMessage } = useWallet();
  const qc = useQueryClient();
  return async (id: string, action: DebateModAction) => {
    if (!publicKey || !signMessage)
      return void toast.error("Connect a wallet that can sign messages");
    try {
      const ts = Math.floor(Date.now() / 1000);
      const sig = await signMessage(new TextEncoder().encode(debateModMessage(action, id, ts)));
      const res = await fetch("/api/admin/debates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signer: publicKey.toBase58(),
          ts,
          signature: Buffer.from(sig).toString("base64"),
          id,
          action,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      await qc.invalidateQueries({ queryKey: KEY });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };
}

/** Funnel and cost for the last 7 days (counters written by the X bot). */
function Stats({ q }: { q: Queue }) {
  const sum = (k: string) => q.stats.reduce((a, d) => a + (d.counts[k] ?? 0), 0);
  const cost = q.stats.reduce((a, d) => a + d.costUsd.total, 0);
  const today = q.stats[0];
  const opened = sum("opened");
  const reasons = Object.entries(
    q.stats.reduce<Record<string, number>>((acc, d) => {
      for (const [k, n] of Object.entries(d.counts))
        if (k.startsWith("filtered:") || k.startsWith("rejected:")) acc[k] = (acc[k] ?? 0) + n;
      return acc;
    }, {}),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const steps = ["reads", "found", "judged", "kept", "drafted", "opened"] as const;
  return (
    <div className="border border-line rounded-lg p-[12px] mb-[12px] flex flex-col gap-[6px] font-mono text-[11px] text-text-dim">
      <div className="flex flex-wrap gap-x-[14px]">
        <span className="text-text-hi">Last 7 days</span>
        {steps.map((s) => (
          <span key={s}>
            {s} {sum(s)}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-[14px]">
        <span>cost ${cost.toFixed(2)}</span>
        <span>
          today ${today?.costUsd.total.toFixed(2) ?? "0.00"} ({today?.counts.reads ?? 0} reads)
        </span>
        <span>per opened market {opened ? `$${(cost / opened).toFixed(2)}` : "–"}</span>
        <span>instant bet? replies {sum("instant_reply")}</span>
      </div>
      {reasons.length > 0 && (
        <div className="text-muted">
          top drops:{" "}
          {reasons.map(([k, n]) => `${k.replace(/^(filtered|rejected):/, "")} ${n}`).join(" · ")}
        </div>
      )}
      <div className="text-muted">
        feed {q.feedEnabled ? "on" : "off (DEBATE_FEED_ENABLED)"} · auto-publish{" "}
        {q.autoPublish ? "on" : "off: every card needs approval"}
      </div>
    </div>
  );
}

function Actions({ c, act }: { c: AdminDebate; act: (a: DebateModAction) => void }) {
  const btn =
    "font-mono text-[11px] px-[8px] py-[4px] rounded border border-line hover:border-accent cursor-pointer";
  const reply = c.draft
    ? `https://x.com/intent/tweet?in_reply_to=${c.repPostId}&text=${encodeURIComponent(`${BOT} bet? by ${shortDate(c.draft.deadline)}`)}`
    : null;
  return (
    <div className="flex flex-wrap items-center gap-[6px]">
      {c.draft && c.mod !== "approved" && (
        <button className={btn} onClick={() => act("approve")}>
          Approve
        </button>
      )}
      {c.draft && c.mod !== "pinned" && (
        <button className={btn} onClick={() => act("pin")}>
          Pin
        </button>
      )}
      {c.mod !== "hidden" && (
        <button className={btn} onClick={() => act("hide")}>
          Hide
        </button>
      )}
      {c.mod && (
        <button className={btn} onClick={() => act("clear")}>
          Reset
        </button>
      )}
      <a
        href={`https://x.com/i/status/${c.repPostId}`}
        target="_blank"
        rel="noopener noreferrer"
        className="font-mono text-[11px] text-muted hover:text-text-hi"
      >
        Post ↗
      </a>
      {reply && (
        <a
          href={reply}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-[11px] text-muted hover:text-text-hi"
          title="A reply from your own account; the bot answers with the drafted terms"
        >
          Reply on X yourself ↗
        </a>
      )}
      {c.vaultId !== null && (
        <a href={`/bet/${c.vaultId}`} className="font-mono text-[11px] text-accent">
          Bet #{c.vaultId}
        </a>
      )}
    </div>
  );
}

function Row({ c, act }: { c: AdminDebate; act: (a: DebateModAction) => void }) {
  const rep = c.posts.find((p) => p.id === c.repPostId) ?? c.posts[0];
  return (
    <div className="border border-line rounded-lg p-[12px] flex flex-col gap-[6px]">
      <div className="flex flex-wrap gap-x-[8px] font-mono text-[11px] text-muted">
        <span className={c.status === "drafted" ? "text-accent" : ""}>{c.status}</span>
        {c.mod && <span className="text-text-hi">{c.mod}</span>}
        {c.optedOut && <span className="text-red-400">author opted out</span>}
        {c.category && <span>{categoryLabel(c.category)}</span>}
        <span>score {c.score.toFixed(3)}</span>
        <span>
          resolv {c.cls.resolvability.toFixed(2)} · interest {c.cls.interest.toFixed(2)}
        </span>
        {rep && (
          <span>
            {rep.followerBucket} followers · {rep.metrics.replies} replies · {rep.metrics.quotes}{" "}
            quotes
          </span>
        )}
        {c.posts.some((p) => p.betHit) && <span className="text-accent">bet? hit</span>}
        {c.posts.length > 1 && <span>+{c.posts.length - 1} similar</span>}
      </div>
      {rep?.text && (
        <p className="text-[12px] text-text leading-[1.5] line-clamp-3 whitespace-pre-line">
          {rep.text}
        </p>
      )}
      <p className="text-[12px] text-text-dim">
        Claim: <span className="text-text-hi">{c.claim}</span>
      </p>
      {c.draft && (
        <p className="text-[12px] text-text-dim">
          Market: <span className="text-text-hi">{c.draft.question}</span> · {c.draft.deadline} —{" "}
          {c.draft.rules}
        </p>
      )}
      {c.cls.adminNote && <p className="text-[11px] text-muted">Note: {c.cls.adminNote}</p>}
      {c.reason && <p className="text-[11px] text-muted">Why: {c.reason}</p>}
      <Actions c={c} act={act} />
    </div>
  );
}

/**
 * Admin: the debate finder's queue. Drafted cards need Approve (or Pin) to
 * appear on /debates while auto-publish is off; Hide removes one everywhere.
 */
export function DebateFinder() {
  const [showAll, setShowAll] = useState(false);
  const moderate = useModerate();
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<Queue> => (await fetch("/api/admin/debates")).json(),
    refetchInterval: 5 * 60_000,
  });
  if (!data) return <p className="text-[12px] text-muted font-mono">Loading…</p>;
  const items = data.items.filter((c) => showAll || (c.status === "drafted" && c.mod !== "hidden"));
  return (
    <section>
      <Stats q={data} />
      <label className="flex items-center gap-[6px] font-mono text-[11px] text-muted mb-[10px]">
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
        Show judged-only and hidden too ({data.items.length})
      </label>
      {!items.length ? (
        <p className="text-[12px] text-muted font-mono">
          Nothing drafted right now. The finder sweeps a few times a day.
        </p>
      ) : (
        <div className="space-y-[10px]">
          {items.slice(0, 50).map((c) => (
            <Row key={c.id} c={c} act={(a) => moderate(c.id, a)} />
          ))}
        </div>
      )}
    </section>
  );
}
