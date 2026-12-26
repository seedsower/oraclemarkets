"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { categoryLabel } from "@/lib/categories";
import { BRAND } from "@/lib/brand";
import { callItIntent, intentDate, type PublicDebate } from "@/lib/debates";
import { OpenPanel, shareIntent } from "./open-panel";
import { XEmbed } from "./x-embed";

const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

function Terms({ d }: { d: PublicDebate }) {
  return (
    <div className="flex flex-col gap-[6px]">
      <div className="flex flex-wrap gap-x-[8px] font-mono text-[11px] text-muted">
        {d.category && <span className="text-accent">{categoryLabel(d.category)}</span>}
        <span>Resolves {fmtDate(d.deadline)}</span>
        {d.similar > 0 && <span>· +{d.similar} similar posts</span>}
      </div>
      <h3 className="text-[16px] font-semibold text-text-hi leading-[1.35]">{d.question}</h3>
      <p className="text-[12px] text-text-dim leading-[1.5]">
        <span className="text-text-hi">YES</span> if {d.yesMeans}
      </p>
      <p className="text-[12px] text-text-dim leading-[1.5]">
        <span className="text-text-hi">NO</span> if {d.noMeans}
      </p>
      <p className="text-[11px] text-muted">Source: {d.source}</p>
    </div>
  );
}

function JoinLinks({ d, vaultId }: { d: PublicDebate; vaultId: number }) {
  const btn =
    "px-[12px] py-[6px] rounded-md border border-line font-mono text-[12px] text-text-hi hover:border-accent";
  return (
    <div className="flex flex-wrap items-center gap-[8px]">
      <Link href={`/bet/${vaultId}?buy=yes&amount=10`} className={btn}>
        Join YES
      </Link>
      <Link href={`/bet/${vaultId}?buy=no&amount=10`} className={btn}>
        Join NO
      </Link>
      <a
        href={shareIntent(d, vaultId)}
        target="_blank"
        rel="noopener noreferrer"
        className="ml-auto font-mono text-[12px] text-muted hover:text-text-hi"
      >
        Share on X ↗
      </a>
    </div>
  );
}

const PRIMARY =
  "px-[12px] py-[6px] rounded-md bg-accent text-bg font-mono text-[12px] font-medium hover:brightness-110";

/** Reply under the post with "@oraclexbot bet? by <deadline>" (sent by the user, from X's composer). */
function CallIt({ d }: { d: PublicDebate }) {
  return (
    <div className="flex flex-col gap-[4px]">
      <a
        href={callItIntent(d, BRAND.xHandle)}
        target="_blank"
        rel="noopener noreferrer"
        className="self-start px-[12px] py-[6px] rounded-md border border-line font-mono text-[12px] text-text-hi hover:border-accent"
      >
        Call it on X ↗
      </a>
      <p className="text-[11px] text-muted leading-[1.4]">
        Replies to this post with “{BRAND.xAt} bet? by {intentDate(d.deadline)}”. The bot opens the
        bet in the thread, so everyone reading can pick a side.
      </p>
    </div>
  );
}

function OpenActions({
  d,
  signedIn,
  onOpen,
}: {
  d: PublicDebate;
  signedIn: boolean;
  onOpen: () => void;
}) {
  return (
    <div className="flex flex-wrap items-start gap-[10px]">
      {signedIn ? (
        <button onClick={onOpen} className={`${PRIMARY} cursor-pointer`}>
          Open this market
        </button>
      ) : (
        <a href="/api/auth/x/login?next=/debates" className={PRIMARY}>
          Sign in with X to open this market
        </a>
      )}
      <CallIt d={d} />
    </div>
  );
}

/**
 * One debate: the post (X's embed), the drafted market, "Open this market"
 * (signed in with X) or "Call it on X", and "Join YES / NO" once opened.
 */
export function DebateCard({
  d,
  signedIn,
  embed = true,
  highlight = false,
}: {
  d: PublicDebate;
  signedIn: boolean;
  embed?: boolean;
  /** The card a link pointed to (/debates?d=<id>). */
  highlight?: boolean;
}) {
  const [vaultId, setVaultId] = useState<number | null>(d.vaultId);
  const [opening, setOpening] = useState(false);
  const [gone, setGone] = useState(false);
  const onGone = useCallback(() => setGone(true), []);
  if (gone) return null;
  return (
    <article
      className={`border rounded-lg p-[14px] flex flex-col gap-[12px] ${
        highlight ? "border-accent" : "border-line"
      }`}
    >
      {embed && <XEmbed postId={d.postId} onGone={onGone} />}
      <Terms d={d} />
      {vaultId !== null ? (
        <JoinLinks d={d} vaultId={vaultId} />
      ) : opening ? (
        <OpenPanel d={d} onOpened={setVaultId} onCancel={() => setOpening(false)} />
      ) : (
        <OpenActions d={d} signedIn={signedIn} onOpen={() => setOpening(true)} />
      )}
    </article>
  );
}
