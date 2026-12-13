"use client";

import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  AdminGroupRow,
  AdminMarketRow,
  getAdminStatus,
  type MarketStatus,
} from "@/components/admin/market-rows";
import { MarketTable } from "@/components/admin/market-table";
import { AdminNav, AdminSection, Empty, SubBlock, type NavItem } from "@/components/admin/section";
import { BetsToResolve } from "@/components/bet/bets-to-resolve";
import { CuratorReview } from "@/components/curator-review";
import { CuratorRun } from "@/components/curator-run";
import { CuratorRuns } from "@/components/curator-runs";
import { DebateFinder } from "@/components/debate-finder";
import { DuskLeverageAdmin } from "@/components/dusk-leverage-admin";
import { StatusBar } from "@/components/layout/status-bar";
import { XProposals } from "@/components/x-proposals";
import { useGroups, type GroupData } from "@/hooks/use-groups";
import { useMarkets, type MarketData } from "@/hooks/use-markets";
import { categoryAdmins } from "@/lib/categories";
import { FEATURED_AUTHORITIES } from "@/lib/featured-list";

const RANK: Record<MarketStatus, number> = { expired: 0, active: 1, resolved: 2 };
const groupStatus = (g: GroupData): MarketStatus =>
  g.resolved ? "resolved" : Math.floor(Date.now() / 1000) >= g.endTs ? "expired" : "active";

/** The connected wallet's own markets and groups, split by what they need. */
function useOwned(me: string | undefined) {
  const { data: markets, isLoading } = useMarkets();
  const { data: groups } = useGroups(markets);
  // Attached legs resolve through their group, not the binary buttons.
  const mine = (markets ?? [])
    .filter((m) => m.authority === me && m.group === "")
    .sort((a, b) => RANK[getAdminStatus(a)] - RANK[getAdminStatus(b)] || a.endTs - b.endTs);
  const myGroups = (groups ?? [])
    .filter((g) => g.authority === me)
    .sort((a, b) => RANK[groupStatus(a)] - RANK[groupStatus(b)] || a.endTs - b.endTs);
  const by = (s: MarketStatus) => ({
    markets: mine.filter((m) => getAdminStatus(m) === s),
    groups: myGroups.filter((g) => groupStatus(g) === s),
  });
  return { isLoading, expired: by("expired"), active: by("active"), resolved: by("resolved") };
}

type Slice = { markets: MarketData[]; groups: GroupData[] };
const size = (s: Slice) => s.markets.length + s.groups.length;

function Rows({ slice }: { slice: Slice }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-[10px]">
      {slice.groups.map((g) => (
        <AdminGroupRow key={g.publicKey} group={g} />
      ))}
      {slice.markets.map((m) => (
        <AdminMarketRow key={m.publicKey} market={m} />
      ))}
    </div>
  );
}

/** Admin: what needs you first, then your markets, the curator, leverage and X. */
export default function AdminPage() {
  const { publicKey } = useWallet();
  const me = publicKey?.toBase58();
  const owned = useOwned(me);
  const finder = !!me && categoryAdmins(FEATURED_AUTHORITIES).has(me);
  const due = size(owned.expired);
  const nav: NavItem[] = [
    { id: "todo", label: "To do", count: due },
    { id: "markets", label: "Your markets" },
    { id: "curator", label: "Curator" },
    { id: "leverage", label: "Leverage" },
    { id: "x", label: "From X" },
  ];
  return (
    <>
      <StatusBar />
      <main className="flex-1 w-full max-w-[1180px] mx-auto px-[16px] md:px-[32px] py-[28px]">
        <Header me={me} />
        <div className="mt-[24px] grid grid-cols-1 lg:grid-cols-[180px_minmax(0,1fr)] gap-[20px] lg:gap-[32px] items-start">
          <AdminNav items={nav} />
          <div className="flex flex-col gap-[20px] min-w-0">
            <TodoSection due={owned.expired} />
            <MarketsSection owned={owned} signedIn={!!me} />
            <CuratorSection />
            <AdminSection
              id="leverage"
              title="Leverage"
              description="Omnipair Dusk on devnet: an experimental, unaudited third-party protocol. Enabling a side makes the keeper create the leverage pool with the operator key and seed it from the curator wallet. Positions must be wound down before expiry."
            >
              <DuskLeverageAdmin />
            </AdminSection>
            <XSection finder={finder} />
          </div>
        </div>
      </main>
    </>
  );
}

function Header({ me }: { me: string | undefined }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-[12px]">
      <div>
        <Link href="/markets" className="text-[13px] text-muted hover:text-text-hi">
          ← Markets
        </Link>
        <h1 className="mt-[6px] text-[28px] md:text-[32px] tracking-[-0.02em] text-text-hi">
          Admin
        </h1>
      </div>
      <p className="text-[13px] text-muted">
        {me ? (
          <>
            Signed in as{" "}
            <span className="font-mono text-text-dim">
              {me.slice(0, 4)}…{me.slice(-4)}
            </span>
          </>
        ) : (
          "Connect a wallet to see what it can manage."
        )}
      </p>
    </div>
  );
}

function TodoSection({ due }: { due: Slice }) {
  return (
    <AdminSection
      id="todo"
      title="To do"
      description="Results waiting on you. Bets come first, then curated markets the partner closed, then your own markets past their end date."
      count={size(due)}
    >
      <SubBlock title="Bets to resolve">
        <BetsToResolve />
      </SubBlock>
      <SubBlock title="Curated markets to review" hint="resolve with the curator wallet">
        <CuratorReview />
      </SubBlock>
      <SubBlock title="Your markets past their end date">
        {size(due) ? <Rows slice={due} /> : <Empty>Nothing waiting for a result.</Empty>}
      </SubBlock>
    </AdminSection>
  );
}

function MarketsSection(p: { owned: ReturnType<typeof useOwned>; signedIn: boolean }) {
  const { active, resolved, isLoading } = p.owned;
  return (
    <AdminSection
      id="markets"
      title="Your markets"
      description="Markets and groups this wallet created, soonest to close first. Group legs resolve through their group."
    >
      {!p.signedIn ? (
        <Empty>Connect a wallet to see its markets.</Empty>
      ) : isLoading ? (
        <Empty>Loading…</Empty>
      ) : (
        <>
          <SubBlock title={`Open · ${size(active)}`}>
            {size(active) ? (
              <MarketTable markets={active.markets} groups={active.groups} />
            ) : (
              <Empty>No open markets.</Empty>
            )}
          </SubBlock>
          {size(resolved) > 0 && (
            <SubBlock title={`Resolved · ${size(resolved)}`}>
              <details>
                <summary className="cursor-pointer text-[13px] text-text-dim hover:text-text-hi mb-[10px]">
                  Show resolved markets
                </summary>
                <MarketTable markets={resolved.markets} groups={resolved.groups} resolved />
              </details>
            </SubBlock>
          )}
        </>
      )}
    </AdminSection>
  );
}

function CuratorSection() {
  return (
    <AdminSection
      id="curator"
      title="Curator"
      description="Opens markets from oraclemarkets.io's top questions per category every 3 days at 14:00 UTC. Admin wallets can start a run now or preview one."
    >
      <SubBlock title="Run">
        <CuratorRun />
      </SubBlock>
      <SubBlock title="Recent runs">
        <CuratorRuns />
      </SubBlock>
    </AdminSection>
  );
}

function XSection({ finder }: { finder: boolean }) {
  return (
    <AdminSection
      id="x"
      title="From X"
      description="Market ideas from people who mention the bot, and arguments that would make good bets."
    >
      <SubBlock title="Proposals" hint="tag the proposer when you list one">
        <XProposals />
      </SubBlock>
      {finder && (
        <SubBlock title="Debates on X" hint="found a few times a day">
          <p className="text-[13px] leading-[1.55] text-text-dim mb-[12px]">
            Arguments on X about checkable outcomes, judged and drafted as markets. Approve or pin a
            card to show it on /debates (signed with your wallet). The bot never replies to these
            posts; &quot;Reply on X yourself&quot; opens a reply from your own account.
          </p>
          <DebateFinder />
        </SubBlock>
      )}
    </AdminSection>
  );
}
