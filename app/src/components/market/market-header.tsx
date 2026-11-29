"use client";

import { useEffect, useState } from "react";
import { Bookmark, BookmarkCheck, ExternalLink, Link2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { CategoryEditor } from "@/components/category-editor";
import { LeverageBadge } from "@/components/leverage-badge";
import { MarketArt } from "@/components/market-art";
import { solscanAccountUrl } from "@/lib/constants";
import { closesIn, dateTime, pct, usd } from "@/lib/format";
import { absoluteUrl, clip, marketPath, xIntentUrl } from "@/lib/share";
import { useTrade } from "./trade-context";

const BOOKMARKS = "om:bookmarks";

function readBookmarks(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(BOOKMARKS) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "number") : [];
  } catch {
    return [];
  }
}

/** Per-viewer bookmark (browser storage only; survives reloads, not devices). */
function useBookmark(id: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(readBookmarks().includes(id)), [id]);
  const toggle = () => {
    const next = on ? readBookmarks().filter((x) => x !== id) : [...readBookmarks(), id];
    try {
      localStorage.setItem(BOOKMARKS, JSON.stringify(next));
    } catch {
      // private mode: still toggles for this visit
    }
    setOn(!on);
    toast.success(on ? "Removed from bookmarks" : "Bookmarked on this device");
  };
  return [on, toggle];
}

const iconBtn =
  "inline-flex items-center justify-center size-[44px] rounded-lg text-muted hover:text-text-hi hover:bg-surface transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-accent";

function HeaderActions() {
  const { detail } = useTrade();
  const m = detail.market;
  const [saved, toggle] = useBookmark(m.marketId);
  const url = absoluteUrl(marketPath(m.marketId));
  const shareText = clip(`${pct(m.price)} chance: ${m.name}`);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy. Long-press the address bar instead.");
    }
  };
  return (
    <div className="flex items-center -mr-[10px]">
      <a
        href={xIntentUrl(shareText, url)}
        target="_blank"
        rel="noopener noreferrer"
        className={iconBtn}
        aria-label="Share on X"
        title="Share on X"
      >
        <Share2 size={18} aria-hidden />
      </a>
      <button
        type="button"
        onClick={copy}
        className={iconBtn}
        aria-label="Copy link"
        title="Copy link"
      >
        <Link2 size={18} aria-hidden />
      </button>
      <button
        type="button"
        onClick={toggle}
        className={iconBtn}
        aria-pressed={saved}
        aria-label={saved ? "Remove bookmark" : "Bookmark"}
        title={saved ? "Bookmarked" : "Bookmark"}
      >
        {saved ? (
          <BookmarkCheck size={18} className="text-accent" aria-hidden />
        ) : (
          <Bookmark size={18} aria-hidden />
        )}
      </button>
      <a
        href={solscanAccountUrl(m.publicKey)}
        target="_blank"
        rel="noopener noreferrer"
        className={iconBtn}
        aria-label="View on Solscan"
        title="View on Solscan"
      >
        <ExternalLink size={18} aria-hidden />
      </a>
    </div>
  );
}

/** Category chip, image, question (H1), meta line and share/copy/bookmark/Solscan. */
export function MarketHeader() {
  const { detail } = useTrade();
  const m = detail.market;
  const meta = [
    detail.volume !== null ? `${usd(detail.volume)} vol` : null,
    detail.traders ? `${detail.traders} trader${detail.traders === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return (
    <header className="space-y-[12px]">
      <div className="flex items-center justify-between gap-[8px]">
        <div className="flex items-center gap-[8px] flex-wrap min-w-0">
          {detail.category && (
            <a
              href={`/markets?category=${detail.category.slug}`}
              className="inline-flex items-center h-[28px] px-[10px] rounded-full bg-surface border border-line text-[12px] text-text-dim hover:text-text-hi"
            >
              {detail.category.label}
            </a>
          )}
          <LeverageBadge account={m.publicKey} />
          <CategoryEditor account={m.publicKey} authority={m.authority} showChip={false} />
        </div>
        <HeaderActions />
      </div>
      <div className="flex items-start gap-[14px]">
        {detail.hasArt && (
          <MarketArt
            account={m.publicKey}
            className="size-[56px] md:size-[64px] shrink-0 rounded-lg border border-line"
          />
        )}
        <h1 className="text-[22px] md:text-[28px] leading-[1.2] tracking-[-0.01em] text-text-hi font-medium text-balance">
          {m.name}
        </h1>
      </div>
      <p className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px] text-[13px] text-muted">
        {meta.map((x) => (
          <span key={x} className="tabular-nums">
            {x} <span aria-hidden>·</span>
          </span>
        ))}
        <time
          dateTime={new Date(m.endTs * 1000).toISOString()}
          title={dateTime(m.endTs)}
          suppressHydrationWarning
          className="tabular-nums"
        >
          {closesIn(m.endTs)}
        </time>
      </p>
    </header>
  );
}
