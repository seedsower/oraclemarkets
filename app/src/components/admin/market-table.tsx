import Link from "next/link";
import { formatTimeRemaining } from "@pm-amm/sdk/math";
import type { GroupData } from "@/hooks/use-groups";
import type { MarketData } from "@/hooks/use-markets";
import { pct } from "@/lib/format";

interface Line {
  key: string;
  href: string;
  name: string;
  value: string;
  ends: string;
  id: string;
}

function lines(markets: MarketData[], groups: GroupData[], resolved: boolean): Line[] {
  const g = groups.map((x) => ({
    key: x.publicKey,
    href: `/group/${x.groupId}`,
    name: x.name,
    value: resolved
      ? x.winningLeg === null
        ? "cancelled"
        : `leg ${x.winningLeg} won`
      : `${x.legCount} legs`,
    ends: resolved ? "—" : formatTimeRemaining(x.endTs),
    id: `#${x.groupId}`,
  }));
  const m = markets.map((x) => ({
    key: x.publicKey,
    href: `/market/${x.marketId}`,
    name: x.name,
    value: resolved ? `${x.winningSide === 1 ? "YES" : "NO"} won` : pct(x.price),
    ends: resolved ? "—" : formatTimeRemaining(x.endTs),
    id: `#${x.marketId}`,
  }));
  return [...g, ...m];
}

/** One line per market: question, chance (or result), time left, id. */
export function MarketTable(p: { markets: MarketData[]; groups: GroupData[]; resolved?: boolean }) {
  const rows = lines(p.markets, p.groups, !!p.resolved);
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-muted border-b border-line">
            <th className="font-normal px-[12px] py-[8px]">Market</th>
            <th className="font-normal px-[12px] py-[8px] text-right">
              {p.resolved ? "Result" : "YES"}
            </th>
            <th className="font-normal px-[12px] py-[8px] text-right">Ends in</th>
            <th className="font-normal px-[12px] py-[8px] text-right hidden md:table-cell">ID</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.key} className="hover:bg-surface/60">
              <td className="px-[12px] py-[9px] min-w-[220px]">
                <Link href={r.href} className="text-text-hi hover:underline underline-offset-2">
                  {r.name}
                </Link>
              </td>
              <td className="px-[12px] py-[9px] text-right font-mono tabular-nums whitespace-nowrap">
                {r.value}
              </td>
              <td className="px-[12px] py-[9px] text-right font-mono tabular-nums text-text-dim whitespace-nowrap">
                {r.ends}
              </td>
              <td className="px-[12px] py-[9px] text-right font-mono text-[11px] text-muted hidden md:table-cell">
                {r.id}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
