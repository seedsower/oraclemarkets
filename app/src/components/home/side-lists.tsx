import Link from "next/link";
import { Sparkline } from "@/components/ui/sparkline";
import { pct, usd } from "@/lib/format";
import type { HomeMarket } from "@/lib/server/home";
import { marketPath } from "@/lib/share";
import { Change } from "./market-tile";

type Kind = "volume" | "change" | "new";

function Row({ m, kind }: { m: HomeMarket; kind: Kind }) {
  return (
    <li>
      <Link
        href={marketPath(m.marketId)}
        className="flex items-center gap-[10px] py-[9px] hover:bg-surface-2/50 -mx-[8px] px-[8px] rounded-md"
      >
        <span className="flex-1 min-w-0">
          <span className="block text-[13px] leading-[1.3] text-text line-clamp-2">{m.name}</span>
          <span className="block mt-[2px] text-[11px] text-muted tabular-nums">
            {kind === "change" ? (
              <Change d={m.change24h} />
            ) : m.volume > 0 ? (
              `${usd(m.volume)} vol`
            ) : (
              "New"
            )}
          </span>
        </span>
        <Sparkline
          points={m.history.slice(-25)}
          color={m.price >= 0.5 ? "var(--yes)" : "var(--no)"}
          width={48}
          height={18}
          midline={false}
        />
        <span className="w-[40px] text-right font-mono text-[14px] text-text-hi tabular-nums">
          {pct(m.price)}
        </span>
      </Link>
    </li>
  );
}

function List(p: { title: string; items: HomeMarket[]; kind: Kind; wide?: boolean }) {
  const { title, items, kind } = p;
  if (!items.length) return null;
  return (
    <div className={p.wide ? "hidden lg:block" : ""}>
      <h2 className="text-[12px] uppercase tracking-[0.08em] text-muted mb-[2px]">{title}</h2>
      <ul className="divide-y divide-line">
        {items.map((m) => (
          <Row key={m.publicKey} m={m} kind={kind} />
        ))}
      </ul>
    </div>
  );
}

/** Right column: what's trading, what moved, what's new. */
export function SideLists(p: {
  trending: HomeMarket[];
  movers: HomeMarket[];
  fresh: HomeMarket[];
}) {
  return (
    <aside className="rounded-xl border border-line p-[16px] flex flex-col gap-[18px]">
      <List title="Trending" items={p.trending} kind="volume" />
      <List title="Top movers · 24h" items={p.movers} kind="change" wide />
      <List title="New" items={p.fresh} kind="new" wide />
    </aside>
  );
}
