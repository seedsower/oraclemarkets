"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { solscanAccountUrl, solscanTxUrl } from "@/lib/constants";
import { cents, shares, shortAddress, timeAgo, usd } from "@/lib/format";
import { useActivity, useHolders, type Holder } from "./activity-data";
import { useTrade } from "./trade-context";

const U = 1e6;

function Trader({ wallet, handle }: { wallet: string; handle: string | null }) {
  return handle ? (
    <a
      href={`https://x.com/${handle}`}
      target="_blank"
      rel="noopener noreferrer"
      className="hover:text-text-hi"
    >
      @{handle}
    </a>
  ) : (
    <a
      href={solscanAccountUrl(wallet)}
      target="_blank"
      rel="noopener noreferrer"
      className="font-mono hover:text-text-hi"
    >
      {shortAddress(wallet)}
    </a>
  );
}

function Activity() {
  const { detail } = useTrade();
  const { data, isLoading, isError } = useActivity(detail.market.publicKey);
  if (isLoading) return <p className="py-[16px] text-[13px] text-muted">Loading trades…</p>;
  if (isError)
    return (
      <p className="py-[16px] text-[13px] text-muted">
        Couldn&apos;t load trades. They&apos;ll retry shortly.
      </p>
    );
  if (!data?.length)
    return <p className="py-[16px] text-[13px] text-muted">No trades yet. Be the first.</p>;
  return (
    <ul className="divide-y divide-line">
      {data.map((t) => (
        <li
          key={`${t.sig}-${t.side}`}
          className="grid grid-cols-[1fr_auto] sm:grid-cols-[110px_1fr_auto] gap-x-[12px] gap-y-[2px] py-[10px] text-[13px] items-center"
        >
          <span className={`font-medium ${t.side === "yes" ? "text-yes" : "text-no"}`}>
            {t.kind === "buy" ? "Bought" : "Sold"} {t.side === "yes" ? "Yes" : "No"}
          </span>
          <span className="order-3 sm:order-none col-span-2 sm:col-span-1 text-text-dim tabular-nums">
            {shares(t.shares / U)} shares at {cents(t.usdc / t.shares)} ·{" "}
            <span className="text-text">{usd(t.usdc / U)}</span>
          </span>
          <span className="text-right text-muted text-[12px] whitespace-nowrap">
            <Trader wallet={t.wallet} handle={t.handle} />
            {" · "}
            <a
              href={solscanTxUrl(t.sig)}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-text-hi"
              suppressHydrationWarning
            >
              {timeAgo(t.t)}
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}

function HolderList({ title, rows, tone }: { title: string; rows: Holder[]; tone: string }) {
  return (
    <div>
      <h3 className={`text-[13px] font-medium mb-[6px] ${tone}`}>{title}</h3>
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">No holders yet.</p>
      ) : (
        <ol className="divide-y divide-line">
          {rows.map((h, i) => (
            <li
              key={h.wallet}
              className="flex items-center justify-between gap-[8px] py-[8px] text-[13px]"
            >
              <span className="text-muted">
                <span className="inline-block w-[20px] tabular-nums">{i + 1}</span>
                <Trader wallet={h.wallet} handle={h.handle} />
              </span>
              <span className="tabular-nums text-text">{shares(h.shares / U)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Holders() {
  const { detail } = useTrade();
  const { data, isLoading, isError } = useHolders(detail.market.publicKey, true);
  if (isLoading) return <p className="py-[16px] text-[13px] text-muted">Loading holders…</p>;
  if (isError || !data)
    return <p className="py-[16px] text-[13px] text-muted">Holders are unavailable right now.</p>;
  return (
    <div className="grid sm:grid-cols-2 gap-[20px] py-[12px]">
      <HolderList title="Yes holders" rows={data.yes} tone="text-yes" />
      <HolderList title="No holders" rows={data.no} tone="text-no" />
    </div>
  );
}

const TABS = [
  { key: "activity", label: "Activity" },
  { key: "holders", label: "Top holders" },
] as const;

/** Activity / Top holders. (No comments tab: there is no comment system.) */
export function ActivityTabs() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("activity");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const j = (i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
    setTab(TABS[j]!.key);
    refs.current[j]?.focus();
  };
  return (
    <section aria-label="Market activity">
      <div
        role="tablist"
        aria-label="Market activity"
        className="flex gap-[4px] border-b border-line"
      >
        {TABS.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            id={`tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`panel-${t.key}`}
            tabIndex={tab === t.key ? 0 : -1}
            onKeyDown={(e) => onKey(e, i)}
            onClick={() => setTab(t.key)}
            className={`min-h-[44px] px-[12px] -mb-px border-b-2 text-[14px] transition-colors ${tab === t.key ? "border-accent text-text-hi" : "border-transparent text-muted hover:text-text-hi"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "activity" ? <Activity /> : <Holders />}
      </div>
    </section>
  );
}
