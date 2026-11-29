"use client";

import { CheckCircle2, Clock } from "lucide-react";
import { dateTime, pct, pointsChange, shortDate } from "@/lib/format";
import { marketPhase, useTrade } from "./trade-context";

function Change({ delta }: { delta: number | null }) {
  if (delta === null) return null;
  const tone = Math.abs(delta) < 0.0005 ? "text-muted" : delta > 0 ? "text-yes" : "text-no";
  return (
    <span className={`text-[14px] font-mono tabular-nums ${tone}`}>
      {pointsChange(delta)} <span className="text-muted">24h</span>
    </span>
  );
}

function AiChip() {
  const { detail } = useTrade();
  const meta = detail.meta;
  if (!meta || meta.aiNow === null) return null;
  const when = meta.aiNowAt ? ` (updated ${meta.aiNowAt.slice(0, 10)})` : "";
  const tip = `AI forecast from oraclemarkets.io${when}. A model's probability, not the market price.`;
  const chip = (
    <span className="inline-flex items-center gap-[6px] h-[28px] px-[10px] rounded-full border border-line bg-surface text-[12px] text-text-dim">
      <span className="font-mono">AI</span>
      <span className="font-mono tabular-nums text-text-hi">{pct(meta.aiNow)}</span>
    </span>
  );
  return meta.url ? (
    <a
      href={meta.url}
      target="_blank"
      rel="noopener noreferrer"
      title={tip}
      aria-label={`AI forecast ${pct(meta.aiNow)}. ${tip}`}
      className="hover:opacity-90"
    >
      {chip}
    </a>
  ) : (
    <span title={tip}>{chip}</span>
  );
}

function Resolved() {
  const { detail } = useTrade();
  const m = detail.market;
  const yes = m.winningSide === 1;
  return (
    <div
      role="status"
      className={`rounded-xl border p-[20px] flex items-center gap-[14px] ${yes ? "border-yes/40 bg-yes-soft" : "border-no/40 bg-no-soft"}`}
    >
      <CheckCircle2 size={32} className={yes ? "text-yes" : "text-no"} aria-hidden />
      <div>
        <p className={`text-[28px] leading-none font-medium ${yes ? "text-yes" : "text-no"}`}>
          Resolved {yes ? "Yes" : "No"}
        </p>
        <p className="mt-[6px] text-[13px] text-muted">
          Trading closed {shortDate(m.endTs)}
          {detail.meta?.url && (
            <>
              {" · "}
              <a
                href={detail.meta.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-text-hi"
              >
                Source ↗
              </a>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

/** "43% chance" with 24h change and the AI line; closed/resolved states replace it. */
export function Headline() {
  const { detail } = useTrade();
  const m = detail.market;
  const phase = marketPhase(m);
  if (phase === "resolved") return <Resolved />;
  return (
    <div className="space-y-[6px]">
      {phase === "closed" && (
        <p
          className="flex flex-wrap items-center gap-x-[6px] text-[14px] text-text-dim"
          suppressHydrationWarning
        >
          <Clock size={16} aria-hidden /> Trading closed · awaiting resolution
          <span className="basis-full text-[13px] text-muted">Closed {dateTime(m.endTs)}</span>
        </p>
      )}
      <div className="flex flex-wrap items-baseline gap-x-[14px] gap-y-[8px]">
        <p className="flex items-baseline gap-[8px]">
          <span
            key={pct(m.price)}
            className="num-flash text-[44px] md:text-[52px] leading-none tracking-[-0.02em] text-text-hi font-medium tabular-nums"
          >
            {pct(m.price)}
          </span>
          <span className="text-[16px] text-muted">
            {phase === "closed" ? "last price" : "chance"}
          </span>
        </p>
        {phase === "active" && <Change delta={detail.change24h} />}
        <AiChip />
      </div>
    </div>
  );
}
